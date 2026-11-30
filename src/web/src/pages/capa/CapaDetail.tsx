import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { Capa, CapaAction, CapaActionKind } from '../../api/types';
import { CAPA_ACTION_KINDS } from '../../api/types';
import { qk, useApi, useMe } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Icon, Modal, Pill, SkeletonRows, useToast } from '../../components';
import { pickText, useI18n, useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { isConflict } from '../../lib/errors';
import { NotFound } from '../NotFound';
import { CapaPills } from './CapaCards';
import { ActionDialog, DoneDialog, EditCapaDialog, EscalationDialog, TransitionDialog } from './CapaDialogs';
import { canComplete, capaMissing, historyLabel } from './labels';
import { CapaReportCard, EightDCard } from './EightD';
import { RootCauseCard } from '../ai/AiAssist';

type Dialog =
  | { kind: 'edit'; focus?: 'rootCause'; suggestedRootCause?: string }
  | { kind: 'escalate' }
  | { kind: 'action'; action?: CapaAction; actionKind?: CapaActionKind; suggested?: { kind: CapaActionKind; description: string } }
  | { kind: 'done'; action: CapaAction }
  | { kind: 'submit' | 'close' | 'return' }
  | { kind: 'delete' };

const HISTORY_SHOWN = 6;

/** One CAPA: problem, root cause, actions, supplier escalation, history and the status workflow. */
export function CapaDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = qk.capas(id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getCapa(id) });
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const put = (next: Capa) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: qk.capas(), predicate: (q) => q.queryKey[1] !== id });
    // Owners and verifiers were notified; this user's own bell may change too.
    void client.invalidateQueries({ queryKey: qk.notifications });
  };
  const onConflict = (e: unknown) => {
    toast.show(isConflict(e) ? t('capa.stale') : t('error.generic'));
    void query.refetch();
    setDialog(null);
  };
  const onError = (e: unknown) => (isConflict(e) ? onConflict(e) : toast.error(e));
  const start = useMutation({ mutationFn: (c: Capa) => api.startCapa(c.id, { version: c.version }), onSuccess: put, onError });
  const reopen = useMutation({ mutationFn: (a: CapaAction) => api.completeCapaAction(id, a.id, { done: false }), onSuccess: put, onError });
  const remove = useMutation({
    mutationFn: () => api.deleteCapa(id),
    onSuccess: () => {
      client.removeQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: qk.capas() });
      toast.show(t('capa.deleted'));
      navigate('/capa', { replace: true });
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

  const c = query.data;
  const can = c.can;
  const missing = capaMissing(c, t);
  const close = () => setDialog(null);
  const dialogProps = { capa: c, onDone: put, onConflict, onClose: close };

  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <Link to="/capa" className="link-btn capa-back">
          <Icon name="chevronLeft" size={14} stroke={2.4} /> {t('nav.capa')}
        </Link>
        <div className="run-head">
          <h1 className="h1">{c.number}</h1>
          <CapaPills capa={c} />
        </div>
        <p className="capa-title">{c.title}</p>
        <p className="caption">
          {c.siteCode} · {t('capa.raisedBy', { name: c.createdByName, time: formatDateTime(c.createdAt) })}
        </p>
      </header>

      <StatusBanner capa={c} />

      <div className="capa-layout">
        <div className="capa-main">
          <Card pad>
            <CardTitle
              action={
                can.canEdit ? (
                  <Button size="sm" variant="secondary" icon="edit" onClick={() => setDialog({ kind: 'edit' })}>
                    {t('capa.edit')}
                  </Button>
                ) : null
              }
            >
              {t('capa.problem')}
            </CardTitle>
            <p className="capa-text">{c.problem}</p>
            <h3 className="capa-subhead">{t('capa.rootCause')}</h3>
            {c.rootCause ? (
              <p className="capa-text">{c.rootCause}</p>
            ) : (
              <p className="muted">
                {t('capa.rootCauseMissing')}{' '}
                {can.canEdit ? (
                  <button type="button" className="link-button" onClick={() => setDialog({ kind: 'edit', focus: 'rootCause' })}>
                    {t('capa.describeRootCause')}
                  </button>
                ) : null}
              </p>
            )}
          </Card>

          <RootCauseCard
            capaId={c.id}
            canEdit={can.canEdit}
            onUseRootCause={(text) => setDialog({ kind: 'edit', focus: 'rootCause', suggestedRootCause: text })}
            onAddAction={can.canEditActions ? (a) => setDialog({ kind: 'action', suggested: a }) : undefined}
          />

          <ActionsCard capa={c} onOpen={setDialog} onReopen={(a) => reopen.mutate(a)} reopening={reopen.isPending ? reopen.variables?.id : undefined} />

          <EightDCard capa={c} onDone={put} onConflict={onConflict} />

          {can.canSubmit && missing.length > 0 ? (
            <Card pad className="run-missing">
              <CardTitle>{t('capa.notReady')}</CardTitle>
              <ul>
                {missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="capa-side">
          <FactsCard capa={c} />
          <EscalationCard capa={c} onEscalate={() => setDialog({ kind: 'escalate' })} />
          <CapaReportCard capa={c} />
          <HistoryCard capa={c} />
        </div>
      </div>

      {can.canStart || can.canSubmit || can.canVerify || can.canDelete ? (
        <div className="sticky-actions capa-actions-bar">
          {can.canStart ? (
            <Button block icon="chevronRight" loading={start.isPending} onClick={() => start.mutate(c)}>
              {t('capa.start')}
            </Button>
          ) : null}
          {/* An open CAPA is started first; sending it to verification is offered once it is in progress. */}
          {can.canSubmit && !can.canStart ? (
            <Button block icon="send" disabled={missing.length > 0} onClick={() => setDialog({ kind: 'submit' })}>
              {t('capa.submit')}
            </Button>
          ) : null}
          {can.canVerify ? (
            <div className="sticky-actions__pair">
              <Button variant="secondary" onClick={() => setDialog({ kind: 'return' })}>
                {t('capa.sendBack')}
              </Button>
              <Button icon="check" onClick={() => setDialog({ kind: 'close' })}>
                {t('capa.close')}
              </Button>
            </div>
          ) : null}
          {can.canDelete ? (
            <Button variant="ghost" size="sm" icon="trash" onClick={() => setDialog({ kind: 'delete' })}>
              {t('capa.delete')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {dialog?.kind === 'edit' ? <EditCapaDialog {...dialogProps} focus={dialog.focus} suggestedRootCause={dialog.suggestedRootCause} /> : null}
      {dialog?.kind === 'escalate' ? <EscalationDialog {...dialogProps} /> : null}
      {dialog?.kind === 'action' ? <ActionDialog {...dialogProps} action={dialog.action} kind={dialog.actionKind} suggested={dialog.suggested} /> : null}
      {dialog?.kind === 'done' ? <DoneDialog {...dialogProps} action={dialog.action} /> : null}
      {dialog?.kind === 'submit' || dialog?.kind === 'close' || dialog?.kind === 'return' ? <TransitionDialog {...dialogProps} kind={dialog.kind} /> : null}
      {dialog?.kind === 'delete' ? (
        <Modal
          title={t('capa.delete')}
          onClose={close}
          footer={
            <>
              <Button variant="secondary" onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                {t('capa.delete')}
              </Button>
            </>
          }
        >
          <p>{t('capa.deleteConfirm')}</p>
        </Modal>
      ) : null}
    </div>
  );
}

/** Where the CAPA stands, with the last comment of the workflow. */
function StatusBanner({ capa: c }: { capa: Capa }) {
  const t = useT();
  if (c.status === 'Closed') {
    return (
      <Card pad tone="tint" className="run-banner capa-banner--green">
        <CardTitle>{t('capa.closedBanner')}</CardTitle>
        {c.closureComment ? <p className="capa-text">{c.closureComment}</p> : null}
        <p className="caption">{[c.closedByName, formatDateTime(c.closedAt)].filter(Boolean).join(' · ')}</p>
      </Card>
    );
  }
  if (c.status === 'Verification') {
    return (
      <Card pad tone="tint" className="run-banner capa-banner--amber">
        <CardTitle>{t('capa.verificationBanner')}</CardTitle>
        {c.verificationNote ? <p className="capa-text">{c.verificationNote}</p> : null}
        <p className="caption">{t('capa.submittedAt', { time: formatDateTime(c.submittedAt) })}</p>
      </Card>
    );
  }
  if (c.returnComment) {
    return (
      <Card pad tone="tint" className="run-banner run-banner--red">
        <CardTitle>{t('capa.returnedBanner')}</CardTitle>
        <p className="capa-text">{c.returnComment}</p>
      </Card>
    );
  }
  return null;
}

function ActionsCard({ capa: c, onOpen, onReopen, reopening }: { capa: Capa; onOpen: (d: Dialog) => void; onReopen: (a: CapaAction) => void; reopening?: string }) {
  const t = useT();
  const me = useMe();
  const done = c.actions.filter((a) => a.done).length;
  return (
    <Card pad>
      <CardTitle
        action={
          c.can.canEditActions ? (
            <Button size="sm" variant="secondary" icon="plus" onClick={() => onOpen({ kind: 'action' })}>
              {t('capa.addAction')}
            </Button>
          ) : null
        }
      >
        {t('capa.actions')}
      </CardTitle>
      {c.actions.length > 0 ? <p className="caption capa-progress">{t('capa.actionsDone', { done, total: c.actions.length })}</p> : null}
      {CAPA_ACTION_KINDS.map((kind) => {
        const rows = c.actions.filter((a) => a.kind === kind);
        if (rows.length === 0 && !c.can.canEditActions) return null;
        return (
          <section key={kind} className="capa-group" aria-label={t(`capa.kind.${kind}` as MessageKey)}>
            <div className="capa-group__head">
              <h3 className="capa-subhead">{t(`capa.kind.${kind}` as MessageKey)}</h3>
              <span className="caption">{t(`capa.kindHelp.${kind}` as MessageKey)}</span>
            </div>
            {rows.length === 0 ? null : (
              <ul className="capa-action-list">
                {rows.map((a) => (
                  <ActionRow key={a.id} action={a} canDo={canComplete(c, a, me)} canEdit={c.can.canEditActions} onOpen={onOpen} onReopen={onReopen} busy={reopening === a.id} />
                ))}
              </ul>
            )}
            {c.can.canEditActions ? (
              <button type="button" className="link-button capa-group__add" onClick={() => onOpen({ kind: 'action', actionKind: kind })}>
                + {t(`capa.add.${kind}` as MessageKey)}
              </button>
            ) : null}
          </section>
        );
      })}
      {c.actions.length === 0 && !c.can.canEditActions ? <p className="muted">{t('capa.noActions')}</p> : null}
    </Card>
  );
}

function ActionRow({ action: a, canDo, canEdit, onOpen, onReopen, busy }: { action: CapaAction; canDo: boolean; canEdit: boolean; onOpen: (d: Dialog) => void; onReopen: (a: CapaAction) => void; busy: boolean }) {
  const t = useT();
  return (
    <li className={`capa-action${a.done ? ' capa-action--done' : ''}${a.overdue ? ' capa-action--overdue' : ''}`}>
      <span className={`capa-action__mark${a.done ? ' capa-action__mark--done' : ''}`} aria-hidden="true">
        {a.done ? <Icon name="check" size={14} stroke={3} /> : null}
      </span>
      <div className="capa-action__body">
        <p className="capa-action__text">{a.description}</p>
        <p className="caption">
          {a.ownerName} · {t('capa.due')} {formatDate(a.dueDate)}
          {a.overdue ? (
            <>
              {' '}
              <Pill small tone="red">
                {t('capa.overdue')}
              </Pill>
            </>
          ) : null}
          {a.done ? <span className="sr-only"> · {t('capa.doneShort')}</span> : null}
        </p>
        {a.done ? (
          <p className="caption capa-action__done">
            {t('capa.doneBy', { time: formatDateTime(a.completedAt), name: a.completedByName ?? '' })}
            {a.completionNote ? `: ${a.completionNote}` : ''}
          </p>
        ) : null}
        {canDo || canEdit ? (
          <div className="capa-action__buttons">
            {canDo && !a.done ? (
              <Button size="sm" variant="secondary" icon="check" onClick={() => onOpen({ kind: 'done', action: a })}>
                {t('capa.markDone')}
              </Button>
            ) : null}
            {canDo && a.done ? (
              <Button size="sm" variant="ghost" loading={busy} onClick={() => onReopen(a)}>
                {t('capa.reopen')}
              </Button>
            ) : null}
            {canEdit ? (
              <Button size="sm" variant="ghost" icon="edit" onClick={() => onOpen({ kind: 'action', action: a })}>
                {t('capa.edit')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function FactsCard({ capa: c }: { capa: Capa }) {
  const t = useT();
  return (
    <Card pad>
      <dl className="capa-facts">
        <div>
          <dt>{t('capa.owner')}</dt>
          <dd>{c.ownerName}</dd>
        </div>
        <div>
          <dt>{t('capa.dueDate')}</dt>
          <dd className={c.overdue ? 'capa-overdue' : undefined}>
            {formatDate(c.dueDate)}
            {c.overdue ? ` · ${t('capa.overdue')}` : ''}
          </dd>
        </div>
        <div>
          <dt>{t('common.site')}</dt>
          <dd>{c.siteCode}</dd>
        </div>
        <div>
          <dt>{t('defect.supplier')}</dt>
          <dd>{c.supplierName ?? '–'}</dd>
        </div>
        <div className="capa-facts__wide">
          <dt>{t('capa.source')}</dt>
          <dd>
            {c.inspectionId ? (
              <>
                <Link className="link-btn" to={`/inspections/${c.inspectionId}`}>
                  {c.inspectionNumber}
                </Link>
                {c.defectDescription ? <span className="capa-source__defect">{t('capa.fromDefect', { text: c.defectDescription })}</span> : null}
              </>
            ) : (
              t('capa.standalone')
            )}
          </dd>
        </div>
        {c.startedAt ? (
          <div>
            <dt>{t('capa.started')}</dt>
            <dd>{formatDate(c.startedAt)}</dd>
          </div>
        ) : null}
        {c.submittedAt ? (
          <div>
            <dt>{t('capa.submittedShort')}</dt>
            <dd>{formatDate(c.submittedAt)}</dd>
          </div>
        ) : null}
      </dl>
    </Card>
  );
}

/** Escalation to the supplier: the flag and their reference, and how to do it (admin text, user's language). */
function EscalationCard({ capa: c, onEscalate }: { capa: Capa; onEscalate: () => void }) {
  const api = useApi();
  const { language, t } = useI18n();
  const toast = useToast();
  const process = useQuery({ queryKey: qk.capas('escalation-text'), queryFn: () => api.getSupplierEscalationText(), staleTime: 5 * 60_000, enabled: !!c.supplierId });
  if (!c.supplierId && !c.supplierEscalated) {
    return (
      <Card pad>
        <CardTitle>{t('capa.escalation')}</CardTitle>
        <p className="muted">{c.can.canEdit ? t('capa.noSupplierEdit') : t('capa.noSupplier')}</p>
      </Card>
    );
  }
  const text = pickText(process.data?.text, language);
  const copy = () => {
    const done = () => toast.show(t('capa.copied'));
    const failed = () => toast.show(t('capa.copyFailed'));
    if (!navigator.clipboard) return failed();
    navigator.clipboard.writeText(text).then(done, failed);
  };
  return (
    <Card pad>
      <CardTitle
        action={
          c.can.canEdit ? (
            <Button size="sm" variant="secondary" icon={c.supplierEscalated ? 'edit' : 'send'} onClick={onEscalate}>
              {c.supplierEscalated ? t('capa.edit') : t('capa.escalate')}
            </Button>
          ) : null
        }
      >
        {t('capa.escalation')}
      </CardTitle>
      {c.supplierEscalated ? (
        <p className="capa-escalated">
          <Pill small tone="amber">
            {t('capa.escalatedShort')}
          </Pill>{' '}
          {c.supplierEscalatedAt ? formatDate(c.supplierEscalatedAt) : null}
          {c.supplierReference ? <span className="capa-escalated__ref">{t('capa.theirReference', { ref: c.supplierReference })}</span> : null}
        </p>
      ) : (
        <p className="muted">{t('capa.notEscalated', { supplier: c.supplierName ?? '' })}</p>
      )}
      {c.supplierEscalated ? (
        <div className="capa-supplier-answer">
          <h3 className="capa-subhead">{t('capa.supplierAnswer')}</h3>
          {c.supplierResponse ? (
            <>
              <p className="capa-text">{c.supplierResponse}</p>
              <p className="caption">{t('capa.supplierAnsweredAt', { time: formatDateTime(c.supplierRespondedAt) })}</p>
            </>
          ) : (
            <p className="muted">{t('capa.supplierNoAnswer')}</p>
          )}
        </div>
      ) : null}
      <details className="capa-process" open={!c.supplierEscalated && c.status !== 'Closed'}>
        <summary>{t('capa.process')}</summary>
        {process.isLoading ? (
          <SkeletonRows rows={2} label={t('common.loading')} />
        ) : process.isError ? (
          <ErrorState onRetry={() => void process.refetch()} />
        ) : (
          <>
            <p className="capa-text capa-process__text">{text}</p>
            <Button size="sm" variant="secondary" icon="copy" onClick={copy}>
              {t('capa.copy')}
            </Button>
          </>
        )}
      </details>
    </Card>
  );
}

function HistoryCard({ capa: c }: { capa: Capa }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const rows = all ? c.history : c.history.slice(0, HISTORY_SHOWN);
  return (
    <Card pad>
      <CardTitle>{t('capa.history')}</CardTitle>
      {c.history.length === 0 ? (
        <p className="muted">{t('capa.historyNone')}</p>
      ) : (
        <ol className="capa-history">
          {rows.map((h, n) => (
            <li key={`${h.at}-${n}`}>
              <span className="capa-history__head">
                <strong>{historyLabel(h.action, t)}</strong>
                <span className="caption">
                  {formatDateTime(h.at)} · {h.userName}
                </span>
              </span>
              <span className="capa-history__text">{h.text}</span>
            </li>
          ))}
        </ol>
      )}
      {c.history.length > HISTORY_SHOWN ? (
        <button type="button" className="link-button" onClick={() => setAll((v) => !v)}>
          {all ? t('capa.historyLess') : t('home.showAll', { n: c.history.length })}
        </button>
      ) : null}
    </Card>
  );
}
