// Dashboards of the mock (quality, cost of poor quality, supplier scorecard, complaints and NCRs),
// computed from its in-memory records with the same rules as DashboardService (same maths: lib/kpi.ts).
import type { Api } from '../api';
import type {
  CopqDashboard,
  CopqRow,
  CopqSet,
  DashboardQuery,
  Defect,
  Id,
  InspectorWorkload,
  KpiSet,
  OpenWorkload,
  ParetoRow,
  QualityDashboard,
  QualityExportTable,
  RecordAgeRow,
  RecordGroup,
  RecordKpis,
  RecordMonth,
  RecordsDashboard,
  SeverityRow,
  SupplierDetail,
  SupplierScore,
  SupplierScorecard,
  SelfInspectionScore,
  Text,
} from '../types';
import { DISPOSITIONS, SEVERITIES } from '../types';
import { computeCapaStats, computeCopq, computeKpis, percent, round, supplierRating, supplierScore, type CapaInput, type KpiInput } from '../../lib/kpi';
import { canSeeSite } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { assess, type MockInspection } from './inspections';
import { round as roundAway } from '../../lib/checklist';
import type { MockCapa } from './capas';
import { complaintOverdue, type MockComplaint } from './complaints';
import { ncrDefectTypeId, type MockNcr } from './flow';
import { selfInspectionScores } from './selfInspections';

const MAX_DAYS = 732;
const PARETO_TOP = 10;
const DAY = 86_400_000;
const QUALITY_TABLES: QualityExportTable[] = ['summary', 'pareto', 'severity', 'results', 'workload'];

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const fromDayNumber = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

interface Row {
  i: MockInspection;
  kpi: KpiInput;
}

/** A defect of a completed inspection, placed in time by the inspection's completion. */
interface DefectRow {
  d: Defect;
  i: MockInspection;
  completedAt: string;
}

interface Data {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  /** Start and end (exclusive) of the period, ISO. */
  start: string;
  end: string;
  current: Row[];
  previous: Row[];
  currentDefects: DefectRow[];
  previousDefects: DefectRow[];
  /** Release 4 (P01): re-inspections completed in the period, counted apart from the KPIs. */
  currentReinspections: Row[];
}

type DashboardsApi = Pick<
  Api,
  | 'getQualityDashboard'
  | 'exportQualityDashboard'
  | 'getCopqDashboard'
  | 'exportCopqDashboard'
  | 'getSupplierScorecard'
  | 'exportSupplierScorecard'
  | 'getSupplierDetail'
  | 'getRecordsDashboard'
  | 'exportRecordsDashboard'
  | 'getDashboardItems'
>;

/** Round 3, batch B: an NCR open for longer than this many days counts as overdue. */
const NCR_OVERDUE_DAYS = 30;

const cell = (v: string | null | undefined) => {
  const s = v ?? '';
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const num = (v: number | null) => (v === null ? '' : String(Math.round(v * 100) / 100));
const csvFile = (lines: string[], fileName: string) => {
  const csv = '﻿' + lines.join('\r\n') + '\r\n';
  return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName };
};

/** Re-inspections completed in the period and how many passed (Pass or Conditional pass). */
function reinspectionStats(rows: Row[]) {
  const passed = rows.filter((r) => r.kpi.result === 'Pass' || r.kpi.result === 'ConditionalPass').length;
  return { completed: rows.length, passed, passRate: rows.length ? Math.round((passed / rows.length) * 1000) / 10 : null };
}

export function dashboardsApi(ctx: MockContext): DashboardsApi {
  const { db } = ctx;

  const allowed = (query: DashboardQuery) => {
    const u = ctx.user();
    if (u.isExternal || !u.roles.some((r) => r === 'QcManager' || r === 'Management' || r === 'Admin')) fail(403, 'Forbidden', 'Dashboards are for QC managers and management.');
    if (query.siteId && !canSeeSite(u, query.siteId)) fail(403, 'Forbidden', 'You do not have access to this site.');
    return u;
  };

  /** Round 3, batch B: the order's customer is a name on the inspection, matched to the customer of the same site. */
  const customerMatches = (query: DashboardQuery, siteId: Id, name: string | null) => {
    if (!query.customerId) return true;
    const c = db.customers.find((x) => x.id === query.customerId);
    return !!c && c.siteId === siteId && c.name === name;
  };

  /** Inspections in scope; the supplier filter only when `bySupplier` (defects are matched on their own supplier). */
  const scope = (query: DashboardQuery, bySupplier: boolean) => {
    const u = ctx.user();
    return db.inspections.filter(
      (i) =>
        canSeeSite(u, i.siteId) &&
        (!query.siteId || i.siteId === query.siteId) &&
        (!query.inspectionTypeId || i.inspectionTypeId === query.inspectionTypeId) &&
        (!query.productTypeId || i.productTypeId === query.productTypeId) &&
        (!bySupplier || !query.supplierId || i.supplierId === query.supplierId) &&
        customerMatches(query, i.siteId, i.customerName) &&
        (!query.itemNo || i.itemNo === query.itemNo),
    );
  };

  const load = (query: DashboardQuery): Data => {
    allowed(query);
    const today = new Date().toISOString().slice(0, 10);
    const to = dayNumber(query.to || today);
    const from = query.from ? dayNumber(query.from) : to - 89;
    if (from > to) invalid('from', 'The start date must be on or before the end date.');
    if (to - from + 1 > MAX_DAYS) invalid('from', 'Choose a period of at most 24 months.');
    const days = to - from + 1;
    const prevTo = from - 1;
    const prevFrom = prevTo - (days - 1);
    const start = fromDayNumber(from);
    const end = fromDayNumber(to + 1);
    const prevStart = fromDayNumber(prevFrom);
    const completed = scope(query, false).filter((i) => (i.status === 'Approved' || i.status === 'Closed') && i.approvedAt && i.approvedAt >= prevStart && i.approvedAt < end);
    const all: Row[] = completed
      .filter((i) => !query.supplierId || i.supplierId === query.supplierId)
      .map((i) => ({
        i,
        kpi: {
          result: i.result,
          everReturned: i.returnCount > 0,
          createdAt: i.createdAt,
          submittedAt: i.submittedAt,
          completedAt: i.approvedAt!,
          approvedByPerson: !!i.approvedById,
          units: i.sampleSize > 0 ? i.sampleSize : i.lotSize,
          defectQuantity: i.defects.reduce((n, d) => n + d.quantity, 0),
        },
      }));
    // Release 4 (P01): pass rate, first-pass yield and the supplier score count the original
    // inspection of a lot; re-inspections after rework or sorting are counted apart.
    const rows = all.filter((r) => !r.i.originalInspectionId);
    const currentReinspections = all.filter((r) => !!r.i.originalInspectionId && r.kpi.completedAt >= start);
    const defects: DefectRow[] = completed.flatMap((i) => i.defects.filter((d) => !query.supplierId || d.supplierId === query.supplierId).map((d) => ({ d, i, completedAt: i.approvedAt! })));
    return {
      from: start,
      to: fromDayNumber(to),
      previousFrom: prevStart,
      previousTo: fromDayNumber(prevTo),
      start: `${start}T00:00:00.000Z`,
      end: `${end}T00:00:00.000Z`,
      current: rows.filter((r) => r.kpi.completedAt >= start),
      previous: rows.filter((r) => r.kpi.completedAt < start),
      currentDefects: defects.filter((r) => r.completedAt >= start),
      previousDefects: defects.filter((r) => r.completedAt < start),
      currentReinspections,
    };
  };

  /** CAPAs not closed now plus those closed in the period (site, CAPA supplier, type and product type via its inspection). */
  const capaRows = (query: DashboardQuery, data: Data): MockCapa[] => {
    const u = ctx.user();
    const inspection = (c: MockCapa) => db.inspections.find((i) => i.id === c.inspectionId);
    return db.capas.filter(
      (c) =>
        canSeeSite(u, c.siteId) &&
        (!query.siteId || c.siteId === query.siteId) &&
        (!query.supplierId || c.supplierId === query.supplierId) &&
        (!query.inspectionTypeId || inspection(c)?.inspectionTypeId === query.inspectionTypeId) &&
        (!query.productTypeId || inspection(c)?.productTypeId === query.productTypeId) &&
        (!query.customerId || (!!inspection(c) && customerMatches(query, c.siteId, inspection(c)!.customerName))) &&
        (!query.itemNo || inspection(c)?.itemNo === query.itemNo) &&
        (c.status !== 'Closed' || (!!c.closedAt && c.closedAt >= data.start && c.closedAt < data.end)),
    );
  };
  const capaInput = (c: MockCapa): CapaInput => ({ status: c.status, dueDate: c.dueDate, createdAt: c.createdAt, closedAt: c.closedAt });

  const currencyOf = (query: DashboardQuery): { local: boolean; currency: string } => {
    const site = query.siteId ? db.sites.find((s) => s.id === query.siteId) : undefined;
    return site?.currency ? { local: true, currency: site.currency } : { local: false, currency: 'DKK' };
  };

  const months = (data: Data) => {
    const out: { key: string; start: string; end: string }[] = [];
    const first = new Date(`${data.from}T00:00:00Z`);
    for (let m = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1)); m.toISOString().slice(0, 10) <= data.to; ) {
      const next = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
      out.push({ key: m.toISOString().slice(0, 7), start: m.toISOString(), end: next.toISOString() });
      m = next;
    }
    return out;
  };
  const inMonth = (iso: string, m: { start: string; end: string }) => iso >= m.start && iso < m.end;

  const kpis = (list: Row[]): KpiSet => computeKpis(list.map((r) => r.kpi));
  const copq = (list: DefectRow[], local: boolean): CopqSet =>
    computeCopq(
      list.map((r) => ({ quantity: r.d.quantity, hours: r.d.hours, hourlyRate: r.d.hourlyRate, costTotal: r.d.costTotal, costDkk: r.d.costDkk })),
      local,
    );
  const types = () => db.defectCategories.flatMap((c) => c.types.map((t) => ({ ...t, categoryId: c.id })));

  const pareto = (defects: DefectRow[]): ParetoRow[] => {
    const total = defects.reduce((n, r) => n + r.d.quantity, 0);
    const all = types();
    const groups = new Map<string, { typeId: Id | null; count: number; quantity: number }>();
    for (const { d } of defects) {
      const key = d.defectTypeId ?? '';
      const g = groups.get(key) ?? { typeId: d.defectTypeId, count: 0, quantity: 0 };
      g.count += 1;
      g.quantity += d.quantity;
      groups.set(key, g);
    }
    const codeOf = (id: Id | null) => all.find((t) => t.id === id)?.code ?? '~';
    const ranked = [...groups.values()].sort((a, b) => b.quantity - a.quantity || b.count - a.count || cmp(codeOf(a.typeId), codeOf(b.typeId)));
    const rows: ParetoRow[] = ranked.slice(0, PARETO_TOP).map((g) => {
      const type = all.find((t) => t.id === g.typeId);
      return { defectTypeId: g.typeId, code: type?.code ?? null, name: type?.name ?? null, isOther: false, count: g.count, quantity: g.quantity, percent: 0, cumulativePercent: 0 };
    });
    const rest = ranked.slice(PARETO_TOP);
    if (rest.length) {
      rows.push({ defectTypeId: null, code: null, name: null, isOther: true, count: rest.reduce((n, g) => n + g.count, 0), quantity: rest.reduce((n, g) => n + g.quantity, 0), percent: 0, cumulativePercent: 0 });
    }
    let running = 0;
    for (const p of rows) {
      running += p.quantity;
      p.percent = percent(p.quantity, total) ?? 0;
      p.cumulativePercent = percent(running, total) ?? 0;
    }
    return rows;
  };

  interface Group {
    id: Id | null;
    code: string | null;
    name: Text | null;
    rows: DefectRow[];
  }
  /** Ranked by cost (or quantity), then defects and code; with `top` the rest is one "other" row (DashboardService.Rank). */
  const rank = (groups: Group[], local: boolean, byQuantity: boolean, top: number | null): CopqRow[] => {
    const measure = (c: CopqSet) => (byQuantity ? c.quantity : c.total);
    const ranked = groups
      .map((g) => ({ g, c: copq(g.rows, local) }))
      .sort((a, b) => measure(b.c) - measure(a.c) || b.c.defects - a.c.defects || cmp(a.g.code ?? '~', b.g.code ?? '~') || cmp(a.g.name?.en ?? '~', b.g.name?.en ?? '~'));
    const shown = top === null ? ranked : ranked.slice(0, top);
    const list: CopqRow[] = shown.map(({ g, c }) => ({ id: g.id, code: g.code, name: g.name, isOther: false, copq: c, percent: 0, cumulativePercent: 0 }));
    if (top !== null && ranked.length > top) {
      list.push({ id: null, code: null, name: null, isOther: true, copq: copq(ranked.slice(top).flatMap((x) => x.g.rows), local), percent: 0, cumulativePercent: 0 });
    }
    const total = list.reduce((n, r) => n + measure(r.copq), 0);
    let running = 0;
    for (const r of list) {
      running += measure(r.copq);
      r.percent = percent(measure(r.copq), total) ?? 0;
      r.cumulativePercent = percent(running, total) ?? 0;
    }
    return list;
  };
  const groupBy = (rows: DefectRow[], key: (r: DefectRow) => Id | null, describe: (id: Id | null) => Omit<Group, 'rows'>): Group[] => {
    const map = new Map<string, DefectRow[]>();
    for (const r of rows) {
      const k = key(r) ?? '';
      map.set(k, [...(map.get(k) ?? []), r]);
    }
    return [...map.entries()].map(([k, list]) => ({ ...describe(k || null), rows: list }));
  };

  const visibleSites = (query: DashboardQuery) => {
    const u = ctx.user();
    return db.sites.filter((s) => canSeeSite(u, s.id) && (!query.siteId || s.id === query.siteId) && (s.isActive || s.id === query.siteId));
  };

  const quality = (query: DashboardQuery = {}): QualityDashboard => {
    const data = load(query);
    const { current } = data;
    const open = scope(query, true).filter((i) => i.status === 'Draft' || i.status === 'InProgress' || i.status === 'Submitted' || i.status === 'Returned');
    const workload = (list: MockInspection[]): OpenWorkload => {
      const w = {
        inProgress: list.filter((i) => i.status === 'Draft' || i.status === 'InProgress').length,
        waitingApproval: list.filter((i) => i.status === 'Submitted').length,
        returned: list.filter((i) => i.status === 'Returned').length,
      };
      return { ...w, total: w.inProgress + w.waitingApproval + w.returned };
    };
    const defects = data.currentDefects;
    const severity: SeverityRow[] = SEVERITIES.map((s) => {
      const list = defects.filter((r) => r.d.severity === s);
      return { severity: s, count: list.length, quantity: list.reduce((n, r) => n + r.d.quantity, 0) };
    });
    const sites = visibleSites(query).map((s) => ({ siteId: s.id, siteCode: s.code, siteName: s.name, kpis: kpis(current.filter((r) => r.i.siteId === s.id)), open: workload(open.filter((i) => i.siteId === s.id)) }));
    const inspectorIds = [...new Set([...open.map((i) => i.inspectorId), ...current.map((r) => r.i.inspectorId)])];
    const inspectors: InspectorWorkload[] = inspectorIds
      .map((id) => {
        const w = workload(open.filter((i) => i.inspectorId === id));
        return { userId: id, name: db.users.find((x) => x.id === id)?.name ?? '', inProgress: w.inProgress, waitingApproval: w.waitingApproval, returned: w.returned, completed: current.filter((r) => r.i.inspectorId === id).length };
      })
      .sort((a, b) => b.inProgress + b.waitingApproval + b.returned + b.completed - (a.inProgress + a.waitingApproval + a.returned + a.completed) || a.name.localeCompare(b.name))
      .slice(0, 100);
    return {
      from: data.from,
      to: data.to,
      previousFrom: data.previousFrom,
      previousTo: data.previousTo,
      current: kpis(current),
      previous: kpis(data.previous),
      open: workload(open),
      trend: months(data).map((m) => ({ month: m.key, kpis: kpis(current.filter((r) => inMonth(r.kpi.completedAt, m))) })),
      pareto: pareto(defects),
      severity,
      results: {
        pass: current.filter((r) => r.kpi.result === 'Pass').length,
        conditionalPass: current.filter((r) => r.kpi.result === 'ConditionalPass').length,
        fail: current.filter((r) => r.kpi.result === 'Fail').length,
      },
      sites,
      inspectors,
      capas: computeCapaStats(capaRows(query, data).map(capaInput), new Date().toISOString().slice(0, 10), data.start, data.end),
      score: scoreKpi(current, data.previous),
      reinspections: reinspectionStats(data.currentReinspections),
    };
  };

  /** Release 4 (P13): the mean score of the scored inspections (DashboardService.AverageScore). */
  const scoreKpi = (current: Row[], previous: Row[]) => {
    const scores = (rows: Row[]) => rows.map((r) => assess(r.i).score?.percent).filter((x): x is number => x !== undefined);
    const avg = (xs: number[]) => (xs.length ? roundAway(xs.reduce((a, b) => a + b, 0) / xs.length, 1) : null);
    const c = scores(current);
    const p = scores(previous);
    return { scored: c.length, average: avg(c), previousScored: p.length, previousAverage: avg(p) };
  };

  const costOfPoorQuality = (query: DashboardQuery = {}): CopqDashboard => {
    const data = load(query);
    const { local, currency } = currencyOf(query);
    const defects = data.currentDefects;
    const current = copq(defects, local);
    const previous = copq(data.previousDefects, local);
    const per = (total: number, n: number) => (n > 0 ? round(total / n, 2) : null);
    const all = types();
    const typeOf = (id: Id | null) => all.find((t) => t.id === id);
    const categoryOf = (id: Id | null) => db.defectCategories.find((c) => c.id === id);
    const typeGroups = groupBy(
      defects,
      (r) => r.d.defectTypeId,
      (id) => {
        const t = typeOf(id);
        return { id: t ? id : null, code: t?.code ?? null, name: t?.name ?? null };
      },
    );
    return {
      from: data.from,
      to: data.to,
      previousFrom: data.previousFrom,
      previousTo: data.previousTo,
      currency,
      current,
      previous,
      inspections: data.current.length,
      costPerInspection: per(current.total, data.current.length),
      previousCostPerInspection: per(previous.total, data.previous.length),
      trend: months(data).map((m) => ({ month: m.key, copq: copq(defects.filter((r) => inMonth(r.completedAt, m)), local) })),
      sites: rank(
        visibleSites(query).map((s) => ({ id: s.id, code: s.code, name: { en: s.name }, rows: defects.filter((r) => r.i.siteId === s.id) })),
        local,
        false,
        null,
      ),
      categories: rank(
        groupBy(
          defects,
          (r) => typeOf(r.d.defectTypeId)?.categoryId ?? null,
          (id) => {
            const c = categoryOf(id);
            return { id: c ? id : null, code: null, name: c?.name ?? null };
          },
        ),
        local,
        false,
        null,
      ),
      typesByCost: rank(typeGroups, local, false, PARETO_TOP),
      typesByQuantity: rank(typeGroups, local, true, PARETO_TOP),
      dispositions: rank(
        DISPOSITIONS.map((x) => ({ id: null, code: x, name: null, rows: defects.filter((r) => r.d.disposition === x) })).filter((g) => g.rows.length > 0),
        local,
        false,
        null,
      ),
      suppliers: rank(
        groupBy(
          defects,
          (r) => r.d.supplierId,
          (id) => {
            const s = db.suppliers.find((x) => x.id === id);
            return { id: s ? id : null, code: s?.number ?? null, name: s ? { en: s.name } : null };
          },
        ),
        local,
        false,
        PARETO_TOP,
      ),
      productTypes: rank(
        groupBy(
          defects,
          (r) => r.i.productTypeId,
          (id) => {
            const p = db.productTypes.find((x) => x.id === id);
            return { id: p ? id : null, code: p?.code ?? null, name: p?.name ?? null };
          },
        ),
        local,
        false,
        null,
      ),
    };
  };

  /** Release 4 (P15): reviewed self-inspections per supplier, shown apart from the score. */
  const selfScores = (query: DashboardQuery, data: Data) =>
    // A self-inspection belongs to a supplier's lot, not to a customer.
    query.customerId ? new Map<Id, SelfInspectionScore>() : selfInspectionScores(db, ctx.user(), data.from, data.to, query.siteId, query.supplierId, query.productTypeId, query.itemNo);

  // ----- Round 3, batch B: complaints and NCRs (DashboardService.Records) -----

  const productTypeOfItem = (itemNo: string) => {
    const code = db.items.find((x) => x.number === itemNo)?.productTypeCode;
    return code ? db.productTypes.find((p) => p.code === code)?.id : undefined;
  };
  const complaintScope = (query: DashboardQuery): MockComplaint[] => {
    const u = ctx.user();
    return db.complaints.filter(
      (c) =>
        canSeeSite(u, c.siteId) &&
        (!query.siteId || c.siteId === query.siteId) &&
        (!query.supplierId || c.supplierId === query.supplierId) &&
        (!query.customerId || c.customerId === query.customerId) &&
        (!query.itemNo || c.itemNo === query.itemNo) &&
        (!query.productTypeId || productTypeOfItem(c.itemNo) === query.productTypeId),
    );
  };
  const ncrScope = (query: DashboardQuery): MockNcr[] => {
    const u = ctx.user();
    const inspection = (n: MockNcr) => db.inspections.find((i) => i.id === n.inspectionId);
    return db.flow.ncrs.filter(
      (n) =>
        canSeeSite(u, n.siteId) &&
        (!query.siteId || n.siteId === query.siteId) &&
        (!query.supplierId || n.supplierId === query.supplierId) &&
        (!query.customerId || db.complaints.some((c) => c.ncrId === n.id && c.customerId === query.customerId)) &&
        (!query.itemNo || n.itemNo === query.itemNo) &&
        (!query.inspectionTypeId || inspection(n)?.inspectionTypeId === query.inspectionTypeId) &&
        (!query.productTypeId || (n.inspectionId ? inspection(n)?.productTypeId : productTypeOfItem(n.itemNo)) === query.productTypeId),
    );
  };

  interface DateRow {
    status: string;
    isOpen: boolean;
    openedOn: string;
    closedAt: string | null;
    overdue: boolean;
    justified: boolean | null;
    respondedAt: string | null;
  }
  const recordKpis = (rows: DateRow[], data: Data, withJustified: boolean): RecordKpis => {
    const closed = rows.filter((r) => !!r.closedAt && r.closedAt >= data.start && r.closedAt < data.end);
    const answered = rows.filter((r) => !!r.respondedAt && r.respondedAt >= data.start && r.respondedAt < data.end);
    const days = (r: DateRow) => Math.max(0, dayNumber(r.closedAt!.slice(0, 10)) - dayNumber(r.openedOn));
    return {
      opened: rows.filter((r) => r.openedOn >= data.from && r.openedOn <= data.to).length,
      previousOpened: rows.filter((r) => r.openedOn >= data.previousFrom && r.openedOn <= data.previousTo).length,
      closed: closed.length,
      previousClosed: rows.filter((r) => !!r.closedAt && r.closedAt >= `${data.previousFrom}T00:00:00.000Z` && r.closedAt < data.start).length,
      open: rows.filter((r) => r.isOpen).length,
      overdue: rows.filter((r) => r.overdue).length,
      avgDaysToClose: closed.length ? round(closed.reduce((n, r) => n + days(r), 0) / closed.length, 1) : null,
      justifiedRate: withJustified && answered.length ? round((100 * answered.filter((r) => r.justified === true).length) / answered.length, 1) : null,
    };
  };
  const ages = (rows: DateRow[], statuses: string[]): RecordAgeRow[] => {
    const today = dayNumber(new Date().toISOString().slice(0, 10));
    return statuses.map((status) => {
      const list = rows.filter((r) => r.isOpen && r.status === status).map((r) => today - dayNumber(r.openedOn));
      return { status, days0To30: list.filter((a) => a <= 30).length, days31To90: list.filter((a) => a > 30 && a <= 90).length, over90: list.filter((a) => a > 90).length, total: list.length };
    });
  };
  const recordTrend = (rows: DateRow[], data: Data): RecordMonth[] =>
    months(data).map((m) => ({
      month: m.key,
      opened: rows.filter((r) => r.openedOn >= data.from && r.openedOn <= data.to && r.openedOn.slice(0, 7) === m.key).length,
      closed: rows.filter((r) => !!r.closedAt && r.closedAt >= data.start && r.closedAt < data.end && inMonth(r.closedAt, m)).length,
    }));
  /** Largest first; after the top 10 the rest is one "other" row. */
  const top = (groups: RecordGroup[]): RecordGroup[] => {
    const label = (g: RecordGroup) => g.code ?? g.name ?? g.text?.en ?? '~';
    const ranked = [...groups].sort((a, b) => b.count - a.count || cmp(label(a), label(b)));
    const rest = ranked.slice(PARETO_TOP);
    const shown = ranked.slice(0, PARETO_TOP);
    if (rest.length) shown.push({ id: null, code: null, name: null, text: null, isOther: true, count: rest.reduce((n, g) => n + g.count, 0), open: rest.reduce((n, g) => n + g.open, 0) });
    return shown;
  };
  const group = <T>(rows: T[], key: (r: T) => string, describe: (first: T) => Omit<RecordGroup, 'count' | 'open' | 'isOther'>, isOpen: (r: T) => boolean): RecordGroup[] => {
    const map = new Map<string, T[]>();
    for (const r of rows) map.set(key(r), [...(map.get(key(r)) ?? []), r]);
    return [...map.values()].map((list) => ({ ...describe(list[0]!), isOther: false, count: list.length, open: list.filter(isOpen).length }));
  };
  const supplierGroup = (id: Id | null) => {
    const s = db.suppliers.find((x) => x.id === id);
    return { id: s?.id ?? null, code: s?.number ?? null, name: s?.name ?? null, text: null };
  };

  const records = (query: DashboardQuery = {}): RecordsDashboard => {
    const data = load(query);
    const today = new Date().toISOString().slice(0, 10);
    const all = types();
    const complaints = complaintScope(query);
    const complaintRows: DateRow[] = complaints.map((c) => ({
      status: c.status,
      isOpen: c.status !== 'Closed',
      openedOn: c.receivedOn,
      closedAt: c.closedAt,
      overdue: complaintOverdue(c, today),
      justified: c.justified,
      respondedAt: c.respondedAt,
    }));
    const received = complaints.filter((c) => c.receivedOn >= data.from && c.receivedOn <= data.to);
    const complaintOpen = (c: MockComplaint) => c.status !== 'Closed';
    const ncrs = ncrScope(query);
    const ncrRows: DateRow[] = ncrs.map((n) => {
      const openedOn = n.createdAt.slice(0, 10);
      const isOpen = n.status !== 'Closed';
      return { status: n.status, isOpen, openedOn, closedAt: n.closedAt, overdue: isOpen && dayNumber(today) - dayNumber(openedOn) > NCR_OVERDUE_DAYS, justified: null, respondedAt: null };
    });
    const raised = ncrs.filter((n) => n.createdAt >= data.start && n.createdAt < data.end);
    const ncrOpen = (n: MockNcr) => n.status !== 'Closed';
    return {
      from: data.from,
      to: data.to,
      previousFrom: data.previousFrom,
      previousTo: data.previousTo,
      complaints: {
        kpis: recordKpis(complaintRows, data, true),
        openByStatus: ages(complaintRows, ['Open', 'Investigating', 'Responded']),
        byCustomer: top(group(received, (c) => `${c.customerId ?? ''}|${c.customerName}`, (c) => ({ id: c.customerId, code: c.customerNo, name: c.customerName, text: null }), complaintOpen)),
        bySupplier: top(group(received, (c) => c.supplierId ?? '', (c) => supplierGroup(c.supplierId), complaintOpen)),
        byCategory: top(
          group(
            received,
            (c) => all.find((t) => t.id === c.defectTypeId)?.categoryId ?? '',
            (c) => {
              const category = db.defectCategories.find((x) => x.id === all.find((t) => t.id === c.defectTypeId)?.categoryId);
              return { id: category?.id ?? null, code: null, name: null, text: category?.name ?? null };
            },
            complaintOpen,
          ),
        ),
        trend: recordTrend(complaintRows, data),
      },
      ncrs: {
        kpis: recordKpis(ncrRows, data, false),
        openByStatus: ages(ncrRows, ['Open', 'InReview', 'Decided']),
        bySupplier: top(group(raised, (n) => n.supplierId ?? '', (n) => supplierGroup(n.supplierId), ncrOpen)),
        byDefectType: top(
          group(
            raised,
            (n) => ncrDefectTypeId(db, n) ?? '',
            (n) => {
              const t = all.find((x) => x.id === ncrDefectTypeId(db, n));
              return { id: t?.id ?? null, code: t?.code ?? null, name: null, text: t?.name ?? null };
            },
            ncrOpen,
          ),
        ),
        trend: recordTrend(ncrRows, data),
      },
    };
  };

  /** NCRs raised and complaints received in the period per supplier, for the scorecard. */
  const recordCounts = (query: DashboardQuery, data: Data) => {
    const count = (ids: (Id | null)[]) => {
      const map = new Map<Id, number>();
      for (const id of ids) if (id) map.set(id, (map.get(id) ?? 0) + 1);
      return map;
    };
    return {
      ncrs: count(ncrScope(query).filter((n) => n.createdAt >= data.start && n.createdAt < data.end).map((n) => n.supplierId)),
      complaints: count(complaintScope(query).filter((c) => c.receivedOn >= data.from && c.receivedOn <= data.to).map((c) => c.supplierId)),
    };
  };
  type Counts = ReturnType<typeof recordCounts>;

  const score = (supplierId: Id, data: Data, capas: MockCapa[], local: boolean, self: Map<Id, SelfInspectionScore>, counts: Counts): SupplierScore => {
    const s = db.suppliers.find((x) => x.id === supplierId);
    const k = kpis(data.current.filter((r) => r.i.supplierId === supplierId));
    const mine = data.currentDefects.filter((r) => r.d.supplierId === supplierId);
    const today = new Date().toISOString().slice(0, 10);
    const open = capas.filter((c) => c.supplierId === supplierId && c.status !== 'Closed');
    const critical = mine.filter((r) => r.d.severity === 'Critical').length;
    const overdue = open.filter((c) => c.dueDate < today).length;
    const value = supplierScore(k.passRate, critical, overdue);
    return {
      supplierId,
      number: s?.number ?? '',
      name: s?.name ?? '',
      kpis: k,
      critical,
      major: mine.filter((r) => r.d.severity === 'Major').length,
      minor: mine.filter((r) => r.d.severity === 'Minor').length,
      defectQuantity: mine.reduce((n, r) => n + r.d.quantity, 0),
      copq: copq(mine, local).total,
      openCapas: open.length,
      overdueCapas: overdue,
      ncrs: counts.ncrs.get(supplierId) ?? 0,
      complaints: counts.complaints.get(supplierId) ?? 0,
      score: value,
      rating: supplierRating(value),
      selfInspections: self.get(supplierId) ?? null,
    };
  };

  const scorecard = (query: DashboardQuery = {}): SupplierScorecard => {
    const data = load(query);
    const { local, currency } = currencyOf(query);
    const capas = capaRows(query, data);
    const self = selfScores(query, data);
    const counts = recordCounts(query, data);
    const ids = new Set<Id>(
      [
        ...data.current.map((r) => r.i.supplierId),
        ...self.keys(),
        ...data.currentDefects.map((r) => r.d.supplierId),
        ...capas.filter((c) => c.status !== 'Closed').map((c) => c.supplierId),
        ...counts.ncrs.keys(),
        ...counts.complaints.keys(),
      ].filter((x): x is Id => !!x && db.suppliers.some((s) => s.id === x)),
    );
    return {
      from: data.from,
      to: data.to,
      currency,
      suppliers: [...ids].map((id) => score(id, data, capas, local, self, counts)).sort((a, b) => a.name.localeCompare(b.name)),
    };
  };

  const detail = (supplierId: Id, filters: DashboardQuery = {}): SupplierDetail => {
    const query: DashboardQuery = { ...filters, supplierId };
    const data = load(query);
    if (!db.suppliers.some((s) => s.id === supplierId)) fail(404, 'Not found', 'The supplier was not found.');
    const { local, currency } = currencyOf(query);
    const capas = capaRows(query, data);
    return {
      from: data.from,
      to: data.to,
      previousFrom: data.previousFrom,
      previousTo: data.previousTo,
      currency,
      current: score(supplierId, data, capas, local, selfScores(query, data), recordCounts(query, data)),
      previous: kpis(data.previous),
      previousCopq: copq(data.previousDefects, local).total,
      trend: months(data).map((m) => {
        const defects = data.currentDefects.filter((r) => inMonth(r.completedAt, m));
        return { month: m.key, kpis: kpis(data.current.filter((r) => inMonth(r.kpi.completedAt, m))), defectQuantity: defects.reduce((n, r) => n + r.d.quantity, 0), copq: copq(defects, local).total };
      }),
      topDefects: pareto(data.currentDefects),
    };
  };

  return {
    getQualityDashboard: async (query) => quality(query),
    exportQualityDashboard: async (query, table = 'summary') => {
      if (!QUALITY_TABLES.includes(table)) invalid('table', 'Choose summary, pareto, severity, results or workload.');
      const d = quality(query);
      const range = (from: string, to: string) => `${from} to ${to}`;
      let lines: string[];
      switch (table) {
        case 'pareto':
          lines = [
            'Rank;Code;Defect type;Defects;Quantity;Share (%);Cumulative (%)',
            ...d.pareto.map((p, i) => [p.isOther ? '' : String(i + 1), cell(p.code), cell(p.isOther ? 'Other types' : (p.name?.en ?? 'Not in catalogue')), String(p.count), num(p.quantity), num(p.percent), num(p.cumulativePercent)].join(';')),
          ];
          break;
        case 'severity':
          lines = ['Severity;Defects;Quantity', ...d.severity.map((s) => [s.severity, String(s.count), num(s.quantity)].join(';'))];
          break;
        case 'results':
          lines = ['Result;Inspections', `Pass;${d.results.pass}`, `ConditionalPass;${d.results.conditionalPass}`, `Fail;${d.results.fail}`];
          break;
        case 'workload':
          lines = ['Inspector;In progress;Waiting approval;Returned;Completed', ...d.inspectors.map((w) => [cell(w.name), w.inProgress, w.waitingApproval, w.returned, w.completed].join(';'))];
          break;
        default: {
          const line = (kind: string, key: string, k: KpiSet, openNow: number | null) =>
            [kind, cell(key), String(k.completed), num(k.passRate), num(k.firstPassYield), num(k.defectsPer100), num(k.unitsInspected), num(k.defectQuantity), num(k.avgLeadTimeHours), num(k.avgApprovalWaitHours), openNow === null ? '' : String(openNow)].join(';');
          lines = [
            'Table;Month or site;Inspections completed;Pass rate (%);First-pass yield (%);Defects per 100 units;Units inspected;Defect quantity;Avg lead time (h);Avg approval wait (h);Open now',
            ...d.trend.map((p) => line('Month', p.month, p.kpis, null)),
            ...d.sites.map((s) => line('Site', s.siteCode, s.kpis, s.open.total)),
            line('Total', range(d.from, d.to), d.current, d.open.total),
            line('Previous period', range(d.previousFrom, d.previousTo), d.previous, null),
          ];
        }
      }
      const file = table === 'summary' ? 'quality-dashboard' : `quality-${table}`;
      return csvFile(lines, `${file}-${d.from}-${d.to}.csv`);
    },
    getCopqDashboard: async (query) => costOfPoorQuality(query),
    exportCopqDashboard: async (query) => {
      const d = costOfPoorQuality(query);
      const line = (kind: string, code: string | null, name: string, c: CopqSet, share: number | null) =>
        [kind, cell(code), cell(name), String(c.defects), num(c.quantity), num(c.hours), num(c.labour), num(c.material), num(c.total), num(share), d.currency].join(';');
      const lines = (kind: string, rows: CopqRow[], none: string) => rows.map((r) => line(kind, r.code, r.isOther ? 'Other' : (r.name?.en ?? (r.code === null ? none : '')), r.copq, r.percent));
      return csvFile(
        [
          'Table;Code;Name;Defects;Quantity;Hours;Labour;Material;Total;Share (%);Currency',
          ...d.trend.map((p) => line('Month', p.month, '', p.copq, null)),
          ...lines('Site', d.sites, ''),
          ...lines('Category', d.categories, 'Not in catalogue'),
          ...lines('Defect type', d.typesByCost, 'Not in catalogue'),
          ...lines('Disposition', d.dispositions, ''),
          ...lines('Supplier', d.suppliers, 'No supplier'),
          ...lines('Product type', d.productTypes, 'No product type'),
          line('Total', null, `${d.from} to ${d.to}`, d.current, null),
          line('Previous period', null, `${d.previousFrom} to ${d.previousTo}`, d.previous, null),
        ],
        `cost-of-poor-quality-${d.from}-${d.to}.csv`,
      );
    },
    getSupplierScorecard: async (query) => scorecard(query),
    exportSupplierScorecard: async (query) => {
      const d = scorecard(query);
      return csvFile(
        [
          'Supplier number;Supplier;Inspections completed;Pass rate (%);First-pass yield (%);Defects per 100 units;Critical defects;Major defects;Minor defects;Defect quantity;Cost of poor quality;Currency;Open CAPAs;Overdue CAPAs;NCRs;Complaints;Score;Rating',
          ...d.suppliers.map((s) =>
            [cell(s.number), cell(s.name), s.kpis.completed, num(s.kpis.passRate), num(s.kpis.firstPassYield), num(s.kpis.defectsPer100), s.critical, s.major, s.minor, num(s.defectQuantity), num(s.copq), d.currency, s.openCapas, s.overdueCapas, s.ncrs, s.complaints, num(s.score), s.rating ?? ''].join(';'),
          ),
        ],
        `supplier-scorecard-${d.from}-${d.to}.csv`,
      );
    },
    getSupplierDetail: async (id, query) => detail(id, query),
    getRecordsDashboard: async (query) => records(query),
    exportRecordsDashboard: async (query) => {
      const d = records(query);
      const blank = ['', '', '', ''];
      const kpiLines = (register: string, k: RecordKpis) =>
        [
          ['Opened in period', k.opened],
          ['Opened in previous period', k.previousOpened],
          ['Closed in period', k.closed],
          ['Closed in previous period', k.previousClosed],
          ['Open now', k.open],
          ['Overdue now', k.overdue],
          ['Average days to close', k.avgDaysToClose],
          ...(k.justifiedRate === null ? [] : [['Justified (%)', k.justifiedRate] as const]),
        ].map(([name, value]) => [register, 'KPI', '', name, typeof value === 'number' ? num(value) : '', ...blank].join(';'));
      const ageLines = (register: string, rows: RecordAgeRow[]) => rows.map((a) => [register, 'Open by status', '', a.status, a.total, a.total, a.days0To30, a.days31To90, a.over90].join(';'));
      const groupLines = (register: string, table: string, rows: RecordGroup[], none: string) =>
        rows.map((g) => [register, table, cell(g.code), cell(g.isOther ? 'Other' : (g.name ?? g.text?.en ?? none)), g.count, g.open, '', '', ''].join(';'));
      const trendLines = (register: string, rows: RecordMonth[]) =>
        rows.flatMap((m) => [[register, 'Month opened', m.month, '', m.opened, ...blank].join(';'), [register, 'Month closed', m.month, '', m.closed, ...blank].join(';')]);
      return csvFile(
        [
          'Register;Table;Code;Name;Count;Open now;0-30 days;31-90 days;Over 90 days',
          ...kpiLines('Complaints', d.complaints.kpis),
          ...ageLines('Complaints', d.complaints.openByStatus),
          ...groupLines('Complaints', 'Customer', d.complaints.byCustomer, ''),
          ...groupLines('Complaints', 'Supplier', d.complaints.bySupplier, 'No supplier'),
          ...groupLines('Complaints', 'Defect category', d.complaints.byCategory, 'No defect type'),
          ...trendLines('Complaints', d.complaints.trend),
          ...kpiLines('NCRs', d.ncrs.kpis),
          ...ageLines('NCRs', d.ncrs.openByStatus),
          ...groupLines('NCRs', 'Supplier', d.ncrs.bySupplier, 'No supplier'),
          ...groupLines('NCRs', 'Defect type', d.ncrs.byDefectType, 'No defect type'),
          ...trendLines('NCRs', d.ncrs.trend),
        ],
        `complaints-ncrs-${d.from}-${d.to}.csv`,
      );
    },
    getDashboardItems: async () => {
      allowed({});
      return db.items.filter((i) => i.isActive).sort((a, b) => a.number.localeCompare(b.number)).map((i) => ({ number: i.number, name: i.name }));
    },
  };
}
