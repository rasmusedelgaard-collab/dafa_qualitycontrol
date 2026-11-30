import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { CapaHistoryEntry, Ncr } from '../../api/types';
import { qk, useApi, useMe } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Icon, Pill, SkeletonRows, useToast } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { isConflict } from '../../lib/errors';
import { NotFound } from '../NotFound';
import { RESULT_TONE, STATUS_TONE } from '../inspect/labels';
import { CloseNcrDialog, DispositionDialog, EditNcrDialog, NewConcessionDialog } from './FlowDialogs';
import { CONCESSION_STATUS_TONE, flowHistoryLabel } from './labels';
import { NcrPills } from './NcrCards';

type Dialog = 'edit' | 'recommend' | 'decide' | 'close' | 'concession';

/** One NCR: what is on hold, the board's recommendations, the decision and what follows from it. */
export function NcrDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = qk.ncrs(id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getNcr(id) });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const put = (next: Ncr) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: qk.ncrs(), predicate: (q) => q.queryKey[1] !== id });
    void client.invalidateQueries({ queryKey: qk.approvalSummary });
    void client.invalidateQueries({ queryKey: qk.notifications });
  };
  const onConflict = () => {
    toast.show(t('ncr.stale'));
    void query.refetch();
    setDialog(null);
  };
  const onError = (e: unknown) => (isConflict(e) ? onConflict() : toast.error(e));
  const review = useMutation({ mutationFn: (n: Ncr) => api.startNcrReview(n.id, n.version), onSuccess: put, onError });
  const share = useMutation({ mutationFn: (v: { n: Ncr; shared: boolean }) => api.shareNcr(v.n.id, { version: v.n.version, shared: v.shared }), onSuccess: put, onError });
  const capa = useMutation({ mutationFn: (n: Ncr) => api.raiseNcrCapa(n.id), onSuccess: (n) => (put(n), void client.invalidateQueries({ queryKey: qk.capas() })), onError });
  const reinspect = useMutation({
    mutationFn: (n: Ncr) => api.reinspectNcr(n.id),
    onSuccess: (n) => {
      put(n);
      void client.invalidateQueries({ queryKey: qk.inspections() });
      if (n.reinspectionId) navigate(`/inspections/${n.reinspectionId}`);
    },
    onError,
  });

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
  const n = query.data;
  const can = n.can;
  const dialogProps = { ncr: n, onDone: put, onConflict, onClose: () => setDialog(null) };
  const answered = n.reviews.filter((r) => r.respondedAt).length;

  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <Link to="/ncr" className="link-btn capa-back">
          <Icon name="chevronLeft" size={14} stroke={2.4} /> {t('nav.ncr')}
        </Link>
        <div className="run-head">
          <h1 className="h1">{n.number}</h1>
          <NcrPills ncr={n} />
        </div>
        <p className="capa-title">{[n.itemNo, n.itemName].filter(Boolean).join(' ')}</p>
        <p className="caption">
          {n.siteCode} · {t('capa.raisedBy', { name: n.createdByName, time: formatDateTime(n.createdAt) })}
        </p>
      </header>

      {n.status === 'InReview' && n.reviews.some((r) => r.userId === me.id && !r.respondedAt) ? (
        <Card pad tone="tint" className="run-banner run-banner--amber">
          <CardTitle>{t('ncr.yourTurn')}</CardTitle>
          <p>{t('ncr.yourTurnText')}</p>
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
              {t('ncr.onHold')}
            </CardTitle>
            <p className="capa-text">{n.description}</p>
            <dl className="capa-facts">
              <div>
                <dt>{t('ncr.quantityHeld')}</dt>
                <dd>
                  {formatNumber(n.quantity, 2)} {n.unit}
                </dd>
              </div>
              <div>
                <dt>{t('ncr.location')}</dt>
                <dd>{n.location}</dd>
              </div>
              <div>
                <dt>{t('ncr.heldSince')}</dt>
                <dd>
                  {formatDate(n.heldSince)} · {t('ncr.daysHeld', { n: n.daysHeld })}
                </dd>
              </div>
              {n.orderNo ? (
                <div>
                  <dt>{t('inspect.order')}</dt>
                  <dd>{n.orderNo}</dd>
                </div>
              ) : null}
            </dl>
          </Card>

          <Card pad>
            <CardTitle
              action={
                can.canStartReview ? (
                  <Button size="sm" icon="send" loading={review.isPending} onClick={() => review.mutate(n)}>
                    {t('ncr.startReview')}
                  </Button>
                ) : can.canRecommend ? (
                  <Button size="sm" variant="secondary" icon="check" onClick={() => setDialog('recommend')}>
                    {t('ncr.recommend')}
                  </Button>
                ) : null
              }
            >
              {t('ncr.board')}
            </CardTitle>
            {n.reviews.length === 0 ? (
              <p className="muted">{n.status === 'Open' ? t('ncr.boardNotAsked') : t('ncr.boardNone')}</p>
            ) : (
              <>
                <p className="caption">{t('ncr.boardAnswered', { n: answered, total: n.reviews.length })}</p>
                <ul className="flow-reviews">
                  {n.reviews.map((r) => (
                    <li key={r.id}>
                      <span className="flow-reviews__who">
                        <strong>{t(`board.${r.role}` as MessageKey)}</strong>
                        <span className="caption">{r.userName}</span>
                      </span>
                      {r.recommendation ? (
                        <span className="flow-reviews__answer">
                          <Pill small tone="blue">
                            {t(`disposition.${r.recommendation}` as MessageKey)}
                          </Pill>
                          {r.comment ? <span className="flow-reviews__comment">{r.comment}</span> : null}
                          <span className="caption">{formatDateTime(r.respondedAt)}</span>
                        </span>
                      ) : (
                        <span className="muted">{t('ncr.noAnswerYet')}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>

          <Card pad>
            <CardTitle>{t('ncr.decision')}</CardTitle>
            {n.disposition ? (
              <>
                <p className="flow-decision">
                  <Pill tone="blue">{t(`disposition.${n.disposition}` as MessageKey)}</Pill> {n.decidedByName} · {formatDateTime(n.decidedAt)}
                </p>
                {n.decisionComment ? <p className="capa-text">{n.decisionComment}</p> : null}
                {n.disposition === 'Rework' || n.disposition === 'Sort' ? <p className="caption">{t('ncr.reworkHint')}</p> : null}
              </>
            ) : (
              <p className="muted">{n.status === 'InReview' ? t('ncr.waitingDecision') : t('ncr.notDecided')}</p>
            )}
            {n.closedAt ? (
              <p className="caption">
                {t('ncr.closedAt', { time: formatDateTime(n.closedAt) })}
                {n.closureComment ? ` · ${n.closureComment}` : ''}
              </p>
            ) : null}
          </Card>
        </div>

        <div className="capa-side">
          <Card pad>
            <CardTitle>{t('ncr.links')}</CardTitle>
            <ul className="flow-links">
              {n.inspectionId ? (
                <li>
                  <span className="caption">{t('ncr.fromInspection')}</span>
                  <Link to={`/inspections/${n.inspectionId}`}>{n.inspectionNumber}</Link>
                  {n.defectDescription ? <span className="secondary"> · {n.defectDescription}</span> : null}
                  {n.defectCost !== null ? (
                    <span className="caption">
                      {' '}
                      · {t('ncr.defectCost', { cost: `${formatNumber(n.defectCost, 2)} ${n.currency ?? ''}` })}
                    </span>
                  ) : null}
                </li>
              ) : null}
              {n.supplierName ? (
                <li>
                  <span className="caption">{t('defect.supplier')}</span>
                  {n.supplierName}
                </li>
              ) : null}
              <li>
                <span className="caption">{t('nav.concessions')}</span>
                {n.concessionId ? (
                  <span>
                    <Link to={`/concessions/${n.concessionId}`}>{n.concessionNumber}</Link>{' '}
                    {n.concessionStatus ? (
                      <Pill small tone={CONCESSION_STATUS_TONE[n.concessionStatus]}>
                        {t(`concession.status.${n.concessionStatus}` as MessageKey)}
                      </Pill>
                    ) : null}
                  </span>
                ) : (
                  <span className="muted">{t('common.none')}</span>
                )}
                {can.canRequestConcession ? (
                  <Button size="sm" variant="secondary" onClick={() => setDialog('concession')}>
                    {t('concession.request')}
                  </Button>
                ) : null}
              </li>
              <li>
                <span className="caption">{t('nav.capa')}</span>
                {n.capaId ? <Link to={`/capa/${n.capaId}`}>{n.capaNumber}</Link> : <span className="muted">{t('common.none')}</span>}
                {can.canRaiseCapa ? (
                  <Button size="sm" variant="secondary" icon="wrench" loading={capa.isPending} onClick={() => capa.mutate(n)}>
                    {t('ncr.raiseCapa')}
                  </Button>
                ) : null}
              </li>
              {n.reinspectionId || can.canReinspect ? (
                <li>
                  <span className="caption">{t('reinspect.title')}</span>
                  {n.reinspectionId ? (
                    <span>
                      <Link to={`/inspections/${n.reinspectionId}`}>{n.reinspectionNumber}</Link>{' '}
                      {n.reinspectionStatus ? (
                        <Pill small tone={STATUS_TONE[n.reinspectionStatus]}>
                          {t(`status.${n.reinspectionStatus}` as MessageKey)}
                        </Pill>
                      ) : null}{' '}
                      {n.reinspectionResult && n.reinspectionResult !== 'None' ? (
                        <Pill small tone={RESULT_TONE[n.reinspectionResult]}>
                          {t(`result.${n.reinspectionResult}` as MessageKey)}
                        </Pill>
                      ) : null}
                    </span>
                  ) : (
                    <Button size="sm" icon="scan" loading={reinspect.isPending} onClick={() => reinspect.mutate(n)}>
                      {t('reinspect.start')}
                    </Button>
                  )}
                </li>
              ) : null}
            </ul>
          </Card>
          {n.supplierId ? (
            <Card pad>
              <CardTitle
                action={
                  can.canShare ? (
                    n.sharedWithSupplierAt ? (
                      <Button size="sm" variant="ghost" loading={share.isPending} onClick={() => share.mutate({ n, shared: false })}>
                        {t('share.withdraw')}
                      </Button>
                    ) : (
                      <Button size="sm" variant="secondary" icon="send" loading={share.isPending} onClick={() => share.mutate({ n, shared: true })}>
                        {t('share.share')}
                      </Button>
                    )
                  ) : null
                }
              >
                {t('share.title')}
              </CardTitle>
              <p className="secondary">{n.sharedWithSupplierAt ? t('ncr.sharedAt', { supplier: n.supplierName ?? '', time: formatDateTime(n.sharedWithSupplierAt) }) : t('ncr.notShared', { supplier: n.supplierName ?? '' })}</p>
            </Card>
          ) : null}
          <FlowHistory rows={n.history} />
        </div>
      </div>

      {can.canDecide || can.canClose ? (
        <div className="sticky-actions capa-actions-bar">
          {can.canDecide ? (
            <Button block icon="check" onClick={() => setDialog('decide')}>
              {t('ncr.decide')}
            </Button>
          ) : null}
          {can.canClose ? (
            <Button block icon="check" onClick={() => setDialog('close')}>
              {t('ncr.close')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {dialog === 'edit' ? <EditNcrDialog {...dialogProps} /> : null}
      {dialog === 'recommend' || dialog === 'decide' ? <DispositionDialog {...dialogProps} mode={dialog} /> : null}
      {dialog === 'close' ? <CloseNcrDialog {...dialogProps} /> : null}
      {dialog === 'concession' ? (
        <NewConcessionDialog source={{ ncrId: n.id, siteId: n.siteId, label: `${n.number} · ${[n.itemNo, n.itemName].filter(Boolean).join(' ')}`, quantity: n.quantity, unit: n.unit }} onClose={() => setDialog(null)} onNcr={put} />
      ) : null}
    </div>
  );
}

const HISTORY_SHOWN = 6;

/** The audit trail of an NCR or concession, newest first. */
export function FlowHistory({ rows }: { rows: CapaHistoryEntry[] }) {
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
                <strong>{flowHistoryLabel(h.action, t)}</strong>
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
