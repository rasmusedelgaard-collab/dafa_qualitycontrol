import { describe, expect, it } from 'vitest';
import { applyLot, type SwitchCounters } from './switching';
import { acceptOneStepTighter, samplingPlan } from './aql';

const fresh = (severity: SwitchCounters['severity'] = 'Normal'): SwitchCounters => ({
  severity,
  discontinued: false,
  switchingScore: 0,
  recentLots: '',
  tightenedAccepted: 0,
  tightenedRejected: 0,
  lotCount: 0,
  lastLotAt: null,
});

/** Runs lots ("A" accepted, "R" not accepted) a week apart. */
function run(s: SwitchCounters, lots: string, { increment = 3, reduced = false, days = 7 } = {}) {
  let at = Date.parse('2026-01-05T08:00:00Z');
  for (const lot of lots) {
    at += days * 86_400_000;
    const accepted = lot === 'A';
    applyLot(s, accepted, accepted ? increment : null, new Date(at).toISOString(), reduced, 90);
  }
  return s;
}

// ISO 2859-1:1999 clause 9 (switching rules), the same cases as the server tests.
describe('AQL switching', () => {
  it('goes from normal to tightened when 2 of 5 consecutive lots are not accepted', () => {
    expect(run(fresh(), 'AARAA').severity).toBe('Normal');
    expect(run(fresh(), 'ARAAR').severity).toBe('Tightened');
    // The first R has left the window of five lots: still normal.
    expect(run(fresh(), 'RAAAAAR').severity).toBe('Normal');
  });

  it('returns from tightened to normal after 5 consecutive accepted lots', () => {
    const s = run(fresh(), 'RR');
    expect(s.severity).toBe('Tightened');
    run(s, 'AAAA');
    expect(s.severity).toBe('Tightened');
    run(s, 'A');
    expect(s.severity).toBe('Normal');
  });

  it('discontinues after 5 lots not accepted on tightened inspection', () => {
    const s = run(fresh(), 'RR');
    run(s, 'RARARR');
    expect(s).toMatchObject({ severity: 'Tightened', discontinued: false, tightenedRejected: 4 });
    run(s, 'R');
    expect(s).toMatchObject({ severity: 'Tightened', discontinued: true });
  });

  it('goes to reduced only with a switching score of 30, reduced allowed and steady production', () => {
    expect(run(fresh(), 'AAAAAAAAAA', { reduced: false }).severity).toBe('Normal');
    expect(run(fresh(), 'AAAAAAAAA', { reduced: true }).severity).toBe('Normal'); // score 27
    expect(run(fresh(), 'AAAAAAAAAA', { reduced: true }).severity).toBe('Reduced'); // score 30
    expect(run(fresh(), 'AAAAAAAAAAAAAAA', { reduced: true, increment: 2 }).severity).toBe('Reduced');
    // A gap of more than 90 days blocks the switch.
    const s = run(fresh(), 'AAAAAAAAA', { reduced: true });
    run(s, 'A', { reduced: true, days: 200 });
    expect(s.severity).toBe('Normal');
  });

  it('returns from reduced to normal on a lot not accepted, a gap, or when reduced is no longer allowed', () => {
    expect(run(fresh('Reduced'), 'AR', { reduced: true }).severity).toBe('Normal');
    expect(run(fresh('Reduced'), 'AA', { reduced: true, days: 100 }).severity).toBe('Normal');
    expect(run(fresh('Reduced'), 'A', { reduced: false }).severity).toBe('Normal');
    expect(run(fresh('Reduced'), 'AAAA', { reduced: true }).severity).toBe('Reduced');
  });
});

describe('ISO 2859-1 reduced and tightened plans', () => {
  it.each([
    // lot, aql, n, Ac, Re (reduced, Table II-C, level II)
    [1000, 2.5, 32, 2, 3, 'J'],
    // Letter J at AQL 1.0 is an arrow: the first plan below it (letter K).
    [1000, 1.0, 50, 1, 2, 'K'],
    [5000, 1.0, 80, 2, 3, 'L'],
    [5000, 2.5, 80, 5, 6, 'L'],
  ] as const)('reduced: lot %i at AQL %f gives n %i, Ac %i, Re %i', (lot, aql, n, ac, re, letter) => {
    const p = samplingPlan(lot, 'II', aql, 'Reduced');
    expect([p.sampleSize, p.accept, p.reject]).toEqual([n, ac, re]);
    expect(p.codeLetter).toBe(letter);
  });

  it('uses the tightened table (Table II-B)', () => {
    const p = samplingPlan(1000, 'II', 2.5, 'Tightened');
    expect([p.sampleSize, p.accept, p.reject]).toEqual([80, 3, 4]);
  });

  it('finds the acceptance number one AQL step tighter for the switching score', () => {
    // J (n 80) at AQL 2.5 accepts 5; one step tighter (1.5) accepts 3.
    expect(acceptOneStepTighter('J', 2.5)).toBe(3);
  });
});
