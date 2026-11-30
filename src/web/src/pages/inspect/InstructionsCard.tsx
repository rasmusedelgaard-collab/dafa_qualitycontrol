import { useMutation } from '@tanstack/react-query';
import type { Inspection, InspectionInstruction } from '../../api/types';
import { useApi, useMe } from '../../app/context';
import { Button, Card, CardTitle, Icon, useToast } from '../../components';
import { useI18n, useT } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { FileBadge, LANGUAGE_LABEL } from '../documents/labels';

const isOpen = (i: Inspection) => i.status === 'InProgress' || i.status === 'Returned' || i.status === 'Draft';

/**
 * Release 4 (D1): the approved instructions that apply to the inspection. A work instruction that
 * is new, or changed since the inspector last confirmed it, shows its change note and "I have read
 * this"; the inspection cannot be submitted before that (it can be started). Completed inspections
 * show the revisions that applied.
 */
export function InstructionsCard({ inspection: i, onRead }: { inspection: Inspection; onRead: () => void }) {
  const t = useT();
  const me = useMe();
  const { language } = useI18n();
  const list = i.instructions ?? [];
  if (list.length === 0) return null;
  const mine = me.id === i.inspectorId && isOpen(i);
  const toRead = list.filter((x) => x.requiresRead && !x.readAt);
  return (
    <Card pad className="run-instructions">
      <CardTitle action={<span className="caption">{t('doc.run.count', { n: list.length })}</span>}>{t('doc.run.title')}</CardTitle>
      {toRead.length && isOpen(i) ? (
        <p className="doc-callout doc-callout--amber" role="status">
          <Icon name="alert" size={16} /> {mine ? (toRead.some((x) => x.updated) ? t('doc.run.updatedBanner') : t('doc.run.readBanner')) : t('doc.run.notConfirmed', { name: i.inspectorName })}
        </p>
      ) : null}
      <ul className="doc-instructions">
        {list.map((x) => (
          <Instruction key={x.documentId} inspection={i} item={x} mine={mine} language={language} onRead={onRead} />
        ))}
      </ul>
      <p className="caption">{isOpen(i) ? t('doc.run.footer', { language: LANGUAGE_LABEL[language] ?? language }) : t('doc.run.footerDone')}</p>
    </Card>
  );
}

function Instruction({ inspection: i, item: x, mine, language, onRead }: { inspection: Inspection; item: InspectionInstruction; mine: boolean; language: string; onRead: () => void }) {
  const t = useT();
  const api = useApi();
  const toast = useToast();
  const read = useMutation({ mutationFn: () => api.readDocument(x.documentId, { revisionId: x.revisionId, inspectionId: i.id }), onSuccess: onRead, onError: (e) => toast.error(e) });
  const open = !x.readAt && x.requiresRead && isOpen(i);
  const images = x.fileType === 'png' || x.fileType === 'jpg' || x.fileType === 'heic';
  const ext = x.fileType ?? 'pdf';
  return (
    <li className={`doc-instruction${open ? ' doc-instruction--open' : ''}`}>
      <div className="doc-instruction__head">
        <FileBadge type={x.fileType} />
        <span className="doc-cell__text">
          <strong>{x.title}</strong>
          <span className="caption">
            {x.number} · {t('doc.rev')} {x.revision} · {t('doc.run.effective', { date: formatDate(x.effectiveAt) })}
            {x.pageCount ? ` · ${t(images ? 'doc.images' : 'doc.pages', { n: x.pageCount })}` : ''}
            {x.superseded ? ` · ${t('doc.run.superseded')}` : ''}
          </span>
        </span>
      </div>
      {open && x.changeNote && (x.updated || x.revision !== 'A') ? (
        <div className="doc-note doc-note--amber">
          <strong>{t('doc.run.whatChanged', { rev: x.revision })}</strong> {x.changeNote}
        </div>
      ) : null}
      <div className="doc-instruction__actions">
        <a className="btn btn--tint btn--md" href={api.documentFileUrl(x.documentId, x.revisionId, language)} target="_blank" rel="noreferrer">
          {t('doc.open')}
        </a>
        <a className="btn btn--secondary btn--md" href={api.documentFileUrl(x.documentId, x.revisionId, language, true)} download={`${x.number}_Rev${x.revision}.${ext}`}>
          {t('doc.download')}
        </a>
      </div>
      {open && mine ? (
        <Button block icon="check" loading={read.isPending} onClick={() => read.mutate()}>
          {t('doc.run.iHaveRead')}
        </Button>
      ) : x.readAt ? (
        <p className="doc-instruction__read">
          <span className="status-dot status-dot--green">{t('doc.run.readOn', { date: formatDate(x.readAt) })}</span>
        </p>
      ) : !x.requiresRead ? (
        <p className="caption">{t('doc.readNotRequired')}</p>
      ) : (
        <p className="doc-instruction__read">
          <span className="status-dot status-dot--amber">{t('doc.notYet')}</span>
        </p>
      )}
    </li>
  );
}

/** "How to check · DOC-… page N" under a checklist item (opens the document at that page). */
export function HowToCheck({ inspection: i, documentId, page }: { inspection: Inspection; documentId: string; page: number }) {
  const t = useT();
  const api = useApi();
  const { language } = useI18n();
  const x = (i.instructions ?? []).find((d) => d.documentId === documentId);
  if (!x) return null;
  return (
    <a className="doc-howto" href={`${api.documentFileUrl(x.documentId, x.revisionId, language)}#page=${page}`} target="_blank" rel="noreferrer">
      <Icon name="doc" size={14} /> {t('doc.run.howTo', { number: x.number, page })}
    </a>
  );
}
