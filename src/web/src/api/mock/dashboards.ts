// Quality dashboard of the mock, computed from its in-memory inspections with the same rules as
// DashboardService (same KPI maths: lib/kpi.ts).
import type { Api } from '../api';
import type { DashboardQuery, Id, InspectorWorkload, KpiSet, OpenWorkload, ParetoRow, QualityDashboard, SeverityRow } from '../types';
import { SEVERITIES } from '../types';
import { computeKpis, percent, type KpiInput } from '../../lib/kpi';
import { canSeeSite } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import type { MockInspection } from './inspections';

const MAX_DAYS = 732;
const PARETO_TOP = 10;
const DAY = 86_400_000;

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const fromDayNumber = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

interface Row {
  i: MockInspection;
  kpi: KpiInput;
}

type DashboardsApi = Pick<Api, 'getQualityDashboard' | 'exportQualityDashboard'>;

export function dashboardsApi(ctx: MockContext): DashboardsApi {
  const { db } = ctx;

  const compute = (query: DashboardQuery = {}): QualityDashboard => {
    const u = ctx.user();
    if (u.isExternal || !u.roles.some((r) => r === 'QcManager' || r === 'Management' || r === 'Admin')) fail(403, 'Forbidden', 'Dashboards are for QC managers and management.');
    if (query.siteId && !canSeeSite(u, query.siteId)) fail(403, 'Forbidden', 'You do not have access to this site.');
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

    const scope = db.inspections.filter(
      (i) => canSeeSite(u, i.siteId) && (!query.siteId || i.siteId === query.siteId) && (!query.inspectionTypeId || i.inspectionTypeId === query.inspectionTypeId),
    );
    const rows: Row[] = scope
      .filter((i) => (i.status === 'Approved' || i.status === 'Closed') && i.approvedAt && i.approvedAt >= prevStart && i.approvedAt < end)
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
    const current = rows.filter((r) => r.kpi.completedAt >= start);
    const previous = rows.filter((r) => r.kpi.completedAt < start);
    const kpis = (list: Row[]): KpiSet => computeKpis(list.map((r) => r.kpi));
    const open = scope.filter((i) => i.status === 'Draft' || i.status === 'InProgress' || i.status === 'Submitted' || i.status === 'Returned');
    const workload = (list: MockInspection[]): OpenWorkload => {
      const w = {
        inProgress: list.filter((i) => i.status === 'Draft' || i.status === 'InProgress').length,
        waitingApproval: list.filter((i) => i.status === 'Submitted').length,
        returned: list.filter((i) => i.status === 'Returned').length,
      };
      return { ...w, total: w.inProgress + w.waitingApproval + w.returned };
    };

    // Monthly trend: every calendar month that overlaps the period.
    const trend = [];
    const first = new Date(`${start}T00:00:00Z`);
    for (let m = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1)); m.toISOString().slice(0, 10) <= fromDayNumber(to); m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
      const month = m.toISOString().slice(0, 7);
      trend.push({ month, kpis: kpis(current.filter((r) => r.kpi.completedAt.slice(0, 7) === month)) });
    }

    // Pareto by defect type (top 10 + other).
    const defects = current.flatMap((r) => r.i.defects);
    const total = defects.reduce((n, d) => n + d.quantity, 0);
    const types = db.defectCategories.flatMap((c) => c.types);
    const groups = new Map<string, { typeId: Id | null; count: number; quantity: number }>();
    for (const d of defects) {
      const key = d.defectTypeId ?? '';
      const g = groups.get(key) ?? { typeId: d.defectTypeId, count: 0, quantity: 0 };
      g.count += 1;
      g.quantity += d.quantity;
      groups.set(key, g);
    }
    const codeOf = (id: Id | null) => types.find((t) => t.id === id)?.code ?? '~';
    const ranked = [...groups.values()].sort((a, b) => b.quantity - a.quantity || b.count - a.count || (codeOf(a.typeId) < codeOf(b.typeId) ? -1 : codeOf(a.typeId) > codeOf(b.typeId) ? 1 : 0));
    const pareto: ParetoRow[] = ranked.slice(0, PARETO_TOP).map((g) => {
      const type = types.find((t) => t.id === g.typeId);
      return { defectTypeId: g.typeId, code: type?.code ?? null, name: type?.name ?? null, isOther: false, count: g.count, quantity: g.quantity, percent: 0, cumulativePercent: 0 };
    });
    const rest = ranked.slice(PARETO_TOP);
    if (rest.length) {
      pareto.push({ defectTypeId: null, code: null, name: null, isOther: true, count: rest.reduce((n, g) => n + g.count, 0), quantity: rest.reduce((n, g) => n + g.quantity, 0), percent: 0, cumulativePercent: 0 });
    }
    let running = 0;
    for (const p of pareto) {
      running += p.quantity;
      p.percent = percent(p.quantity, total) ?? 0;
      p.cumulativePercent = percent(running, total) ?? 0;
    }

    const severity: SeverityRow[] = SEVERITIES.map((s) => {
      const list = defects.filter((d) => d.severity === s);
      return { severity: s, count: list.length, quantity: list.reduce((n, d) => n + d.quantity, 0) };
    });

    const sites = db.sites
      .filter((s) => canSeeSite(u, s.id) && (!query.siteId || s.id === query.siteId) && (s.isActive || s.id === query.siteId))
      .map((s) => ({ siteId: s.id, siteCode: s.code, siteName: s.name, kpis: kpis(current.filter((r) => r.i.siteId === s.id)), open: workload(open.filter((i) => i.siteId === s.id)) }));

    const inspectorIds = [...new Set([...open.map((i) => i.inspectorId), ...current.map((r) => r.i.inspectorId)])];
    const inspectors: InspectorWorkload[] = inspectorIds
      .map((id) => {
        const w = workload(open.filter((i) => i.inspectorId === id));
        return { userId: id, name: db.users.find((x) => x.id === id)?.name ?? '', inProgress: w.inProgress, waitingApproval: w.waitingApproval, returned: w.returned, completed: current.filter((r) => r.i.inspectorId === id).length };
      })
      .sort((a, b) => b.inProgress + b.waitingApproval + b.returned + b.completed - (a.inProgress + a.waitingApproval + a.returned + a.completed) || a.name.localeCompare(b.name))
      .slice(0, 100);

    return {
      from: start,
      to: fromDayNumber(to),
      previousFrom: prevStart,
      previousTo: fromDayNumber(prevTo),
      current: kpis(current),
      previous: kpis(previous),
      open: workload(open),
      trend,
      pareto,
      severity,
      results: {
        pass: current.filter((r) => r.kpi.result === 'Pass').length,
        conditionalPass: current.filter((r) => r.kpi.result === 'ConditionalPass').length,
        fail: current.filter((r) => r.kpi.result === 'Fail').length,
      },
      sites,
      inspectors,
    };
  };

  return {
    getQualityDashboard: async (query) => compute(query),
    exportQualityDashboard: async (query) => {
      const d = compute(query);
      const num = (v: number | null) => (v === null ? '' : String(Math.round(v * 100) / 100));
      const cell = (v: string) => {
        const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
        return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const line = (table: string, key: string, k: KpiSet, openNow: number | null) =>
        [table, cell(key), String(k.completed), num(k.passRate), num(k.firstPassYield), num(k.defectsPer100), num(k.unitsInspected), num(k.defectQuantity), num(k.avgLeadTimeHours), num(k.avgApprovalWaitHours), openNow === null ? '' : String(openNow)].join(';');
      const head = 'Table;Month or site;Inspections completed;Pass rate (%);First-pass yield (%);Defects per 100 units;Units inspected;Defect quantity;Avg lead time (h);Avg approval wait (h);Open now';
      const lines = [
        head,
        ...d.trend.map((p) => line('Month', p.month, p.kpis, null)),
        ...d.sites.map((s) => line('Site', s.siteCode, s.kpis, s.open.total)),
        line('Total', `${d.from} to ${d.to}`, d.current, d.open.total),
        line('Previous period', `${d.previousFrom} to ${d.previousTo}`, d.previous, null),
      ];
      const csv = '﻿' + lines.join('\r\n') + '\r\n';
      return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName: `quality-dashboard-${d.from}-${d.to}.csv` };
    },
  };
}
