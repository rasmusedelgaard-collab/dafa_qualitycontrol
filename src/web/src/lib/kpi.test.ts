import { describe, expect, it } from 'vitest';
import type { InspectionResult } from '../api/types';
import { computeKpis, type KpiInput } from './kpi';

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
