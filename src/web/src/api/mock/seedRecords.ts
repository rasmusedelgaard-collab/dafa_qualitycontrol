// Release 4, batch H demo data for the mock (like RecordSeed.cs): photos of the latest demo defects (shown
// on their inspections), five customer complaints in every status, the 8D report on the DK demo CAPA, and supplier
// self-inspections in every state for the two demo supplier users (Vistula Foam S-1004, Baltic Rubber S-1002).
import type { AnswerOutcome, Id, ReliefKind, Severity, DisciplineStatus } from '../types';
import { newId, type MockDb } from './db';
import { TYPE_IDS } from './seedReference';
import { PURCHASES } from './orders';
import { normalizeContent } from '../../lib/checklist';
import type { MockComplaint, MockComplaintAttachment } from './complaints';
import { linkComplaints } from './customers';
import type { MockSelfAnswer, MockSelfInspection } from './selfInspections';
import type { MockDiscipline } from './eightD';

/** A small picture as an SVG data URL (the demo has no camera). */
export function demoPicture(fill: string, label: string, seed: number): string {
  const shade = (seed * 23) % 40;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240">` +
    `<rect width="320" height="240" fill="${fill}"/>` +
    `<rect x="${40 + shade}" y="${50 + (shade % 20)}" width="${150 - shade}" height="${90 + (shade % 30)}" rx="10" fill="#ffffff" fill-opacity="0.22"/>` +
    `<circle cx="${230 - shade}" cy="${150 - (shade % 25)}" r="${24 + (shade % 12)}" fill="#000000" fill-opacity="0.18"/>` +
    `<text x="16" y="224" font-family="sans-serif" font-size="14" fill="#ffffff" fill-opacity="0.9">${label.replace(/[<>&"]/g, '')}</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const SEVERITY_FILL: Record<Severity, string> = { Critical: '#be3c3c', Major: '#cd8737', Minor: '#5f8cb9' };

export function seedRecordsDemo(db: MockDb): void {
  if (db.complaints.length) return;
  const byName = (n: string) => db.users.find((u) => u.name === n)?.id;
  const mette = byName('Mette Holm');
  const jonas = byName('Jonas Berg');
  const freja = byName('Freja Lund');
  const anna = byName('Anna Kowalska');
  const giulia = byName('Giulia Rossi');
  if (!mette || !jonas || !freja || !anna || !giulia) return;
  const nameOf = (id: Id) => db.users.find((u) => u.id === id)?.name ?? '';
  const site = (code: string) => db.sites.find((s) => s.code === code)!.id;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const today = now.slice(0, 10);
  const year = new Date(nowMs).getUTCFullYear();
  const plusDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();
  const day = (days: number) => plusDays(`${today}T00:00:00.000Z`, days).slice(0, 10);
  const audit = (entityType: string, entityId: Id, siteId: Id, userId: Id, at: string, action: string, text: string) =>
    db.audit.push({ id: newId(), at, userId, userName: nameOf(userId), entityType, entityId, siteId, action, text: `${text} (demo data)`, changes: [] });

  // ----- P12: photos of the latest defects (those the demo suppliers can see first) -----
  const all = db.inspections.flatMap((i) => i.defects.map((d) => ({ i, d }))).sort((a, b) => b.d.createdAt.localeCompare(a.d.createdAt));
  const shared = all.filter(({ i, d }) => !!i.sharedWithSupplierAt && !!i.supplierId && (d.supplierId === null || d.supplierId === i.supplierId));
  const perSupplier = new Map<Id, number>();
  const pick = shared.filter(({ i }) => {
    const n = perSupplier.get(i.supplierId!) ?? 0;
    perSupplier.set(i.supplierId!, n + 1);
    return n < 5;
  });
  pick.push(...all.filter(({ i }) => !(i.sharedWithSupplierAt && i.supplierId)).slice(0, Math.max(0, 36 - pick.length)));
  pick.forEach(({ i, d }, n) => {
    i.photos.push({
      id: newId(),
      itemId: d.itemId,
      defectId: d.id,
      caption: d.description.slice(0, 120),
      annotated: false,
      annotationsJson: null,
      deviceTakenAt: null,
      uploadedAt: plusDays(d.createdAt, 2 / 1440),
      uploadedByName: d.createdByName,
      dataUrl: demoPicture(SEVERITY_FILL[d.severity], `${i.number} · ${d.severity}`, n + 1),
    });
  });

  // ----- P07: the 8D report on the DK demo CAPA in progress -----
  const lip = db.capas.filter((c) => c.siteId === site('DK') && c.status === 'InProgress').sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  if (lip) {
    lip.eightD = true;
    const started = lip.startedAt ?? lip.createdAt;
    const steps: [DisciplineStatus, Id, number, string | null][] = [
      ['Done', mette, -4, 'Team: QC manager (lead), inspector and production lead of the deflashing line.'],
      ['Done', mette, -4, lip.problem],
      ['Done', jonas, -3, 'Parts on hold sorted together with the finished-goods stock of the same week: 1,800 pcs sorted, 37 rejected.'],
      ['Done', freja, 0, lip.rootCause],
      ['InProgress', freja, 2, 'Replace the trimming knife; first-article check of 50 parts after each change.'],
      ['NotStarted', freja, 6, null],
      ['NotStarted', mette, 9, null],
      ['NotStarted', mette, 10, null],
    ];
    lip.disciplines = steps.map(([status, owner, dueDays, text], n): MockDiscipline => {
      const due = plusDays(started, Math.max(0, 6 + dueDays)).slice(0, 10);
      return {
        id: newId(),
        step: n + 1,
        ownerId: owner,
        dueDate: due > lip.dueDate ? lip.dueDate : due,
        status,
        text,
        teamUserIds: n === 0 ? [mette, jonas, freja] : [],
        completedAt: status === 'Done' ? plusDays(started, n + 1) : null,
        completedById: status === 'Done' ? owner : null,
        updatedAt: plusDays(started, n + 1),
      };
    });
    lip.version = newId();
    audit('Capa', lip.id, lip.siteId, mette, plusDays(started, 3 / 24), '8D started', `8D report started on ${lip.number}`);
  }

  // ----- P18: customer complaints -----
  const finals = db.inspections.filter((i) => i.inspectionTypeId === TYPE_IDS.Final && !!i.approvedAt).sort((a, b) => (b.approvedAt ?? '').localeCompare(a.approvedAt ?? '')).slice(0, 40);
  const defectTypes = db.defectCategories.flatMap((c) => c.types).filter((t) => t.isActive).sort((a, b) => a.code.localeCompare(b.code));
  let seq = 0;
  const complaint = (siteId: Id, customer: string, reference: string | null, receivedDaysAgo: number, description: string, severity: Severity, status: MockComplaint['status'], owner: Id, defectIndex: number): MockComplaint => {
    seq += 1;
    const source = finals.find((i) => i.siteId === siteId);
    const received = day(-receivedDaysAgo);
    const createdAt = `${received}T09:30:00.000Z`;
    const c: MockComplaint = {
      id: newId(),
      number: `CC-${year}-${String(seq).padStart(5, '0')}`,
      siteId,
      customerId: null,
      customerNo: null,
      customerName: source?.customerName ?? customer,
      customerReference: reference,
      receivedOn: received,
      orderNo: source?.orderNo ?? '',
      itemNo: source?.itemNo ?? '',
      itemName: source?.itemName ?? '',
      lotNo: source ? `L${source.number.slice(-5)}` : '',
      quantity: 40 + defectIndex * 15,
      unit: 'pcs',
      defectTypeId: defectTypes.length ? defectTypes[defectIndex % defectTypes.length]!.id : null,
      supplierId: null,
      description,
      severity,
      status,
      ownerId: owner,
      responseDue: day(-receivedDaysAgo + 14),
      justified: null,
      response: null,
      respondedAt: null,
      closureComment: null,
      closedAt: null,
      closedById: null,
      ncrId: null,
      capaId: null,
      inspectionIds: source ? [source.id] : [],
      attachments: [],
      createdAt,
      createdById: owner,
      updatedAt: now,
      version: newId(),
    };
    if (source) finals.splice(finals.indexOf(source), 1);
    db.complaints.push(c);
    audit('Complaint', c.id, siteId, owner, createdAt, 'Created', `Complaint ${c.number} from ${c.customerName} logged`);
    return c;
  };
  const demoFile = (c: MockComplaint, fileName: string, contentType: string, kind: MockComplaintAttachment['kind'], text: string): MockComplaintAttachment => ({
    id: newId(),
    fileName,
    contentType,
    kind,
    size: new TextEncoder().encode(text).length,
    previewable: false,
    caption: null,
    uploadedAt: plusDays(c.createdAt, 30 / 1440),
    uploadedById: c.ownerId,
    dataUrl: `data:${contentType};charset=utf-8,${encodeURIComponent(text)}`,
  });
  const supplierOf = (c: MockComplaint, number: string) => {
    c.supplierId = db.suppliers.find((s) => s.number === number)?.id ?? null;
  };
  const c1 = complaint(site('DK'), 'Nordic Ventilation A/S', 'NV-RMA-2291', 2, 'Gaskets in the last delivery are too short: the customer measured 3–4 mm under the drawing length on 40 pcs.', 'Major', 'Open', jonas, 0);
  const c2 = complaint(site('DK'), 'Scandi Appliances AB', 'SA-QN-0457', 18, "Sealing lip damaged on rotary seals; leaking at the customer's end-of-line test.", 'Critical', 'Investigating', mette, 1);
  c2.capaId = lip?.id ?? null;
  audit('Complaint', c2.id, c2.siteId, mette, plusDays(c2.createdAt, 5 / 24), 'Investigation started', `Investigation of ${c2.number} started`);
  const c3 = complaint(site('DK'), 'Harbour Marine Ltd.', null, 25, 'Labels on two cartons show the wrong item number.', 'Minor', 'Responded', jonas, 2);
  // Round 3, batch B: a name typed before the customer list existed that matches no customer ("not linked").
  c3.customerName = 'Harbour Marine Service ApS';
  Object.assign(c3, { justified: true, response: 'Confirmed: the label printer used an old template on one shift. Correct labels sent; the template has been locked.', respondedAt: plusDays(now, -15) });
  const c4 = complaint(site('PL'), 'Euro Window Systems GmbH', 'EWS-2025-118', 40, 'Foam strips sticking poorly on PVC profiles.', 'Major', 'Closed', anna, 3);
  Object.assign(c4, {
    justified: false,
    response: "Retained samples meet the peel-strength specification; the customer's profiles were not cleaned before application. Application guide sent.",
    respondedAt: plusDays(now, -30),
    closedAt: plusDays(now, -28),
    closedById: anna,
    closureComment: 'Customer accepted the answer.',
  });
  complaint(site('IT'), 'Alpine Doors S.p.A.', 'AD-RC-77', 5, 'Visible colour difference between two batches of door seals.', 'Minor', 'Open', giulia, 4);
  [c1, c1, c2].forEach((c, n) => {
    const dataUrl = demoPicture('#787882', c.number, n + 1);
    c.attachments.push({
      id: newId(),
      fileName: `photo-${n + 1}.svg`,
      contentType: 'image/svg+xml',
      kind: 'image',
      size: dataUrl.length,
      previewable: true,
      caption: n === 0 ? 'Returned goods' : "Customer's photo",
      uploadedAt: plusDays(c.createdAt, 10 / 1440),
      uploadedById: c.ownerId,
      dataUrl,
    });
  });
  // The customer's e-mail and the 8D report as files on the open DK complaints.
  c1.attachments.push(demoFile(c1, 'Customer e-mail NV-RMA-2291.eml', 'message/rfc822', 'email', `From: quality@nordic-ventilation.example.com\r\nSubject: ${c1.number} short gaskets\r\n\r\n${c1.description}`));
  c2.attachments.push(demoFile(c2, 'Measurement report.txt', 'text/plain', 'text', `Measured 20 rotary seals of lot ${c2.lotNo}: 6 with a damaged sealing lip.`));
  supplierOf(c2, 'S-1002');
  supplierOf(c4, 'S-1004');
  linkComplaints(db);

  // ----- P15: supplier self-inspections for the two demo supplier users -----
  const template = db.templates.filter((t) => t.status === 'Published' && t.inspectionTypeIds.includes(TYPE_IDS.Incoming)).sort((a, b) => a.name.localeCompare(b.name))[0];
  if (template) {
    const content = normalizeContent(structuredClone(template.content));
    for (const item of content.sections.flatMap((s) => s.items)) {
      if (item.type === 'Signature') item.required = false;
      for (const rule of item.rules ?? []) {
        rule.notifyUserIds = [];
        rule.notifyRoles = [];
      }
    }
    const items = content.sections.flatMap((s) => s.items);
    const orders = db.orders.filter((o) => o.kind === 'Purchase').sort((a, b) => (a.plannedEnd ?? '').localeCompare(b.plannedEnd ?? ''));
    let siSeq = 0;
    const self = (supplierNumber: string, status: MockSelfInspection['status'], future: boolean, fail: boolean, relief: ReliefKind, index: number) => {
      const supplier = db.suppliers.find((s) => s.number === supplierNumber);
      if (!supplier) return;
      const supplierUser = db.users.find((u) => u.isExternal && u.supplierId === supplier.id);
      const candidates = orders.filter((o) => o.supplierNumber === supplierNumber && (future ? (o.plannedEnd ?? '') >= today : (o.plannedEnd ?? '') < today));
      const order = candidates.length ? candidates[index % candidates.length] : undefined;
      const purchase = PURCHASES.find((p) => p[0] === supplierNumber)!;
      siSeq += 1;
      const created = plusDays(now, future ? -2 - index : -12 - index);
      const siteId = order?.siteId ?? site('DK');
      const manager = siteId === site('PL') ? anna : siteId === site('IT') ? giulia : mette;
      const s: MockSelfInspection = {
        id: newId(),
        number: `SSI-${year}-${String(siSeq).padStart(5, '0')}`,
        siteId,
        supplierId: supplier.id,
        inspectionTypeId: TYPE_IDS.Incoming,
        templateId: template.id,
        templateName: template.name,
        templateVersion: template.version,
        content: structuredClone(content),
        orderNo: order?.orderNo ?? `DK-PU-SI${String(index).padStart(3, '0')}`,
        itemNo: order?.itemNo ?? purchase[2],
        itemName: order?.itemName ?? purchase[3],
        productTypeId: db.productTypes.find((p) => p.code === order?.productTypeCode)?.id ?? null,
        quantity: order?.quantity ?? 1200,
        unit: order?.unit ?? purchase[4],
        shipDate: order?.plannedEnd ?? day(future ? 4 : -8),
        dueDate: future ? day(3 + index) : plusDays(created, 5).slice(0, 10),
        instructions: index === 0 ? 'Please photograph the batch label and one cut sample.' : null,
        status,
        result: 'None',
        performedBy: null,
        supplierComment: null,
        returnComment: null,
        startedAt: null,
        submittedAt: null,
        submittedById: null,
        reviewedAt: null,
        reviewedById: null,
        reviewComment: null,
        relief: 'None',
        usedByInspectionId: null,
        answers: [],
        photos: [],
        createdAt: created,
        createdById: manager,
        updatedAt: now,
        version: newId(),
      };
      audit('SupplierInspection', s.id, siteId, manager, created, 'Assigned', `Self-inspection ${s.number} assigned for order ${s.orderNo}`);
      const answered = status === 'Assigned' ? 0 : status === 'InProgress' ? 2 : Number.MAX_SAFE_INTEGER;
      if (answered > 0 && supplierUser) {
        const startedAt = plusDays(created, 1);
        s.startedAt = startedAt;
        let failed = false;
        for (const item of items) {
          if (s.answers.length >= answered) break;
          const a: MockSelfAnswer = { itemId: item.id, outcome: 'Pass' as AnswerOutcome, numberValue: null, textValue: null, choices: [], comment: null, answeredAt: plusDays(startedAt, (10 + s.answers.length) / 1440), answeredById: supplierUser.id };
          if (item.type === 'PassFail') {
            if (fail && !failed) {
              a.outcome = 'Fail';
              a.comment = 'Surface marks on 6 of 50 sheets.';
              failed = true;
            }
          } else if (item.type === 'Measurement' || item.type === 'Number') {
            const v = item.nominal ?? (item.min != null && item.max != null ? (item.min + item.max) / 2 : (item.min ?? item.max));
            if (v == null) continue;
            a.numberValue = v;
          } else if (item.type === 'Text') {
            a.textValue = 'OK';
          } else if (item.type === 'SingleChoice' || item.type === 'MultiChoice') {
            const choice = (item.choices ?? []).find((c) => !c.isFail);
            if (!choice) continue;
            a.choices = [choice.id];
          } else continue;
          s.answers.push(a);
        }
        if (status !== 'InProgress') {
          s.result = failed ? 'Fail' : 'Pass';
          s.performedBy = supplierUser.name;
          s.submittedAt = plusDays(startedAt, 2 / 24);
          s.submittedById = supplierUser.id;
          s.supplierComment = failed ? 'Six sheets with marks were set aside.' : 'Batch checked before loading.';
          audit('SupplierInspection', s.id, siteId, supplierUser.id, s.submittedAt, 'Submitted', `Self-inspection ${s.number} submitted, result ${s.result}`);
          s.photos.push({ id: newId(), itemId: null, uploadedAt: plusDays(s.submittedAt, -5 / 1440), uploadedById: supplierUser.id, dataUrl: demoPicture('#96af96', s.number, index) });
        }
        if (status === 'Accepted' || status === 'Rejected') {
          s.reviewedAt = plusDays(s.submittedAt!, 20 / 24);
          s.reviewedById = manager;
          s.relief = status === 'Accepted' ? relief : 'None';
          s.reviewComment = status === 'Rejected' ? 'Surface marks are not acceptable for this item: sort the lot before shipment.' : null;
          audit('SupplierInspection', s.id, siteId, manager, s.reviewedAt, status, `Self-inspection ${s.number} ${status.toLowerCase()}`);
        }
      }
      db.selfInspections.push(s);
    };
    self('S-1004', 'Assigned', true, false, 'None', 0);
    self('S-1004', 'InProgress', true, false, 'None', 1);
    self('S-1004', 'Submitted', true, false, 'None', 2);
    self('S-1004', 'Accepted', true, false, 'Reduced', 3);
    self('S-1002', 'Assigned', true, false, 'None', 0);
    self('S-1002', 'Rejected', false, true, 'None', 1);
    self('S-1002', 'Accepted', false, false, 'Reduced', 2);
  }
  db.audit.sort((a, b) => b.at.localeCompare(a.at));
}
