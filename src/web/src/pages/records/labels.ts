// Release 4, batch H: labels shared by the complaint, self-inspection and gallery pages.
import type { ComplaintStatus, ReliefKind, SelfInspectionStatus } from '../../api/types';
import type { Tone } from '../../lib/format';
import type { MessageKey, Translate } from '../../i18n';

export const COMPLAINT_TONE: Record<ComplaintStatus, Tone> = { Open: 'red', Investigating: 'amber', Responded: 'blue', Closed: 'green' };
/** Complaints not closed yet (the register's default filter). */
export const COMPLAINT_NOT_CLOSED = 'Open,Investigating,Responded';

export const SELF_TONE: Record<SelfInspectionStatus, Tone> = { Assigned: 'gray', InProgress: 'blue', Submitted: 'amber', Accepted: 'green', Rejected: 'red', Cancelled: 'gray' };
export const RELIEF_TONE: Record<ReliefKind, Tone> = { None: 'gray', Reduced: 'green', Replace: 'green' };
/** Self-inspections still with the supplier or waiting for review. */
export const SELF_OPEN = 'Assigned,InProgress,Submitted';

const HISTORY: Record<string, MessageKey> = {
  Created: 'flow.h.created',
  Changed: 'flow.h.updated',
  Investigating: 'complaint.h.investigating',
  'Investigation started': 'complaint.h.investigating',
  Responded: 'complaint.h.responded',
  Closed: 'flow.h.closed',
  Reopened: 'complaint.h.reopened',
  'Inspection linked': 'complaint.h.linked',
  'NCR linked': 'complaint.h.linked',
  'CAPA linked': 'complaint.h.linked',
  'Link removed': 'complaint.h.unlinked',
  'NCR raised': 'complaint.h.ncr',
  'CAPA raised': 'flow.h.capa',
  'Photo added': 'complaint.h.photo',
  'Photo removed': 'complaint.h.photoRemoved',
  'File attached': 'complaint.h.fileAttached',
  'File removed': 'complaint.h.fileRemoved',
  Assigned: 'self.h.assigned',
  Submitted: 'self.h.submitted',
  Accepted: 'self.h.accepted',
  Rejected: 'flow.h.rejected',
  Returned: 'self.h.returned',
  Cancelled: 'self.h.cancelled',
  Used: 'self.h.used',
};

/** The audit action of a complaint or self-inspection history entry in the user's language. */
export function recordHistoryLabel(action: string, t: Translate): string {
  const key = HISTORY[action];
  return key ? t(key) : action;
}

/** Today as yyyy-MM-dd (UTC), the day the API counts "overdue" from. */
export const utcToday = (): string => new Date().toISOString().slice(0, 10);
