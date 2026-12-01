import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import { SELF_INSPECTION_STATUSES, type Order, type SelfInspection, type SelfInspectionDecision, type SelfInspectionListItem, type SelfInspectionQuery } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, ClearFilters, FilterBar, EmptyState, ErrorState, Field, PageTopBar, Modal, Pager, Pill, SearchSelect, SkeletonRows, Table, Textarea, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { fieldErrors, isConflict } from '../../lib/errors';
import { saveBlob } from '../../lib/format';
import { filtersDiffer, filtersSet } from '../../lib/urlFilters';
import { RESULT_TONE, STATUS_TONE } from '../inspect/labels';
import { RecordHistory } from './ComplaintDetail';
import { RELIEF_TONE, SELF_OPEN, SELF_TONE, utcToday } from './labels';
import { SelfChecklist } from './SelfChecklist';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/** Status, result, relief and "overdue" as small pills (DAFA and supplier pages). */
export function SelfPills({ s, small, showRelief = true }: { s: Pick<SelfInspectionListItem, 'status' | 'result' | 'relief' | 'overdue'>; small?: boolean; showRelief?: boolean }) {
  const t = useT();
  return (
    <>
      <Pill small={small} tone={SELF_TONE[s.status]}>
        {t(`self.status.${s.status}` as MessageKey)}
      </Pill>
      {s.result !== 'None' ? (
        <Pill small={small} tone={RESULT_TONE[s.result]}>
          {t(`result.${s.result}` as MessageKey)}
        </Pill>
      ) : null}
      {showRelief && s.status === 'Accepted' && s.relief !== 'None' ? (
        <Pill small={small} tone={RELIEF_TONE[s.relief]}>
          {t(`self.relief.${s.relief}` as MessageKey)}
        </Pill>
      ) : null}
      {s.overdue ? (
        <Pill small={small} tone="red">
          {t('capa.overdue')}
        </Pill>
      ) : null}
    </>
  );
}

/** Self-inspections as cards (phone and the supplier's list). */
export function SelfCards({ rows, caption, className, showSupplier = true }: { rows: SelfInspectionListItem[]; caption: string; className?: string; showSupplier?: boolean }) {
  const t = useT();
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/self-inspections/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              <SelfPills small s={x} showRelief={showSupplier} />
            </span>
            <span className="capa-card__title">{[x.itemNo, x.itemName].filter(Boolean).join(' ')}</span>
            <span className="caption">{[showSupplier ? x.supplierName : x.siteCode, x.orderNo, `${formatNumber(x.quantity, 2)} ${x.unit}`, `${t('capa.due')} ${formatDate(x.dueDate)}`].filter(Boolean).join(' · ')}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Manage › Self-inspections: what suppliers check before shipment, and DAFA's review. */
export function SelfInspectionList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const { suppliers } = useLookups();
  const perms = permissions(me);
  const [params] = useSearchParams();
  // From global search ("show all"): the search text and every status.
  const [filters, setFilters] = useState<SelfInspectionQuery>(() => ({ status: params.get('status') || (params.get('q') ? undefined : SELF_OPEN), siteId: params.get('site') || undefined, supplierId: params.get('supplier') || undefined }));
  const [q, setQ] = useState(params.get('q') ?? '');
  const [assigning, setAssigning] = useState(false);
  const search = useDebouncedValue(q.trim());
  const query: SelfInspectionQuery = { ...filters, q: search || undefined };
  const paging = usePaging('self-inspections', JSON.stringify(query));
  const list = useQuery({ queryKey: qk.selfInspections('list', query, paging.page, paging.pageSize), queryFn: () => api.getSelfInspections({ ...query, page: paging.page, pageSize: paging.pageSize }), enabled: perms.canSeeSelfInspections });
  const exportCsv = useMutation({ mutationFn: () => api.exportSelfInspections(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const set = (patch: Partial<SelfInspectionQuery>) => setFilters((f) => ({ ...f, ...patch }));
  // Round 3, batch A: the default view is the open self-inspections.
  const defaults: SelfInspectionQuery = { status: SELF_OPEN };
  const clear = () => {
    setFilters(defaults);
    setQ('');
  };
  const all = t('inspect.all');
  const statusOpts = [{ value: SELF_OPEN, label: t('self.openFilter') }, ...SELF_INSPECTION_STATUSES.map((s) => ({ value: s, label: t(`self.status.${s}` as MessageKey) }))];
  const supplierOpts = suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.number }));
  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const heading = (label: string, options: { value: string; label: string; hint?: string }[], value: string | undefined, onChange: (v: string) => void) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={onChange} />
  );
  const columns: Column<SelfInspectionListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'supplier', header: t('defect.supplier'), className: 'cell-wide', filter: heading(t('defect.supplier'), supplierOpts, filters.supplierId, (v) => set({ supplierId: v || undefined })), render: (x) => x.supplierName },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') },
    { key: 'order', header: t('inspect.order'), className: 'nowrap col-optional', render: (x) => x.orderNo },
    { key: 'status', header: t('inspect.status'), filter: heading(t('inspect.status'), statusOpts, filters.status, (v) => set({ status: v || undefined })), render: (x) => <SelfPills small s={x} /> },
    { key: 'due', header: t('capa.dueDate'), className: 'nowrap', render: (x) => formatDate(x.dueDate) },
    { key: 'used', header: t('self.usedBy'), className: 'nowrap col-optional', render: (x) => x.usedByInspectionNumber ?? '–' },
    { key: 'site', header: t('common.site'), filter: sites.length > 1 ? heading(t('common.site'), siteOpts, filters.siteId, (v) => set({ siteId: v || undefined })) : undefined, render: (x) => x.siteCode },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__text">
          <h1 className="h1">{t('nav.selfInspections')}</h1>
          <p className="secondary">{t('self.intro')}</p>
        </div>
        {perms.canAssignSelfInspection ? (
          <Button icon="plus" size="md" onClick={() => setAssigning(true)}>
            {t('self.assign')}
          </Button>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('self.searchHint')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button variant="secondary" size="md" icon="download" loading={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
            {t('inspect.export')}
          </Button>
        </div>
        <FilterBar
          active={filtersSet(filters, defaults)}
          aside={
            <ClearFilters active={q.trim() !== '' || filtersDiffer(filters, defaults)} onClear={clear} />
          }
        >
          {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={siteOpts} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} /> : null}
          <ChipSelect allLabel={all} label={t('inspect.status')} options={statusOpts} value={filters.status} onChange={(v) => set({ status: v || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => set({ supplierId: v || undefined })} />
        </FilterBar>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="clipboard" title={t('self.none')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.selfInspections')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/self-inspections/${x.id}`)} />
            </div>
            <SelfCards className="show-phone" caption={t('nav.selfInspections')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.selfInspections')} />
          </>
        )}
      </Card>
      {assigning ? <AssignDialog onClose={() => setAssigning(false)} /> : null}
    </div>
  );
}

/** Ask a supplier to inspect a purchase order before shipment, with a published checklist. */
function AssignDialog({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { inspectionTypes, suppliers } = useLookups();
  const incoming = inspectionTypes.find((x) => x.orderKind === 'Purchase' && x.isActive);
  const [q, setQ] = useState('');
  const search = useDebouncedValue(q.trim());
  const [order, setOrder] = useState<Order | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [instructions, setInstructions] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const orders = useQuery({ queryKey: qk.orders('self', search), queryFn: () => api.searchOrders({ kind: 'Purchase', q: search || undefined, pageSize: 8 }), enabled: !order });
  const templates = useQuery({ queryKey: qk.templates('match', incoming?.id, order?.productTypeCode), queryFn: () => api.matchTemplates(incoming!.id, order?.productTypeCode ?? null), enabled: !!incoming && !!order });
  const chosenTemplate = templateId || templates.data?.[0]?.id || '';
  const create = useMutation({
    mutationFn: () => api.createSelfInspection({ orderId: order?.id ?? null, templateId: chosenTemplate || null, dueDate: dueDate || null, instructions: instructions.trim() || null }),
    onSuccess: (s) => {
      void client.invalidateQueries({ queryKey: qk.selfInspections() });
      onClose();
      navigate(`/self-inspections/${s.id}`);
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });
  const supplier = order ? suppliers.find((s) => s.number === order.supplierNumber) : undefined;
  return (
    <Modal
      title={t('self.assign')}
      subtitle={t('self.assignIntro')}
      onClose={onClose}
      onSubmit={() => create.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" icon="send" loading={create.isPending} disabled={!order}>
            {t('self.send')}
          </Button>
        </>
      }
    >
      {order ? (
        <div className="self-order">
          <div>
            <strong>{order.orderNo}</strong> · {order.siteCode}
            <p className="caption">
              {[order.itemNo, order.itemName].filter(Boolean).join(' ')} · {formatNumber(order.quantity, 2)} {order.unit}
              {order.plannedEnd ? ` · ${t('self.ships')} ${formatDate(order.plannedEnd)}` : ''}
            </p>
            <p className="caption">{supplier ? `${supplier.name} (${supplier.number})` : (order.supplierName ?? t('self.noSupplier'))}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => (setOrder(null), setTemplateId(''))}>
            {t('self.otherOrder')}
          </Button>
        </div>
      ) : (
        <Field label={t('self.purchaseOrder')} error={errors.orderId ?? errors.supplierId}>
          {(p) => (
            <div className="self-order-search">
              <TextInput {...p} type="search" placeholder={t('self.orderHint')} value={q} onChange={(e) => setQ(e.target.value)} />
              <ul className="self-order-list" aria-label={t('self.purchaseOrder')}>
                {(orders.data?.items ?? []).map((o) => (
                  <li key={o.id}>
                    <button type="button" className="self-order-option" onClick={() => setOrder(o)}>
                      <strong>{o.orderNo}</strong>
                      <span className="caption">{[o.siteCode, o.supplierName, [o.itemNo, o.itemName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</span>
                    </button>
                  </li>
                ))}
                {orders.data && orders.data.items.length === 0 ? <li className="muted">{t('self.noOrders')}</li> : null}
              </ul>
            </div>
          )}
        </Field>
      )}
      {order ? (
        <>
          <Field label={t('self.checklist')} error={errors.templateId}>
            {(p) => (
              <select {...p} className="select" value={chosenTemplate} onChange={(e) => setTemplateId(e.target.value)}>
                {(templates.data ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} v{x.version}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t('capa.dueDate')} error={errors.dueDate} optional hint={t('self.dueHint')}>
            {(p) => <input {...p} type="date" className="input" min={utcToday()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />}
          </Field>
          <Field label={t('self.instructions')} error={errors.instructions} optional>
            {(p) => <Textarea {...p} rows={3} maxLength={2000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
          </Field>
        </>
      ) : null}
    </Modal>
  );
}

/** One self-inspection on the DAFA side: the supplier's answers, photos and comment, and the review. */
export function SelfInspectionDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const key = qk.selfInspections(id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getSelfInspection(id) });
  const [dialog, setDialog] = useState<SelfInspectionDecision | 'cancel' | null>(null);
  const put = (next: SelfInspection) => {
    client.setQueryData(key, next);
    setDialog(null);
    void client.invalidateQueries({ queryKey: qk.selfInspections(), predicate: (q) => q.queryKey[1] !== id });
  };
  const onConflict = () => {
    toast.show(t('self.stale'));
    void query.refetch();
    setDialog(null);
  };

  if (query.isLoading) {
    return (
      <div className="page capa-page">
        <SkeletonRows rows={8} label={t('common.loading')} />
      </div>
    );
  }
  if (query.error instanceof ApiError && query.error.status === 404) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="clipboard" title={t('self.notFound')} />
        </Card>
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="page capa-page">
        <ErrorState onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const s = query.data;
  const can = s.can;
  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <PageTopBar fallback="/self-inspections">
          {can.canCancel ? (
            <Button variant="danger" size="md" icon="x" onClick={() => setDialog('cancel')}>
              {t('self.cancel')}
            </Button>
          ) : null}
        </PageTopBar>
        <div className="run-head">
          <h1 className="h1">{s.number}</h1>
          <SelfPills s={s} />
        </div>
        <p className="capa-title">{[s.itemNo, s.itemName].filter(Boolean).join(' ')}</p>
        <p className="caption">
          {s.supplierName} · {s.siteCode} · {t('self.assignedBy', { name: s.createdByName, time: formatDateTime(s.createdAt) })}
        </p>
      </header>

      {s.status === 'Submitted' && can.canReview ? (
        <Card pad tone="tint" className="run-banner run-banner--amber">
          <CardTitle>{t('self.reviewBanner')}</CardTitle>
          <p>{t('self.reviewText')}</p>
        </Card>
      ) : null}
      {s.status === 'Accepted' || s.status === 'Rejected' ? (
        <Card pad tone="tint" className={`run-banner ${s.status === 'Accepted' ? 'capa-banner--green' : 'run-banner--red'}`}>
          <CardTitle>{s.status === 'Accepted' ? t('self.acceptedBanner') : t('self.rejectedBanner')}</CardTitle>
          {s.status === 'Accepted' ? <p>{t(`self.reliefText.${s.relief}` as MessageKey)}</p> : null}
          {s.reviewComment ? <p className="capa-text">{s.reviewComment}</p> : null}
          <p className="caption">{[s.reviewedByName, formatDateTime(s.reviewedAt)].filter(Boolean).join(' · ')}</p>
        </Card>
      ) : null}

      <div className="capa-layout">
        <div className="capa-main">
          {s.status === 'Assigned' ? (
            <Card pad>
              <p className="muted">{t('self.notStarted')}</p>
            </Card>
          ) : (
            <SelfChecklist s={s} editable={false} photos={{ url: (p) => api.selfInspectionPhotoUrl(s.id, p), onAdd: () => Promise.reject(new Error('read-only')), onDelete: () => Promise.reject(new Error('read-only')), onDone: put }} />
          )}
        </div>
        <div className="capa-side">
          <Card pad>
            <CardTitle>{t('self.lot')}</CardTitle>
            <dl className="capa-facts">
              <div>
                <dt>{t('inspect.order')}</dt>
                <dd>{s.orderNo}</dd>
              </div>
              <div>
                <dt>{t('self.quantity')}</dt>
                <dd>
                  {formatNumber(s.quantity, 2)} {s.unit}
                </dd>
              </div>
              {s.shipDate ? (
                <div>
                  <dt>{t('self.ships')}</dt>
                  <dd>{formatDate(s.shipDate)}</dd>
                </div>
              ) : null}
              <div>
                <dt>{t('capa.dueDate')}</dt>
                <dd>{formatDate(s.dueDate)}</dd>
              </div>
              <div>
                <dt>{t('self.checklist')}</dt>
                <dd>
                  {s.templateName} v{s.templateVersion}
                </dd>
              </div>
              {s.performedBy ? (
                <div>
                  <dt>{t('self.performedBy')}</dt>
                  <dd>
                    {s.performedBy} · {formatDateTime(s.submittedAt)}
                  </dd>
                </div>
              ) : null}
            </dl>
            {s.instructions ? <p className="caption">“{s.instructions}”</p> : null}
            {s.supplierComment ? (
              <>
                <h3 className="capa-subhead">{t('self.supplierComment')}</h3>
                <p className="capa-text">{s.supplierComment}</p>
              </>
            ) : null}
            {s.returnComment && s.status === 'InProgress' ? (
              <>
                <h3 className="capa-subhead">{t('self.returnedWith')}</h3>
                <p className="capa-text">{s.returnComment}</p>
              </>
            ) : null}
          </Card>
          <Card pad>
            <CardTitle>{t('self.incoming')}</CardTitle>
            {s.usedByInspection ? (
              <p>
                <Link to={`/inspections/${s.usedByInspection.id}`}>{s.usedByInspection.number}</Link>{' '}
                <Pill small tone={STATUS_TONE[s.usedByInspection.status]}>
                  {t(`status.${s.usedByInspection.status}` as MessageKey)}
                </Pill>{' '}
                {s.usedByInspection.result !== 'None' ? (
                  <Pill small tone={RESULT_TONE[s.usedByInspection.result]}>
                    {t(`result.${s.usedByInspection.result}` as MessageKey)}
                  </Pill>
                ) : null}
              </p>
            ) : (
              <p className="muted">{s.status === 'Accepted' ? t('self.notUsedYet') : t('self.incomingAfter')}</p>
            )}
          </Card>
          <RecordHistory rows={s.history} />
        </div>
      </div>

      {can.canReview ? (
        <div className="sticky-actions capa-actions-bar">
          {can.canReview ? (
            <>
              <Button block icon="check" onClick={() => setDialog('Accept')}>
                {t('self.accept')}
              </Button>
              <div className="sticky-actions__pair">
                <Button variant="secondary" onClick={() => setDialog('Return')}>
                  {t('self.return')}
                </Button>
                <Button variant="secondary" onClick={() => setDialog('Reject')}>
                  {t('self.reject')}
                </Button>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {dialog ? <ReviewDialog s={s} mode={dialog} onDone={put} onConflict={onConflict} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function ReviewDialog({ s, mode, onDone, onConflict, onClose }: { s: SelfInspection; mode: SelfInspectionDecision | 'cancel'; onDone: (x: SelfInspection) => void; onConflict: () => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => (mode === 'cancel' ? api.cancelSelfInspection(s.id, { version: s.version, comment: comment.trim() || null }) : api.reviewSelfInspection(s.id, { version: s.version, decision: mode, comment: comment.trim() || null })),
    onSuccess: onDone,
    onError: (e) => {
      if (isConflict(e)) return onConflict();
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });
  const title = mode === 'Accept' ? t('self.accept') : mode === 'Return' ? t('self.return') : mode === 'Reject' ? t('self.reject') : t('self.cancel');
  return (
    <Modal
      title={title}
      subtitle={`${s.number} · ${s.supplierName}`}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant={mode === 'Reject' || mode === 'cancel' ? 'danger' : 'primary'} loading={save.isPending}>
            {title}
          </Button>
        </>
      }
    >
      {/* Round 5: the comment first (with the focus), so on a phone it sits above the keyboard with the buttons. */}
      <Field label={t('inspect.comment')} error={errors.comment} optional={mode === 'Accept' || mode === 'cancel'}>
        {(p) => <Textarea {...p} rows={3} maxLength={2000} data-autofocus value={comment} onChange={(e) => setComment(e.target.value)} />}
      </Field>
      <p className="secondary">{t(`self.decisionText.${mode}` as MessageKey)}</p>
    </Modal>
  );
}
