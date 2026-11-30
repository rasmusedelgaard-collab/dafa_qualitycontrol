/* eslint-disable react-refresh/only-export-components */
// Release 4, batch G (D1): shared bits of the document pages (status pills, file badges, read bars).
import type { DocumentFileType, DocumentKind, DocumentStatus, RevisionStatus } from '../../api/types';
import { Pill } from '../../components';
import { useT, type MessageKey, type Translate } from '../../i18n';
import { formatDate } from '../../lib/dates';
import type { Tone } from '../../lib/format';

export const DOC_KINDS: DocumentKind[] = ['WorkInstruction', 'PhotoGuide', 'Drawing', 'Other'];
export const DOC_STATUS_FILTERS = ['NotRetired', 'Approved', 'InReview', 'Draft', 'ReviewDue', 'Retired', 'All'] as const;

export const DOC_STATUS_TONE: Record<DocumentStatus, Tone> = { Approved: 'green', ReviewDue: 'amber', InReview: 'blue', Draft: 'gray', Retired: 'gray' };
export const REVISION_TONE: Record<RevisionStatus, Tone> = { Draft: 'gray', InReview: 'blue', Approved: 'green', Superseded: 'gray' };

export const kindLabel = (t: Translate, kind: DocumentKind) => t(`doc.kind.${kind}` as MessageKey);
export const revisionStatusLabel = (t: Translate, s: RevisionStatus) => t(`doc.rev.${s}` as MessageKey);

/** The library status as a pill ("Review due 12 Dec" when the periodic review is near). */
export function DocStatusPill({ status, nextReviewDate, small }: { status: DocumentStatus; nextReviewDate?: string | null; small?: boolean }) {
  const t = useT();
  return (
    <Pill small={small} tone={DOC_STATUS_TONE[status]}>
      {status === 'ReviewDue' && nextReviewDate ? t('doc.status.reviewDueOn', { date: formatDate(nextReviewDate) }) : t(`doc.status.${status}` as MessageKey)}
    </Pill>
  );
}

/** A small file-type badge (PDF, DOCX, JPG …). */
export function FileBadge({ type }: { type: DocumentFileType | null }) {
  const kind = type === 'pdf' ? 'pdf' : type === 'docx' || type === 'xlsx' ? 'office' : type ? 'image' : 'none';
  return (
    <span className={`doc-file doc-file--${kind}`} aria-hidden="true">
      {type ? type.toUpperCase() : '–'}
    </span>
  );
}

/** "14 of 17" with a bar (amber while fewer than all have read a new revision). */
export function ReadBar({ read, total, label }: { read: number; total: number; label: string }) {
  const pct = total ? Math.round((read / total) * 100) : 0;
  return (
    <span className="doc-read">
      <span className={`doc-read__bar${read < total ? ' doc-read__bar--open' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={read} aria-label={label}>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="caption">{label}</span>
    </span>
  );
}

const SIZE_UNITS = ['B', 'KB', 'MB'];
export function fileSize(bytes: number): string {
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < SIZE_UNITS.length - 1) {
    n /= 1024;
    u++;
  }
  return `${u === 0 ? n : n.toFixed(1)} ${SIZE_UNITS[u]}`;
}

export const LANGUAGE_LABEL: Record<string, string> = { en: 'English', da: 'Dansk', pl: 'Polski', it: 'Italiano', zh: '中文' };
