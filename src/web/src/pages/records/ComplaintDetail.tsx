import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { CapaHistoryEntry, Complaint, ComplaintLinkKind } from '../../api/types';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Icon, Pill, SkeletonRows, useToast } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { isConflict } from '../../lib/errors';
import { NotFound } from '../NotFound';
import { RESULT_TONE, STATUS_TONE } from '../inspect/labels';
import { ComplaintPills } from './ComplaintList';
import { CloseComplaintDialog, ComplaintNcrDialog, EditComplaintDialog, LinkDialog, RespondDialog } from './ComplaintDialogs';
import { recordHistoryLabel } from './labels';
import { RecordPhotos } from './RecordPhotos';

type Dialog = 'edit' | 'respond' | 'close' | 'reopen' | 'link' | 'ncr';

/** One customer complaint: what the customer reported, the investigation links, the answer and its history. */
export function ComplaintDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const text = useText();
  const toast = useToast();
  const client = useQueryClient();
  const { defectCategories } = useLookups();
  const key = qk.complaints(id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getComplaint(id) });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const put = (next: Complaint) => {
    client.setQueryData(key, next);
    setDialog(null);
    void client.invalidateQueries({ queryKey: qk.complaints(), predicate: (q) => q.queryKey[1] !== id });
    void client.invalidateQueries({ queryKey: qk.notifications });
  };
  const onConflict = () => {
    toast.show(t('complaint.stale'));
    void query.refetch();
    setDialog(null);
  };
  const onError = (e: unknown) => (isConflict(e) ? onConflict() : toast.error(e));
  const start = useMutation({ mutationFn: (c: Complaint) => api.startComplaint(c.id, c.version), onSuccess: put, onError });
  const capa = useMutation({ mutationFn: (c: Complaint) => api.raiseComplaintCapa(c.id), onSuccess: (c) => (put(c), void client.invalidateQueries({ queryKey: qk.capas() })), onError });
  const unlink = useMutation({ mutationFn: (v: { kind: ComplaintLinkKind; targetId?: string }) => api.unlinkComplaint(id, v.kind, v.targetId), onSuccess: put, onError });

  if (query.isLoading) {
    return (
      <div className="page capa-page">
        <SkeletonRows rows={8} label={t('common.loading')} />
      </div>
    );
  }
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (query.isError || !query.data) {
    return (
      <div className="page capa-page">
        <ErrorState onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const c = query.data;
  const can = c.can;
  const defectType = defectCategories.flatMap((x) => x.types).find((x) => x.id === c.defectTypeId);
  const dialogProps = { complaint: c, onDone: put, onConflict, onClose: () => setDialog(null) };
  const unlinkButton = (kind: ComplaintLinkKind, targetId?: string) =>
    can.canLink ? (
      <button type="button" className="link-button" onClick={() => unlink.mutate({ kind, targetId })} disabled={unlink.isPending}>
        {t('complaint.unlink')}
      </button>
    ) : null;

  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <Link to="/complaints" className="link-btn capa-back">
          <Icon name="chevronLeft" size={14} stroke={2.4} /> {t('nav.complaints')}
        </Link>
        <div className="run-head">
          <h1 className="h1">{c.number}</h1>
          <ComplaintPills c={c} />
        </div>
        <p className="capa-title">{c.customerName}</p>
        <p className="caption">
          {c.siteCode} · {t('capa.raisedBy', { name: c.createdByName, time: formatDateTime(c.createdAt) })}
        </p>
      </header>

      {c.status === 'Closed' ? (
        <Card pad tone="tint" className="run-banner capa-banner--green">
          <CardTitle>{t('complaint.closedBanner')}</CardTitle>
          {c.closureComment ? <p className="capa-text">{c.closureComment}</p> : null}
          <p className="caption">{[c.closedByName, formatDateTime(c.closedAt)].filter(Boolean).join(' · ')}</p>
        </Card>
      ) : c.overdue ? (
        <Card pad tone="tint" className="run-banner run-banner--red">
          <CardTitle>{t('complaint.overdueBanner')}</CardTitle>
          <p>{t('complaint.overdueText', { date: formatDate(c.responseDue) })}</p>
        </Card>
      ) : null}

      <div className="capa-layout">
        <div className="capa-main">
          <Card pad>
            <CardTitle
              action={
                can.canEdit ? (
                  <Button size="sm" variant="secondary" icon="edit" onClick={() => setDialog('edit')}>
                    {t('capa.edit')}
                  </Button>
                ) : null
              }
            >
              {t('complaint.whatReported')}
            </CardTitle>
            <p className="capa-text">{c.description}</p>
            <dl className="capa-facts">
              <div>
                <dt>{t('complaint.received')}</dt>
                <dd>{formatDate(c.receivedOn)}</dd>
              </div>
              {c.customerReference ? (
                <div>
                  <dt>{t('complaint.reference')}</dt>
                  <dd>{c.customerReference}</dd>
                </div>
              ) : null}
              <div>
                <dt>{t('inspect.item')}</dt>
                <dd>{[c.itemNo, c.itemName].filter(Boolean).join(' ') || '–'}</dd>
              </div>
              {c.orderNo ? (
                <div>
                  <dt>{t('inspect.order')}</dt>
                  <dd>{c.orderNo}</dd>
                </div>
              ) : null}
              {c.lotNo ? (
                <div>
                  <dt>{t('complaint.lot')}</dt>
                  <dd>{c.lotNo}</dd>
                </div>
              ) : null}
              {c.quantity !== null ? (
                <div>
                  <dt>{t('complaint.quantity')}</dt>
                  <dd>
                    {formatNumber(c.quantity, 2)} {c.unit}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt>{t('defect.type')}</dt>
                <dd>{defectType ? text(defectType.name) : '–'}</dd>
              </div>
              <div>
                <dt>{t('defect.supplier')}</dt>
                <dd>{c.supplierName ?? '–'}</dd>
              </div>
              <div>
                <dt>{t('capa.owner')}</dt>
                <dd>{c.ownerName}</dd>
              </div>
              <div>
                <dt>{t('complaint.responseDue')}</dt>
                <dd>{formatDate(c.responseDue)}</dd>
              </div>
            </dl>
          </Card>

          <Card pad>
            <CardTitle>{t('complaint.photos')}</CardTitle>
            <RecordPhotos
              photos={c.photos}
              url={(p) => api.complaintPhotoUrl(c.id, p)}
              editable={can.canLink}
              onAdd={(file) => api.addComplaintPhoto(c.id, file)}
              onDelete={(p) => api.deleteComplaintPhoto(c.id, p)}
              onDone={put}
              testId="complaint-photo-input"
            />
          </Card>

          <Card pad>
            <CardTitle>{t('complaint.response')}</CardTitle>
            {c.response ? (
              <>
                <p className="flow-decision">
                  <Pill tone={c.justified === true ? 'red' : c.justified === false ? 'green' : 'gray'}>
                    {c.justified === true ? t('complaint.justifiedYes') : c.justified === false ? t('complaint.justifiedNo') : t('complaint.justifiedOpen')}
                  </Pill>{' '}
                  {formatDateTime(c.respondedAt)}
                </p>
                <p className="capa-text">{c.response}</p>
              </>
            ) : (
              <p className="muted">{t('complaint.noResponse')}</p>
            )}
          </Card>
        </div>

        <div className="capa-side">
          <Card pad>
            <CardTitle
              action={
                can.canLink ? (
                  <Button size="sm" variant="secondary" icon="plus" onClick={() => setDialog('link')}>
                    {t('complaint.link')}
                  </Button>
                ) : null
              }
            >
              {t('ncr.links')}
            </CardTitle>
            <ul className="flow-links">
              <li>
                <span className="caption">{t('nav.inspections')}</span>
                {c.inspections.length === 0 ? <span className="muted">{t('common.none')}</span> : null}
                {c.inspections.map((i) => (
                  <span key={i.id} className="complaint-link">
                    <Link to={`/inspections/${i.id}`}>{i.number}</Link>{' '}
                    <Pill small tone={STATUS_TONE[i.status]}>
                      {t(`status.${i.status}` as MessageKey)}
                    </Pill>{' '}
                    {i.result !== 'None' ? (
                      <Pill small tone={RESULT_TONE[i.result]}>
                        {t(`result.${i.result}` as MessageKey)}
                      </Pill>
                    ) : null}{' '}
                    {unlinkButton('Inspection', i.id)}
                  </span>
                ))}
              </li>
              <li>
                <span className="caption">{t('nav.ncr')}</span>
                {c.ncr ? (
                  <span>
                    <Link to={`/ncr/${c.ncr.id}`}>{c.ncr.number}</Link> {unlinkButton('Ncr')}
                  </span>
                ) : (
                  <span className="muted">{t('common.none')}</span>
                )}
                {can.canLink && !c.ncr ? (
                  <Button size="sm" variant="secondary" icon="flag" onClick={() => setDialog('ncr')}>
                    {t('ncr.raise')}
                  </Button>
                ) : null}
              </li>
              <li>
                <span className="caption">{t('nav.capa')}</span>
                {c.capa ? (
                  <span>
                    <Link to={`/capa/${c.capa.id}`}>{c.capa.number}</Link> {unlinkButton('Capa')}
                  </span>
                ) : (
                  <span className="muted">{t('common.none')}</span>
                )}
                {can.canRaiseCapa ? (
                  <Button size="sm" variant="secondary" icon="wrench" loading={capa.isPending} onClick={() => capa.mutate(c)}>
                    {t('ncr.raiseCapa')}
                  </Button>
                ) : null}
              </li>
            </ul>
          </Card>
          <RecordHistory rows={c.history} />
        </div>
      </div>

      {can.canStart || can.canRespond || can.canClose || can.canReopen ? (
        <div className="sticky-actions capa-actions-bar">
          {can.canStart ? (
            <Button block variant={can.canRespond ? 'secondary' : 'primary'} icon="chevronRight" loading={start.isPending} onClick={() => start.mutate(c)}>
              {t('complaint.start')}
            </Button>
          ) : null}
          {can.canRespond ? (
            <Button block icon="send" onClick={() => setDialog('respond')}>
              {t('complaint.respond')}
            </Button>
          ) : null}
          {can.canClose ? (
            <Button block icon="check" onClick={() => setDialog('close')}>
              {t('complaint.close')}
            </Button>
          ) : null}
          {can.canReopen ? (
            <Button block variant="secondary" onClick={() => setDialog('reopen')}>
              {t('complaint.reopen')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {dialog === 'edit' ? <EditComplaintDialog {...dialogProps} /> : null}
      {dialog === 'respond' ? <RespondDialog {...dialogProps} /> : null}
      {dialog === 'close' || dialog === 'reopen' ? <CloseComplaintDialog {...dialogProps} mode={dialog} /> : null}
      {dialog === 'link' ? <LinkDialog {...dialogProps} /> : null}
      {dialog === 'ncr' ? <ComplaintNcrDialog {...dialogProps} /> : null}
    </div>
  );
}

const HISTORY_SHOWN = 6;

/** The audit trail of a complaint or self-inspection, newest first. */
export function RecordHistory({ rows }: { rows: CapaHistoryEntry[] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const sorted = [...rows].sort((a, b) => b.at.localeCompare(a.at));
  const shown = all ? sorted : sorted.slice(0, HISTORY_SHOWN);
  return (
    <Card pad>
      <CardTitle>{t('capa.history')}</CardTitle>
      {rows.length === 0 ? (
        <p className="muted">{t('capa.historyNone')}</p>
      ) : (
        <ol className="capa-history">
          {shown.map((h, n) => (
            <li key={`${h.at}-${n}`}>
              <span className="capa-history__head">
                <strong>{recordHistoryLabel(h.action, t)}</strong>
                <span className="caption">
                  {formatDateTime(h.at)} · {h.userName}
                </span>
              </span>
              <span className="capa-history__text">{h.text}</span>
            </li>
          ))}
        </ol>
      )}
      {rows.length > HISTORY_SHOWN ? (
        <button type="button" className="link-button" onClick={() => setAll((v) => !v)}>
          {all ? t('capa.historyLess') : t('home.showAll', { n: rows.length })}
        </button>
      ) : null}
    </Card>
  );
}
