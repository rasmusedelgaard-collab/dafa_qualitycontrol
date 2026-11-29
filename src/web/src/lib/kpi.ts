// KPI maths of the quality dashboard. Mirrors Dafa.Quality.Core.Dashboards.DashboardMath with the
// same reference cases (kpi.test.ts / DashboardMathTests); definitions in docs/DECISIONS.md.
import type { InspectionResult, KpiSet } from '../api/types';

/** One completed inspection as the KPI maths sees it. */
export interface KpiInput {
  result: InspectionResult;
  everReturned: boolean;
  createdAt: string;
  submittedAt: string | null;
  completedAt: string;
  /** A QC manager approved it (false for types without approval). */
  approvedByPerson: boolean;
  /** Sample size, or lot size when there is no sampling. */
  units: number;
  defectQuantity: number;
}

/** Half away from zero, like C# MidpointRounding.AwayFromZero for the positive values used here. */
export function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** part ÷ whole as a percentage with one decimal; null when whole is 0. */
export function percent(part: number, whole: number): number | null {
  return whole > 0 ? round((part / whole) * 100, 1) : null;
}

const hours = (from: string, to: string) => Math.max(0, (Date.parse(to) - Date.parse(from)) / 3_600_000);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function computeKpis(rows: KpiInput[]): KpiSet {
  const completed = rows.length;
  const passed = rows.filter((r) => r.result === 'Pass' || r.result === 'ConditionalPass').length;
  const firstPass = rows.filter((r) => r.result === 'Pass' && !r.everReturned).length;
  const measured = rows.filter((r) => r.units > 0);
  const units = measured.reduce((n, r) => n + r.units, 0);
  const defects = measured.reduce((n, r) => n + r.defectQuantity, 0);
  const lead = avg(rows.map((r) => hours(r.createdAt, r.completedAt)));
  const wait = avg(rows.filter((r) => r.approvedByPerson && r.submittedAt).map((r) => hours(r.submittedAt!, r.completedAt)));
  return {
    completed,
    passed,
    firstPass,
    unitsInspected: units,
    defectQuantity: defects,
    passRate: percent(passed, completed),
    firstPassYield: percent(firstPass, completed),
    defectsPer100: units > 0 ? round((defects / units) * 100, 2) : null,
    avgLeadTimeHours: lead === null ? null : round(lead, 1),
    avgApprovalWaitHours: wait === null ? null : round(wait, 1),
  };
}
