import { describe, expect, it } from 'vitest';
import type { InspectionResult } from '../api/types';
import { computeCapaStats, computeCopq, computeKpis, splitCost, supplierRating, supplierScore, type CapaInput, type CopqInput, type KpiInput } from './kpi';

// Same reference cases as DashboardMathTests in tests/Dafa.Quality.Tests/DashboardTests.cs.
const t0 = Date.UTC(2026, 10, 2, 8, 0, 0);
const at = (h: number) => new Date(t0 + h * 3_600_000).toISOString();
const row = (result: InspectionResult, everReturned: boolean, submitted: number, completed: number, approvedByPerson: boolean, units: number, defectQuantity: number): KpiInput => ({
  result,
  everReturned,
  createdAt: at(0),
  submittedAt: at(submitted),
  completedAt: at(completed),
  approvedByPerson,
  units,
  defectQuantity,
});

describe('computeKpis', () => {
  it('gives nulls, not 0 %, without data', () => {
    const k = computeKpis([]);
    expect(k.completed).toBe(0);
    expect([k.passRate, k.firstPassYield, k.defectsPer100, k.avgLeadTimeHours, k.avgApprovalWaitHours]).toEqual([null, null, null, null, null]);
  });

  it('computes the reference case', () => {
    const k = computeKpis([
      row('Pass', false, 2, 4, true, 50, 0),
      row('ConditionalPass', true, 10, 12, true, 50, 2),
      row('Fail', false, 1, 7, true, 50, 1),
      row('Pass', false, 3, 3, false, 5, 0),
    ]);
    expect(k).toEqual({
      completed: 4,
      passed: 3,
      firstPass: 2,
      unitsInspected: 155,
      defectQuantity: 3,
      passRate: 75,
      firstPassYield: 50,
      defectsPer100: 1.94,
      avgLeadTimeHours: 6.5,
      avgApprovalWaitHours: 3.3,
    });
  });

  it('leaves inspections without units out of defects per 100 and rounds rates to one decimal', () => {
    const k = computeKpis([row('Pass', true, 1, 2, true, 0, 3), row('Fail', false, 1, 2, true, 0, 0), row('Pass', false, 1, 2, true, 0, 0)]);
    expect(k.passRate).toBe(66.7);
    expect(k.firstPassYield).toBe(33.3);
    expect(k.unitsInspected).toBe(0);
    expect(k.defectQuantity).toBe(0);
    expect(k.defectsPer100).toBeNull();
  });
});

// Same reference cases as CopqMathTests in tests/Dafa.Quality.Tests/DashboardTests.cs.
describe('computeCopq', () => {
  const c = (quantity: number, hours: number | null, hourlyRate: number, costTotal: number, costDkk: number): CopqInput => ({ quantity, hours, hourlyRate, costTotal, costDkk });
  const rows = [c(2, 1.5, 400, 850, 850), c(1, 2, 120, 240, 420), c(3, null, 55, 99.99, 745.43), c(1, 0.5, 333.33, 176.67, 1317.07)];

  it('splits cost into labour and material in the site currency and in DKK', () => {
    expect(computeCopq(rows, true)).toEqual({ defects: 4, quantity: 7, hours: 4, labour: 1006.67, material: 359.99, total: 1366.66 });
    const dkk = computeCopq(rows, false);
    expect([dkk.labour, dkk.material, dkk.total]).toEqual([2262.52, 1069.98, 3332.5]);
  });

  it('keeps labour within the total and gives zero without rows', () => {
    expect(splitCost(c(1, 2, 100, 150, 150), true)).toEqual({ labour: 150, material: 0 });
    expect(computeCopq([], false)).toEqual({ defects: 0, quantity: 0, hours: 0, labour: 0, material: 0, total: 0 });
  });
});

describe('computeCapaStats', () => {
  const at = (month: number, day: number, hour = 0) => new Date(Date.UTC(2026, month - 1, day, hour)).toISOString();
  const r = (status: CapaInput['status'], dueDate: string, createdAt: string, closedAt: string | null = null): CapaInput => ({ status, dueDate, createdAt, closedAt });

  it('counts open, overdue and verification now and the days to close in the period', () => {
    const rows = [
      r('Open', '2026-12-10', at(11, 20)),
      r('InProgress', '2026-11-20', at(11, 1)),
      r('Verification', '2026-11-29', at(11, 2)),
      r('Closed', '2026-11-15', at(10, 20), at(11, 4, 12)),
      r('Closed', '2026-11-01', at(11, 10), at(11, 20)),
      r('Closed', '2026-10-01', at(9, 1), at(10, 15)),
    ];
    expect(computeCapaStats(rows, '2026-11-30', at(11, 1), at(12, 1))).toEqual({ open: 3, overdue: 2, verification: 1, closedInPeriod: 2, avgDaysToClose: 12.8 });
    expect(computeCapaStats([], '2026-11-30', at(11, 1), at(12, 1)).avgDaysToClose).toBeNull();
  });
});

describe('supplierScore', () => {
  it.each([
    [96, 0, 0, 96, 'A'],
    [100, 1, 1, 90, 'A'],
    [88.9, 1, 0, 83.9, 'B'],
    [80, 2, 1, 65, 'C'],
    [64.9, 1, 0, 59.9, 'D'],
    [10, 3, 0, 0, 'D'],
  ] as const)('pass rate %s, %s critical, %s overdue gives %s (%s)', (passRate, critical, overdue, score, rating) => {
    const s = supplierScore(passRate, critical, overdue);
    expect(s).toBe(score);
    expect(supplierRating(s)).toBe(rating);
  });

  it('gives no score without inspections', () => {
    expect(supplierScore(null, 2, 1)).toBeNull();
    expect(supplierRating(null)).toBeNull();
  });
});
