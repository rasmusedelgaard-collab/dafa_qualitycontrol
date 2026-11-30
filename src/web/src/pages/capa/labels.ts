import type { Capa, CapaAction, CapaStatus, Id, Me } from '../../api/types';
import type { Tone } from '../../lib/format';
import { useLookups } from '../../app/context';
import type { MessageKey, Translate } from '../../i18n';

export const CAPA_STATUS_TONE: Record<CapaStatus, Tone> = {
  Open: 'gray',
  InProgress: 'blue',
  Verification: 'amber',
  Closed: 'green',
};

/** Statuses a CAPA is still being worked on or verified in (the "Not closed" filter). */
export const NOT_CLOSED = 'Open,InProgress,Verification';

/** Today as yyyy-MM-dd in UTC, the day the API counts "overdue" from. */
export const utcToday = (): string => new Date().toISOString().slice(0, 10);

/** yyyy-MM-dd `days` after today (UTC). */
export function utcInDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * People who can own a CAPA or an action at a site: active internal users of the site, and
 * Admin/Management (all sites). `lookups.users` holds only active internal users.
 */
export function useOwnerOptions(siteId: Id | null | undefined, keep?: Id | null): { value: string; label: string }[] {
  const { users } = useLookups();
  return users
    .filter((u) => u.id === keep || (!!siteId && u.siteIds.includes(siteId)) || u.roles.includes('Admin') || u.roles.includes('Management'))
    .map((u) => ({ value: u.id, label: u.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Working statuses: actions can be changed and done. */
export const isWorking = (c: Pick<Capa, 'status'>): boolean => c.status === 'Open' || c.status === 'InProgress';

/** The action's owner may mark it done (or open again) besides those who may change actions (API rule). */
export const canComplete = (c: Capa, a: CapaAction, me: Me): boolean => isWorking(c) && (c.can.canEditActions || a.ownerId === me.id);

/**
 * What still blocks "Send to verification", in the user's language. Same rules as the API
 * (root cause, a corrective or preventive action, every action done); the API stays the judge.
 */
export function capaMissing(c: Capa, t: Translate): string[] {
  const out: string[] = [];
  if (!c.rootCause?.trim()) out.push(t('capa.needRootCause'));
  if (!c.actions.some((a) => a.kind !== 'Containment')) out.push(t('capa.needCorrective'));
  const open = c.actions.filter((a) => !a.done).length;
  if (open === 1) out.push(t('capa.needActionDone'));
  else if (open > 1) out.push(t('capa.needActionsDone', { n: open }));
  // Release 4 (P07): with an 8D report, D1–D7 are done before verification (D8 before closing).
  if (c.eightD) {
    const steps = (c.disciplines ?? []).filter((d) => d.step <= 7 && d.status !== 'Done').map((d) => `D${d.step}`);
    if (steps.length) out.push(t('eightD.needSteps', { steps: steps.join(', ') }));
  }
  return out;
}

const HISTORY_KEYS: Record<string, MessageKey> = {
  Created: 'capa.h.created',
  Changed: 'capa.h.changed',
  Assigned: 'capa.h.assigned',
  'Escalated to supplier': 'capa.h.escalated',
  'Escalation withdrawn': 'capa.h.unescalated',
  Started: 'capa.h.started',
  'Sent to verification': 'capa.h.submitted',
  Closed: 'capa.h.closed',
  Returned: 'capa.h.returned',
  'Action added': 'capa.h.actionAdded',
  'Action changed': 'capa.h.actionChanged',
  'Action done': 'capa.h.actionDone',
  'Action reopened': 'capa.h.actionReopened',
  'Action removed': 'capa.h.actionRemoved',
  'Overdue escalated': 'capa.h.overdue',
  'Supplier reference': 'capa.h.supplierReference',
  'Supplier response': 'capa.h.supplierResponse',
  '8D started': 'eightD.h.started',
  '8D removed': 'eightD.h.removed',
  '8D changed': 'eightD.h.changed',
  '8D discipline done': 'eightD.h.done',
};

/** The audit action of a history entry in the user's language (the details stay as the API wrote them). */
export function historyLabel(action: string, t: Translate): string {
  const key = HISTORY_KEYS[action];
  return key ? t(key) : action;
}
