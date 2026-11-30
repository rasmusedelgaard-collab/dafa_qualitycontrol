import type { AqlSeverity, BoardRole, ConcessionStatus, NcrDisposition, NcrStatus } from '../../api/types';
import type { Tone } from '../../lib/format';
import type { MessageKey, Translate } from '../../i18n';

export const NCR_STATUSES: NcrStatus[] = ['Open', 'InReview', 'Decided', 'Closed'];
export const NCR_DISPOSITIONS: NcrDisposition[] = ['UseAsIs', 'Rework', 'Scrap', 'ReturnToSupplier', 'Sort'];
export const CONCESSION_STATUSES: ConcessionStatus[] = ['Requested', 'SecondApproval', 'Approved', 'Rejected', 'Withdrawn'];
export const BOARD_ROLES: BoardRole[] = ['Quality', 'Production', 'Purchasing'];

export const NCR_STATUS_TONE: Record<NcrStatus, Tone> = { Open: 'red', InReview: 'amber', Decided: 'blue', Closed: 'green' };
export const CONCESSION_STATUS_TONE: Record<ConcessionStatus, Tone> = { Requested: 'amber', SecondApproval: 'amber', Approved: 'green', Rejected: 'red', Withdrawn: 'gray' };
export const SEVERITY_LEVEL_TONE: Record<AqlSeverity, Tone> = { Normal: 'gray', Tightened: 'red', Reduced: 'green' };

/** NCRs not closed yet (the register's default filter). */
export const NCR_NOT_CLOSED = 'Open,InReview,Decided';
/** Concessions still waiting for a decision. */
export const CONCESSION_WAITING = 'Requested,SecondApproval';

const HISTORY: Record<string, MessageKey> = {
  Created: 'flow.h.created',
  Updated: 'flow.h.updated',
  'Review started': 'flow.h.reviewStarted',
  Recommended: 'flow.h.recommended',
  Decided: 'flow.h.decided',
  Closed: 'flow.h.closed',
  'Shared with supplier': 'flow.h.shared',
  'Sharing withdrawn': 'flow.h.unshared',
  'CAPA raised': 'flow.h.capa',
  'Concession requested': 'flow.h.concession',
  'Re-inspection started': 'flow.h.reinspection',
  Requested: 'flow.h.requested',
  'First approval': 'flow.h.firstApproval',
  Approved: 'flow.h.approved',
  Rejected: 'flow.h.rejected',
  Withdrawn: 'flow.h.withdrawn',
};

/** The audit action of a history entry in the user's language (the details stay as the API wrote them). */
export function flowHistoryLabel(action: string, t: Translate): string {
  const key = HISTORY[action];
  return key ? t(key) : action;
}

/** Today as yyyy-MM-dd (UTC). */
export const utcToday = (): string => new Date().toISOString().slice(0, 10);
