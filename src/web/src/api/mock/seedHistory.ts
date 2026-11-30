// Six months of finished demo inspections for the demo build, so the dashboards are not empty.
// Deterministic (seeded random, dates relative to today). Not used by the tests' fresh mock, which
// starts without inspections; same idea as Seed:DemoHistory in the .NET seeder.
import type { Answer, Defect, Disposition, InspectionStatus, Severity } from '../types';
import { newId, type MockDb } from './db';
import { result, type MockInspection } from './inspections';
import { TYPE_IDS } from './seedReference';
import { SITE_IDS } from './seed';
import { computeSampling } from './templates';

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOUR = 3_600_000;

export function seedHistory(db: MockDb, now = Date.now()): void {
  const rnd = random(20261129);
  const int = (n: number) => Math.floor(rnd() * n);
  const user = (name: string) => db.users.find((u) => u.name === name)!;
  const staff = [
    { site: SITE_IDS.DK, inspector: user('Jonas Berg'), manager: user('Mette Holm'), weight: 4 },
    { site: SITE_IDS.PL, inspector: user('Piotr Nowak'), manager: user('Anna Kowalska'), weight: 3 },
    { site: SITE_IDS.IT, inspector: user('Giulia Rossi'), manager: user('Giulia Rossi'), weight: 2 },
    { site: SITE_IDS.CN, inspector: user('Li Wei'), manager: user('Li Wei'), weight: 2 },
  ];
  const weighted = staff.flatMap((s) => Array.from({ length: s.weight }, () => s));
  const kinds = [
    { type: TYPE_IDS.Incoming, kind: 'Purchase', approval: true },
    { type: TYPE_IDS.InLine, kind: 'Production', approval: false },
    { type: TYPE_IDS.Final, kind: 'Production', approval: true },
  ] as const;
  const defectTypes = db.defectCategories.flatMap((c) => c.types).filter((t) => t.isActive).sort((a, b) => a.code.localeCompare(b.code));
  const made: MockInspection[] = [];
  // Materials, supplier attribution and the weaker supplier's extra defects come from a second
  // generator, so the inspections drawn from the first stay as they were (as in HistorySeed.cs).
  const extra = random(20261130);
  const weakSupplier = db.suppliers.find((s) => s.number === 'S-1002');
  const majorTypes = defectTypes.filter((t) => t.defaultSeverity !== 'Minor');
  const supplierDraw = ['S-1001', 'S-1001', 'S-1002', 'S-1002', 'S-1002', 'S-1003', 'S-1003', 'S-1004', 'S-1004', 'S-1005', 'S-1006', 'S-1006'];

  for (let n = 0; n < 110; n++) {
    const who = weighted[int(weighted.length)]!;
    const kind = kinds[int(kinds.length)]!;
    const template = db.templates.find((t) => t.status === 'Published' && t.inspectionTypeIds.includes(kind.type));
    const orders = db.orders.filter((o) => o.siteId === who.site && o.kind === kind.kind);
    if (!template || orders.length === 0) continue;
    let order = orders[int(orders.length)]!;
    // Incoming lots: spread over the suppliers (some deliver more often) when the site has an
    // order of the supplier drawn, so the scorecard shows every supplier whatever today's orders are.
    if (kind.kind === 'Purchase') {
      const wanted = supplierDraw[Math.floor(extra() * supplierDraw.length)];
      const theirs = orders.filter((o) => o.supplierNumber === wanted);
      if (theirs.length > 0) order = theirs[Math.floor(extra() * theirs.length)]!;
    }
    const site = db.sites.find((s) => s.id === who.site)!;
    const lot = Math.min(10_000, Math.max(50, Math.round(order.quantity)));
    const sampling = computeSampling(template.sampling, lot);
    const created = now - (6 + int(182 * 24 - 6)) * HOUR;
    const at = (ms: number) => new Date(ms).toISOString();

    const answers: (Answer & { answeredById: string })[] = [];
    for (const item of template.content.sections.flatMap((s) => s.items)) {
      const base = { itemId: item.id, outcome: 'Pass' as const, numberValue: null as number | null, textValue: null as string | null, choices: [] as string[], comment: null, answeredAt: at(created + 20 * 60_000), answeredByName: who.inspector.name, answeredById: who.inspector.id };
      if (item.type === 'PassFail') answers.push(base);
      else if (item.type === 'Measurement' || item.type === 'Number') {
        const v = item.nominal ?? (item.min !== null && item.max !== null ? (item.min + item.max) / 2 : (item.min ?? item.max));
        if (v !== null) answers.push({ ...base, numberValue: v });
      } else if (item.type === 'Text') answers.push({ ...base, textValue: 'OK' });
      else if (item.type === 'SingleChoice' || item.type === 'MultiChoice') {
        const choice = item.choices.find((c) => !c.isFail);
        if (choice) answers.push({ ...base, choices: [choice.id] });
      }
    }

    // Defects: most lots are clean, some have minor marks, a few majors and rare criticals.
    // Types are drawn with a skew so the Pareto has a clear head.
    const id = newId();
    const roll = rnd();
    const plan: { severity: Severity; count: number; qty: () => number } =
      roll < 0.62
        ? { severity: 'Minor', count: 0, qty: () => 0 }
        : roll < 0.88
          ? { severity: 'Minor', count: 1 + int(2), qty: () => 1 + int(2) }
          : roll < 0.95
            ? { severity: 'Major', count: 1, qty: () => 1 + int(2) }
            : roll < 0.985
              ? { severity: 'Major', count: 1 + int(2), qty: () => 4 + int(5) }
              : { severity: 'Critical', count: 1, qty: () => 1 };
    const pool = defectTypes.filter((t) => (plan.severity === 'Minor' ? t.defaultSeverity === 'Minor' : t.defaultSeverity !== 'Minor'));
    const defects: Defect[] = [];
    const orderSupplier = db.suppliers.find((s) => s.number === order.supplierNumber)?.id ?? null;
    const fx = db.fxRates.find((f) => f.currency === site.currency)?.rateToDkk ?? 0;
    const make = (type: (typeof defectTypes)[number], severity: Severity, quantity: number, n: number): Defect => {
      const hours = Math.round((0.5 + rnd() * 3.5) * 10) / 10;
      const disposition: Disposition = severity === 'Critical' ? 'Reject' : severity === 'Major' ? 'Rework' : 'Accept';
      // Scrapped or reworked parts cost material; on production orders some defects come from a
      // purchased component and are put on its supplier.
      const materialAmount = disposition === 'Reject' || (disposition === 'Rework' && extra() < 0.6) || extra() < 0.12 ? Math.round(quantity * site.hourlyRate * (0.3 + extra() * 1.2) * 100) / 100 : null;
      const supplierId = orderSupplier ?? (db.suppliers.length > 0 && extra() < 0.3 ? db.suppliers[Math.floor(extra() * db.suppliers.length)]!.id : null);
      const costTotal = Math.round((hours * site.hourlyRate + (materialAmount ?? 0)) * 100) / 100;
      return {
        id: newId(),
        inspectionId: id,
        defectTypeId: type.id,
        supplierId,
        itemId: null,
        description: type.name.en,
        severity,
        quantity,
        disposition,
        hours,
        hourlyRate: site.hourlyRate,
        materialQuantity: null,
        materialUnitPrice: null,
        materialAmount,
        currency: site.currency,
        costTotal,
        costDkk: Math.round(costTotal * fx * 100) / 100,
        createdAt: at(created + (30 + n) * 60_000),
        createdByName: who.inspector.name,
      };
    };
    for (let d = 0; d < plan.count && pool.length > 0; d++) {
      const type = pool[Math.floor(pool.length * rnd() ** 2.2)]!;
      defects.push(make(type, plan.severity, plan.qty(), d));
    }
    // One supplier delivers noticeably worse lots, so the scorecard has something to show.
    if (weakSupplier && orderSupplier === weakSupplier.id && majorTypes.length > 0 && extra() < 0.35) {
      defects.push(make(majorTypes[Math.floor(extra() * majorTypes.length)]!, 'Major', 2 + Math.floor(extra() * 3), defects.length));
    }

    const i: MockInspection = {
      id,
      number: '',
      siteId: who.site,
      inspectionTypeId: kind.type,
      orderId: order.id,
      orderKind: order.kind,
      orderNo: order.orderNo,
      itemNo: order.itemNo,
      itemName: order.itemName,
      productTypeId: db.productTypes.find((p) => p.code === order.productTypeCode)?.id ?? null,
      supplierId: db.suppliers.find((s) => s.number === order.supplierNumber)?.id ?? null,
      customerName: order.customerName,
      templateId: template.id,
      templateName: template.name,
      templateVersion: template.version,
      content: structuredClone(template.content),
      samplingSettings: structuredClone(template.sampling),
      sampling,
      lotSize: lot,
      sampleSize: sampling.sampleSize ?? 0,
      inspectorId: who.inspector.id,
      status: 'InProgress',
      computedResult: 'Pass',
      result: 'None',
      overrideComment: null,
      comment: null,
      returnComment: null,
      returnCount: 0,
      createdAt: at(created),
      submittedAt: null,
      approvedAt: null,
      approvedById: null,
      version: newId(),
      answers,
      defects,
      photos: [],
      signatures: [],
    };
    i.computedResult = result(i);

    // Every eighth inspection is recent and still open; the rest are finished.
    const openRoll = rnd();
    const submitted = created + (1 + int(20)) * HOUR;
    const approved = kind.approval ? submitted + (1 + int(60)) * HOUR : submitted;
    if (n % 8 === 0 || approved > now) {
      const start = now - (2 + int(70)) * HOUR;
      i.createdAt = at(start);
      for (const a of i.answers) a.answeredAt = at(start + 20 * 60_000);
      for (const d of i.defects) d.createdAt = at(start + 30 * 60_000);
      const status: InspectionStatus = !kind.approval || openRoll < 0.4 ? 'InProgress' : openRoll < 0.8 ? 'Submitted' : 'Returned';
      i.status = status;
      if (status !== 'InProgress') {
        i.submittedAt = at(Math.min(start + (1 + int(4)) * HOUR, now - HOUR / 2));
        i.result = i.computedResult;
      }
      if (status === 'Returned') {
        i.returnCount = 1;
        i.returnComment = 'Add the batch number and a photo of the label.';
      }
    } else {
      i.status = 'Approved';
      i.submittedAt = at(submitted);
      i.approvedAt = at(approved);
      i.result = i.computedResult;
      if (kind.approval) {
        i.approvedById = who.manager.id;
        i.returnCount = rnd() < 0.1 ? 1 : 0;
        if (i.result === 'Fail' && rnd() < 0.2) {
          i.result = 'ConditionalPass';
          i.overrideComment = 'Accepted under deviation after sorting.';
        }
      }
    }
    made.push(i);
  }

  // Numbers in time order, per year, so new inspections continue the sequence.
  made.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const seq = new Map<string, number>();
  for (const i of made) {
    const year = i.createdAt.slice(0, 4);
    const n = (seq.get(year) ?? 0) + 1;
    seq.set(year, n);
    i.number = `QC-${year}-${String(n).padStart(5, '0')}`;
  }
  db.inspections.push(...made);
}
