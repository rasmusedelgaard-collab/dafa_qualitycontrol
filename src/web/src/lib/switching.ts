// ISO 2859-1:1999 switching rules (clause 9), the same as Dafa.Quality.Core.Flow.AqlSwitching:
// the mock API uses them; the server keeps the real state per supplier, product type and inspection type.
import type { AqlSeverity, SamplingResult, SeverityCount } from '../api/types';
import { acceptOneStepTighter } from './aql';

export const REDUCED_SCORE = 30;
export const WINDOW = 5;

export interface SwitchCounters {
  severity: AqlSeverity;
  discontinued: boolean;
  switchingScore: number;
  recentLots: string;
  tightenedAccepted: number;
  tightenedRejected: number;
  lotCount: number;
  lastLotAt: string | null;
}

export interface SwitchOutcome {
  before: AqlSeverity;
  after: AqlSeverity;
  becameDiscontinued: boolean;
  reason: string | null;
}

/** Change of the switching score for an accepted lot (null resets it), from the major/minor plans. */
export function scoreIncrement(plan: SamplingResult, counts: SeverityCount[], accepted: boolean): number | null {
  if (!accepted) return null;
  const plans = plan.plans.filter((p) => p.severity !== 'Critical');
  if (plans.length === 0) return 2;
  const increments: number[] = [];
  for (const p of plans) {
    const found = counts.find((c) => c.severity === p.severity)?.found ?? 0;
    if (p.accept >= 2) {
      const tighter = acceptOneStepTighter(p.codeLetter, p.aql);
      if (tighter === null || found > tighter) return null;
      increments.push(3);
    } else if (found <= p.accept) increments.push(2);
    else return null;
  }
  return Math.min(...increments);
}

/** Moves to a severity and starts its counters again. */
export function switchTo(s: SwitchCounters, severity: AqlSeverity) {
  s.severity = severity;
  s.recentLots = '';
  s.switchingScore = 0;
  s.tightenedAccepted = 0;
  s.tightenedRejected = 0;
  s.discontinued = false;
}

/** Applies one completed lot and switches when a rule says so. */
export function applyLot(s: SwitchCounters, accepted: boolean, increment: number | null, at: string, reducedAllowed: boolean, maxGapDays: number): SwitchOutcome {
  const before = s.severity;
  const gap = !!s.lastLotAt && (Date.parse(at) - Date.parse(s.lastLotAt)) / 86_400_000 > maxGapDays;
  let becameDiscontinued = false;
  let reason: string | null = null;
  s.lotCount += 1;
  if (s.severity === 'Normal') {
    const recent = s.recentLots + (accepted ? 'A' : 'R');
    s.recentLots = recent.length > WINDOW ? recent.slice(-WINDOW) : recent;
    s.switchingScore = accepted && increment !== null ? s.switchingScore + increment : 0;
    if ([...s.recentLots].filter((c) => c === 'R').length >= 2) {
      reason = `2 of the last ${s.recentLots.length} lots were not accepted.`;
      switchTo(s, 'Tightened');
    } else if (s.switchingScore >= REDUCED_SCORE && reducedAllowed && !gap) {
      reason = `Switching score ${s.switchingScore} (30 or more), production steady and reduced inspection approved.`;
      switchTo(s, 'Reduced');
    }
  } else if (s.severity === 'Tightened') {
    if (accepted) s.tightenedAccepted += 1;
    else {
      s.tightenedAccepted = 0;
      s.tightenedRejected += 1;
    }
    if (s.tightenedAccepted >= WINDOW) {
      reason = '5 consecutive lots were accepted on tightened inspection.';
      switchTo(s, 'Normal');
    } else if (s.tightenedRejected >= WINDOW && !s.discontinued) {
      s.discontinued = true;
      becameDiscontinued = true;
      reason = '5 lots were not accepted on tightened inspection: discontinue inspection until the supplier has improved.';
    }
  } else if (!accepted) {
    reason = 'A lot was not accepted on reduced inspection.';
    switchTo(s, 'Normal');
  } else if (gap) {
    reason = `Production irregular: more than ${maxGapDays} days since the previous lot.`;
    switchTo(s, 'Normal');
  } else if (!reducedAllowed) {
    reason = 'Reduced inspection is no longer approved for this inspection type.';
    switchTo(s, 'Normal');
  }
  s.lastLotAt = at;
  return { before, after: s.severity, becameDiscontinued, reason };
}
