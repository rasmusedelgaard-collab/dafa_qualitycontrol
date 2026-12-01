// My settings › Notifications: the notification types in sections, and "all / none" per channel.
import type { NotificationPreference, NotificationType } from '../api/types';
import type { MessageKey } from '../i18n';

export type NotifyGroup = 'inspections' | 'approvals' | 'ncr' | 'capa' | 'documents' | 'complaints' | 'selfInspections' | 'other';
export type NotifyChannel = 'inApp' | 'email';

/** The sections in the order they are shown, each titled with the name of its page in the menu. */
export const NOTIFY_GROUPS: { group: NotifyGroup; title: MessageKey }[] = [
  { group: 'inspections', title: 'nav.inspections' },
  { group: 'approvals', title: 'nav.approvals' },
  { group: 'ncr', title: 'nav.ncr' },
  { group: 'capa', title: 'nav.capa' },
  { group: 'documents', title: 'nav.documents' },
  { group: 'complaints', title: 'nav.complaints' },
  { group: 'selfInspections', title: 'nav.selfInspections' },
  { group: 'other', title: 'profile.notifyOther' },
];

/** The section of every type (a new type is a compile error here until it is given one). */
const GROUP_OF: Record<NotificationType, NotifyGroup> = {
  inspectionFailed: 'inspections',
  inspectionReturned: 'inspections',
  inspectionApproved: 'inspections',
  inspectionShared: 'inspections',
  checklistAlert: 'inspections',
  approvalWaiting: 'approvals',
  secondApproval: 'approvals',
  concessionWaiting: 'approvals',
  concessionDecided: 'approvals',
  ncrReview: 'ncr',
  ncrDecided: 'ncr',
  capaAssigned: 'capa',
  capaActionAssigned: 'capa',
  capaDue: 'capa',
  capaOverdue: 'capa',
  capaVerification: 'capa',
  capaReturned: 'capa',
  capaClosed: 'capa',
  capaSupplierUpdate: 'capa',
  capaEscalated: 'capa',
  documentApproval: 'documents',
  documentDecided: 'documents',
  documentRead: 'documents',
  documentReview: 'documents',
  complaintNew: 'complaints',
  complaintAssigned: 'complaints',
  selfInspectionSubmitted: 'selfInspections',
  selfInspectionAssigned: 'selfInspections',
  selfInspectionReviewed: 'selfInspections',
};

/** The user's types in sections (empty sections left out), keeping the server's order within each. */
export function groupPreferences(prefs: NotificationPreference[]): { group: NotifyGroup; title: MessageKey; prefs: NotificationPreference[] }[] {
  return NOTIFY_GROUPS.map((g) => ({ ...g, prefs: prefs.filter((p) => (GROUP_OF[p.type] ?? 'other') === g.group) })).filter((g) => g.prefs.length > 0);
}

/** Whether every type, no type or some types are on for the channel. */
export function channelState(prefs: NotificationPreference[], channel: NotifyChannel): 'all' | 'none' | 'some' {
  const on = prefs.filter((p) => p[channel]).length;
  return on === 0 ? 'none' : on === prefs.length ? 'all' : 'some';
}

/** The preferences that change when the channel is switched on (or off) for every type: only those are saved. */
export function setChannel(prefs: NotificationPreference[], channel: NotifyChannel, on: boolean): NotificationPreference[] {
  return prefs.filter((p) => p[channel] !== on).map((p) => ({ ...p, [channel]: on }));
}
