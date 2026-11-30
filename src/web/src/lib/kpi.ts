// KPI maths of the quality dashboard. Mirrors Dafa.Quality.Core.Dashboards.DashboardMath with the
// same reference cases (kpi.test.ts / DashboardMathTests); definitions in docs/DECISIONS.md.
import type { CapaStats, CapaStatus, CopqSet, InspectionResult, KpiSet, SupplierRating } from '../api/types';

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

// ----- Cost of poor quality, CAPA counts and supplier score (T18) -----
// Mirrors DashboardMath.Copq / Capas / SupplierScore with the same reference cases.

/** The cost of one defect: rate fixed on the defect, total in the site currency and in DKK. */
export interface CopqInput {
  quantity: number;
  hours: number | null;
  hourlyRate: number;
  costTotal: number;
  costDkk: number;
}

/** Labour = hours × rate (at most the total), material = the rest; in DKK the total is split in the same proportion. */
export function splitCost(d: CopqInput, local: boolean): { labour: number; material: number } {
  const labour = Math.max(0, Math.min(d.costTotal, round((d.hours ?? 0) * d.hourlyRate, 2)));
  if (local) return { labour, material: round(d.costTotal - labour, 2) };
  if (d.costTotal <= 0) return { labour: 0, material: d.costDkk };
  const labourDkk = round((d.costDkk * labour) / d.costTotal, 2);
  return { labour: labourDkk, material: round(d.costDkk - labourDkk, 2) };
}

/** Cost of poor quality of a set of defects, in the site currency (local) or DKK. */
export function computeCopq(rows: CopqInput[], local: boolean): CopqSet {
  let labour = 0;
  let material = 0;
  for (const r of rows) {
    const s = splitCost(r, local);
    labour += s.labour;
    material += s.material;
  }
  return {
    defects: rows.length,
    quantity: round(rows.reduce((n, r) => n + r.quantity, 0), 2),
    hours: round(rows.reduce((n, r) => n + (r.hours ?? 0), 0), 2),
    labour: round(labour, 2),
    material: round(material, 2),
    total: round(labour + material, 2),
  };
}

/** One CAPA as the dashboard's CAPA counts see it (dueDate yyyy-MM-dd, times ISO). */
export interface CapaInput {
  status: CapaStatus;
  dueDate: string;
  createdAt: string;
  closedAt: string | null;
}

/** Not closed, overdue (not closed, due before today), in verification, closed in [start, end) and their mean days to close. */
export function computeCapaStats(rows: CapaInput[], today: string, start: string, end: string): CapaStats {
  const closed = rows.filter((r) => r.status === 'Closed' && r.closedAt && Date.parse(r.closedAt) >= Date.parse(start) && Date.parse(r.closedAt) < Date.parse(end));
  const days = avg(closed.map((r) => Math.max(0, (Date.parse(r.closedAt!) - Date.parse(r.createdAt)) / 86_400_000)));
  return {
    open: rows.filter((r) => r.status !== 'Closed').length,
    overdue: rows.filter((r) => r.status !== 'Closed' && r.dueDate < today).length,
    verification: rows.filter((r) => r.status === 'Verification').length,
    closedInPeriod: closed.length,
    avgDaysToClose: days === null ? null : round(days, 1),
  };
}

/** Score points taken off per critical defect and per overdue CAPA. */
export const CRITICAL_PENALTY = 5;
export const OVERDUE_CAPA_PENALTY = 5;

/** Pass rate − 5 per critical defect − 5 per overdue CAPA, within 0–100, one decimal; null without inspections. */
export function supplierScore(passRate: number | null, criticalDefects: number, overdueCapas: number): number | null {
  if (passRate === null) return null;
  return round(Math.min(100, Math.max(0, passRate - CRITICAL_PENALTY * criticalDefects - OVERDUE_CAPA_PENALTY * overdueCapas)), 1);
}

/** A from 90, B from 75, C from 60, D below. */
export function supplierRating(score: number | null): SupplierRating | null {
  if (score === null) return null;
  return score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D';
}
