import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { CapaActionKind, SupplierCapa, SupplierCapaAction, SupplierCapaSummary } from '../../api/types';
import { CAPA_ACTION_KINDS } from '../../api/types';
import { qk, useApi, useMe } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Field, Icon, Modal, Pager, Pill, Segmented, SkeletonRows, Table, Textarea, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { fieldErrors, isConflict } from '../../lib/errors';
import { NotFound } from '../NotFound';
import { CapaPills } from '../capa/CapaCards';
import { utcInDays, utcToday } from '../capa/labels';
import { SupplierCapaCards } from './SupplierCards';

type View = 'open' | 'all';

/** The CAPAs DAFA escalated to the supplier. */
export function SupplierCapaList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const [view, setView] = useState<View>('open');
  const paging = usePaging('supplier-capas', view);
  const query = { status: view === 'open' ? 'Open,InProgress,Verification' : undefined, page: paging.page, pageSize: paging.pageSize };
  const list = useQuery({ queryKey: qk.supplier('capas', query), queryFn: () => api.getSupplierCapas(query) });
  const columns: Column<SupplierCapaSummary>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    {
      key: 'status',
      header: t('inspect.status'),
      render: (x) => (
        <span className="pill-row">
          <CapaPills small capa={x} />
        </span>
      ),
    },
    { key: 'title', header: t('capa.titleField'), className: 'cell-wide', render: (x) => x.title },
    {
      key: 'answer',
      header: t('portal.answer'),
      render: (x) =>
        x.status === 'Open' || x.status === 'InProgress' ? (
          <Pill small tone={x.answered ? 'green' : 'amber'}>
            {x.answered ? t('portal.answered') : t('portal.notAnswered')}
          </Pill>
        ) : (
          '–'
        ),
    },
    { key: 'due', header: t('capa.dueDate'), className: 'nowrap', render: (x) => formatDate(x.dueDate) },
    { key: 'actions', header: t('capa.actions'), render: (x) => (x.actionsTotal > 0 ? t('capa.actionsOpen', { open: x.actionsOpen, total: x.actionsTotal }) : '–') },
    { key: 'inspection', header: t('portal.source'), className: 'nowrap', render: (x) => x.inspectionNumber ?? '–' },
  ];

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('portal.capasTitle')}</h1>
        <p className="secondary">{t('portal.capasIntro', { supplier: me.supplierName ?? '' })}</p>
      </header>
      <Card pad>
        <div className="toolbar">
          <Segmented<View>
            ariaLabel={t('portal.capasTitle')}
            options={[
              { value: 'open', label: t('capa.notClosed') },
              { value: 'all', label: t('inspect.all') },
            ]}
            value={view}
            onChange={setView}
          />
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="wrench" title={t('portal.capasNone')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('portal.capasTitle')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/capa/${x.id}`)} />
            </div>
            <SupplierCapaCards className="show-phone" caption={t('portal.capasTitle')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('portal.capasTitle')} />
          </>
        )}
      </Card>
    </div>
  );
}

type Dialog = { kind: 'answer' } | { kind: 'action'; action?: SupplierCapaAction; actionKind?: CapaActionKind } | { kind: 'done'; action: SupplierCapaAction } | { kind: 'remove'; action: SupplierCapaAction };

/**
 * One escalated CAPA for the supplier: DAFA's problem description and contact, the supplier's
 * reference and answer, and the actions (their own can be changed while DAFA works on the CAPA).
 */
export function SupplierCapaDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const key = qk.supplier('capa', id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getSupplierCapa(id) });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const put = (next: SupplierCapa) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: qk.supplier(), predicate: (q) => !(q.queryKey[1] === 'capa' && q.queryKey[2] === id) });
  };
  const onConflict = () => {
    toast.show(t('portal.stale'));
    void query.refetch();
    setDialog(null);
  };
  const reopen = useMutation({
    mutationFn: (a: SupplierCapaAction) => api.completeSupplierCapaAction(id, a.id, { done: false }),
    onSuccess: put,
    onError: (e) => (isConflict(e) ? onConflict() : toast.error(e)),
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
  const close = () => setDialog(null);
  const props = { capa: c, onDone: put, onConflict, onClose: close };

  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <Link to="/capa" className="link-btn capa-back">
          <Icon name="chevronLeft" size={14} stroke={2.4} /> {t('portal.capasTitle')}
        </Link>
        <div className="run-head">
          <h1 className="h1">{c.number}</h1>
          <CapaPills capa={c} />
        </div>
        <p className="capa-title">{c.title}</p>
        <p className="caption">{[c.siteName, c.escalatedAt ? t('portal.escalatedAt', { date: formatDate(c.escalatedAt) }) : null].filter(Boolean).join(' · ')}</p>
      </header>

      {c.status === 'Verification' || c.status === 'Closed' ? (
        <Card pad tone="tint" className={`run-banner ${c.status === 'Closed' ? 'capa-banner--green' : 'capa-banner--amber'}`}>
          <p className="capa-text">{c.status === 'Closed' ? t('portal.closed') : t('portal.verification')}</p>
        </Card>
      ) : null}

      <div className="capa-layout">
        <div className="capa-main">
          <Card pad>
            <CardTitle>{t('capa.problem')}</CardTitle>
            <p className="capa-text">{c.problem}</p>
            {c.defectDescription ? <p className="caption">{t('capa.fromDefect', { text: c.defectDescription })}</p> : null}
            {c.rootCause ? (
              <>
                <h3 className="capa-subhead">{t('capa.rootCause')}</h3>
                <p className="capa-text">{c.rootCause}</p>
              </>
            ) : null}
          </Card>

          <Card pad>
            <CardTitle
              action={
                c.can.canRespond ? (
                  <Button size="sm" variant={c.supplierResponse ? 'secondary' : 'primary'} icon="edit" onClick={() => setDialog({ kind: 'answer' })}>
                    {c.supplierResponse || c.supplierReference ? t('portal.edit') : t('portal.write')}
                  </Button>
                ) : null
              }
            >
              {t('portal.answer')}
            </CardTitle>
            <dl className="capa-facts">
              <div>
                <dt>{t('portal.reference')}</dt>
                <dd>{c.supplierReference ?? '–'}</dd>
              </div>
              <div className="capa-facts__wide">
                <dt>{t('portal.response')}</dt>
                <dd>
                  {c.supplierResponse ? (
                    <>
                      <span className="capa-text">{c.supplierResponse}</span>
                      <span className="caption"> · {t('portal.answeredAt', { time: formatDateTime(c.supplierRespondedAt) })}</span>
                    </>
                  ) : (
                    <span className="muted">{t('portal.noAnswer')}</span>
                  )}
                </dd>
              </div>
            </dl>
          </Card>

          <SupplierActions capa={c} onOpen={setDialog} onReopen={(a) => reopen.mutate(a)} reopening={reopen.isPending ? reopen.variables?.id : undefined} />
        </div>

        <div className="capa-side">
          <Card pad>
            <dl className="capa-facts">
              <div className="capa-facts__wide">
                <dt>{t('portal.contact')}</dt>
                <dd>
                  {c.contactName}
                  {c.contactEmail ? (
                    <>
                      <br />
                      <a className="link-btn" href={`mailto:${c.contactEmail}?subject=${encodeURIComponent(c.number)}`}>
                        {c.contactEmail}
                      </a>
                    </>
                  ) : null}
                </dd>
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
                <dd>{c.siteName}</dd>
              </div>
              <div className="capa-facts__wide">
                <dt>{t('portal.source')}</dt>
                <dd>
                  {c.inspectionId ? (
                    <Link className="link-btn" to={`/inspections/${c.inspectionId}`}>
                      {c.inspectionNumber}
                    </Link>
                  ) : (
                    (c.inspectionNumber ?? '–')
                  )}
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>

      {dialog?.kind === 'answer' ? <AnswerDialog {...props} /> : null}
      {dialog?.kind === 'action' ? <SupplierActionDialog {...props} action={dialog.action} kind={dialog.actionKind} /> : null}
      {dialog?.kind === 'done' ? <SupplierDoneDialog {...props} action={dialog.action} /> : null}
      {dialog?.kind === 'remove' ? <RemoveDialog {...props} action={dialog.action} /> : null}
    </div>
  );
}

function SupplierActions({ capa: c, onOpen, onReopen, reopening }: { capa: SupplierCapa; onOpen: (d: Dialog) => void; onReopen: (a: SupplierCapaAction) => void; reopening?: string }) {
  const t = useT();
  const done = c.actions.filter((a) => a.done).length;
  const can = c.can.canEditActions;
  return (
    <Card pad>
      <CardTitle
        action={
          can ? (
            <Button size="sm" variant="secondary" icon="plus" onClick={() => onOpen({ kind: 'action' })}>
              {t('capa.addAction')}
            </Button>
          ) : null
        }
      >
        {t('capa.actions')}
      </CardTitle>
      {can ? <p className="caption">{t('portal.actionsHelp')}</p> : null}
      {c.actions.length > 0 ? <p className="caption capa-progress">{t('capa.actionsDone', { done, total: c.actions.length })}</p> : null}
      {CAPA_ACTION_KINDS.map((kind) => {
        const rows = c.actions.filter((a) => a.kind === kind);
        if (rows.length === 0 && !can) return null;
        return (
          <section key={kind} className="capa-group" aria-label={t(`capa.kind.${kind}` as MessageKey)}>
            <div className="capa-group__head">
              <h3 className="capa-subhead">{t(`capa.kind.${kind}` as MessageKey)}</h3>
              <span className="caption">{t(`capa.kindHelp.${kind}` as MessageKey)}</span>
            </div>
            {rows.length > 0 ? (
              <ul className="capa-action-list">
                {rows.map((a) => (
                  <li key={a.id} className={`capa-action${a.done ? ' capa-action--done' : ''}${a.overdue ? ' capa-action--overdue' : ''}`}>
                    <span className={`capa-action__mark${a.done ? ' capa-action__mark--done' : ''}`} aria-hidden="true">
                      {a.done ? <Icon name="check" size={14} stroke={3} /> : null}
                    </span>
                    <div className="capa-action__body">
                      <p className="capa-action__text">{a.description}</p>
                      <p className="caption">
                        <Pill small tone={a.mine ? 'blue' : 'gray'}>
                          {a.mine ? t('portal.yours') : t('portal.dafa')}
                        </Pill>{' '}
                        {[a.ownerName, `${t('capa.due')} ${formatDate(a.dueDate)}`].filter(Boolean).join(' · ')}
                        {a.overdue ? (
                          <>
                            {' '}
                            <Pill small tone="red">
                              {t('capa.overdue')}
                            </Pill>
                          </>
                        ) : null}
                      </p>
                      {a.done ? (
                        <p className="caption capa-action__done">
                          {formatDateTime(a.completedAt)}
                          {a.completionNote ? `: ${a.completionNote}` : ''}
                        </p>
                      ) : null}
                      {can && a.mine ? (
                        <div className="capa-action__buttons">
                          {a.done ? (
                            <Button size="sm" variant="ghost" loading={reopening === a.id} onClick={() => onReopen(a)}>
                              {t('capa.reopen')}
                            </Button>
                          ) : (
                            <>
                              <Button size="sm" variant="secondary" icon="check" onClick={() => onOpen({ kind: 'done', action: a })}>
                                {t('capa.markDone')}
                              </Button>
                              <Button size="sm" variant="ghost" icon="edit" onClick={() => onOpen({ kind: 'action', action: a })}>
                                {t('capa.edit')}
                              </Button>
                              <Button size="sm" variant="ghost" icon="trash" onClick={() => onOpen({ kind: 'remove', action: a })}>
                                {t('portal.removeAction')}
                              </Button>
                            </>
                          )}
                        </div>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            {can ? (
              <button type="button" className="link-button capa-group__add" onClick={() => onOpen({ kind: 'action', actionKind: kind })}>
                + {t(`capa.add.${kind}` as MessageKey)}
              </button>
            ) : null}
          </section>
        );
      })}
      {c.actions.length === 0 && !can ? <p className="muted">{t('capa.noActions')}</p> : null}
    </Card>
  );
}

interface DialogProps {
  capa: SupplierCapa;
  onDone: (next: SupplierCapa) => void;
  onConflict: () => void;
  onClose: () => void;
}

function useErrors(onConflict: () => void) {
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const onError = (e: unknown) => {
    if (isConflict(e)) return onConflict();
    const fields = fieldErrors(e);
    setErrors(fields);
    if (Object.keys(fields).length === 0) toast.error(e);
  };
  return { errors, onError };
}

function AnswerDialog({ capa, onDone, onConflict, onClose }: DialogProps) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const [reference, setReference] = useState(capa.supplierReference ?? '');
  const [response, setResponse] = useState(capa.supplierResponse ?? '');
  const { errors, onError } = useErrors(onConflict);
  const save = useMutation({
    mutationFn: () => api.respondSupplierCapa(capa.id, { version: capa.version, supplierReference: reference.trim() || null, supplierResponse: response.trim() || null }),
    onSuccess: (next) => {
      onDone(next);
      toast.show(t('portal.sent'));
      onClose();
    },
    onError,
  });
  return (
    <Modal
      title={t('portal.answer')}
      subtitle={capa.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="send" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="capa-form">
        <Field label={t('portal.reference')} optional hint={t('portal.referenceHelp')} error={errors.supplierReference}>
          {(p) => <TextInput {...p} maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />}
        </Field>
        <Field label={t('portal.response')} hint={t('portal.responseHelp')} error={errors.supplierResponse}>
          {(p) => <Textarea {...p} rows={7} maxLength={4000} value={response} onChange={(e) => setResponse(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

function SupplierActionDialog({ capa, action, kind, onDone, onConflict, onClose }: DialogProps & { action?: SupplierCapaAction; kind?: CapaActionKind }) {
  const api = useApi();
  const t = useT();
  const [k, setK] = useState<CapaActionKind>(action?.kind ?? kind ?? 'Corrective');
  const [description, setDescription] = useState(action?.description ?? '');
  const [dueDate, setDueDate] = useState(action?.dueDate ?? (capa.dueDate < utcToday() ? utcInDays(7) : capa.dueDate));
  const { errors, onError } = useErrors(onConflict);
  const input = () => ({ kind: k, description: description.trim(), dueDate });
  const save = useMutation({
    mutationFn: () => (action ? api.updateSupplierCapaAction(capa.id, action.id, input()) : api.addSupplierCapaAction(capa.id, input())),
    onSuccess: (next) => (onDone(next), onClose()),
    onError,
  });
  return (
    <Modal
      title={action ? t('capa.editAction') : t('capa.addAction')}
      subtitle={capa.number}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" disabled={!description.trim()} loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="capa-form">
        <div className="field">
          <span className="field__label">{t('capa.actionKind')}</span>
          <Segmented<CapaActionKind> mode="radio" block ariaLabel={t('capa.actionKind')} options={CAPA_ACTION_KINDS.map((x) => ({ value: x, label: t(`capa.kind.${x}` as MessageKey) }))} value={k} onChange={setK} />
          <span className="field__hint">{t(`capa.kindHelp.${k}` as MessageKey)}</span>
        </div>
        <Field label={t('capa.actionDescription')} error={errors.description}>
          {(p) => <Textarea {...p} rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        <Field label={t('capa.dueDate')} error={errors.dueDate}>
          {(p) => <input {...p} type="date" className={`input${errors.dueDate ? ' input--invalid' : ''}`} min={utcToday()} max={utcInDays(730)} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

function SupplierDoneDialog({ capa, action, onDone, onConflict, onClose }: DialogProps & { action: SupplierCapaAction }) {
  const api = useApi();
  const t = useT();
  const [note, setNote] = useState('');
  const { errors, onError } = useErrors(onConflict);
  const save = useMutation({ mutationFn: () => api.completeSupplierCapaAction(capa.id, action.id, { done: true, note: note.trim() || null }), onSuccess: (next) => (onDone(next), onClose()), onError });
  return (
    <Modal
      title={t('capa.markDone')}
      subtitle={action.description}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="check" loading={save.isPending}>
            {t('capa.markDone')}
          </Button>
        </>
      }
    >
      <Field label={t('capa.doneNote')} optional error={errors.note}>
        {(p) => <Textarea {...p} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
    </Modal>
  );
}

function RemoveDialog({ capa, action, onDone, onConflict, onClose }: DialogProps & { action: SupplierCapaAction }) {
  const api = useApi();
  const t = useT();
  const { onError } = useErrors(onConflict);
  const remove = useMutation({ mutationFn: () => api.deleteSupplierCapaAction(capa.id, action.id), onSuccess: (next) => (onDone(next), onClose()), onError });
  return (
    <Modal
      title={t('portal.removeAction')}
      subtitle={action.description}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" icon="trash" loading={remove.isPending} onClick={() => remove.mutate()}>
            {t('portal.removeAction')}
          </Button>
        </>
      }
    >
      <p>{t('portal.removeConfirm')}</p>
    </Modal>
  );
}
