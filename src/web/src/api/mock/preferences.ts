// Demo-mode copy of Core/Notifications/NotificationPreferences.cs: the notification types a user can
// choose for, who they concern, and the channels the notifiers use.
import type { NotificationAdminSettings, NotificationPreference, NotificationType } from '../types';
import type { MockUser } from './db';

type Concerns = (u: MockUser, s: NotificationAdminSettings) => boolean;

const internal: Concerns = (u) => !u.isExternal;
const inspects: Concerns = (u) => !u.isExternal && (u.roles.includes('Inspector') || u.roles.includes('ProductionUser') || u.roles.includes('QcManager'));
const manages: Concerns = (u) => !u.isExternal && (u.roles.includes('QcManager') || u.roles.includes('Admin'));
const approves: Concerns = (u, s) => manages(u, s) || (!u.isExternal && u.roles.includes('Management'));
const getsFailed: Concerns = (u, s) => manages(u, s) || s.failedExtraUserIds.includes(u.id);
const supplier: Concerns = (u) => u.isExternal;

/** All types, in the order My settings shows them, with the notification kinds each one covers. */
export const NOTIFICATION_TYPES: { type: NotificationType; kinds: string[]; concerns: Concerns }[] = [
  { type: 'approvalWaiting', kinds: ['InspectionSubmitted'], concerns: manages },
  { type: 'inspectionFailed', kinds: ['InspectionFailed'], concerns: getsFailed },
  { type: 'inspectionReturned', kinds: ['InspectionReturned'], concerns: inspects },
  { type: 'inspectionApproved', kinds: ['InspectionApproved'], concerns: inspects },
  { type: 'checklistAlert', kinds: ['ChecklistAlert'], concerns: internal },
  { type: 'secondApproval', kinds: ['InspectionSecondApproval'], concerns: approves },
  { type: 'concessionWaiting', kinds: ['ConcessionWaiting'], concerns: approves },
  { type: 'concessionDecided', kinds: ['ConcessionDecided'], concerns: internal },
  { type: 'ncrReview', kinds: ['NcrReview'], concerns: internal },
  { type: 'ncrDecided', kinds: ['NcrDecided'], concerns: internal },
  { type: 'documentApproval', kinds: ['DocumentApproval'], concerns: manages },
  { type: 'documentDecided', kinds: ['DocumentDecided'], concerns: manages },
  { type: 'documentRead', kinds: ['DocumentRead'], concerns: inspects },
  { type: 'documentReview', kinds: ['DocumentReview'], concerns: manages },
  { type: 'complaintNew', kinds: ['ComplaintNew'], concerns: manages },
  { type: 'complaintAssigned', kinds: ['ComplaintAssigned'], concerns: internal },
  { type: 'selfInspectionSubmitted', kinds: ['SelfInspectionSubmitted'], concerns: manages },
  { type: 'capaAssigned', kinds: ['CapaAssigned'], concerns: internal },
  { type: 'capaActionAssigned', kinds: ['CapaActionAssigned', 'CapaDisciplineAssigned'], concerns: internal },
  { type: 'capaDue', kinds: ['CapaDueSoon', 'CapaActionDueSoon'], concerns: internal },
  { type: 'capaOverdue', kinds: ['CapaOverdue', 'CapaActionOverdue'], concerns: internal },
  { type: 'capaVerification', kinds: ['CapaVerification'], concerns: manages },
  { type: 'capaReturned', kinds: ['CapaReturned'], concerns: internal },
  { type: 'capaClosed', kinds: ['CapaClosed'], concerns: internal },
  { type: 'capaSupplierUpdate', kinds: ['CapaSupplierUpdate'], concerns: internal },
  { type: 'inspectionShared', kinds: ['InspectionShared'], concerns: supplier },
  { type: 'capaEscalated', kinds: ['CapaEscalated'], concerns: supplier },
  { type: 'selfInspectionAssigned', kinds: ['SelfInspectionAssigned'], concerns: supplier },
  { type: 'selfInspectionReviewed', kinds: ['SelfInspectionReviewed'], concerns: supplier },
];

/** The channels a user wants for a notification kind (both when the user never chose). */
export function channels(user: MockUser, kind: string): { inApp: boolean; email: boolean } {
  const type = NOTIFICATION_TYPES.find((t) => t.kinds.includes(kind))?.type;
  const chosen = type ? user.notificationPrefs?.[type] : undefined;
  return chosen ? { ...chosen } : { inApp: true, email: true };
}

/** The types that concern the user, with the current choice. */
export function preferencesOf(user: MockUser, settings: NotificationAdminSettings): NotificationPreference[] {
  return NOTIFICATION_TYPES.filter((t) => t.concerns(user, settings)).map((t) => ({ type: t.type, inApp: user.notificationPrefs?.[t.type]?.inApp ?? true, email: user.notificationPrefs?.[t.type]?.email ?? true }));
}

/** Whether the type is one the user may choose for. */
export function concerns(user: MockUser, settings: NotificationAdminSettings, type: string): boolean {
  return NOTIFICATION_TYPES.some((t) => t.type === type && t.concerns(user, settings));
}
