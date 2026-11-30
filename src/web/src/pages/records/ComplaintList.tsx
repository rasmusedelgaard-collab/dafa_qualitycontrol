import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { COMPLAINT_STATUSES, SEVERITIES, type ComplaintListItem, type ComplaintQuery, type Severity } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, ChipSelect, EmptyState, ErrorState, Pager, Pill, SearchSelect, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { saveBlob } from '../../lib/format';
import { SEVERITY_TONE } from '../inspect/labels';
import { NewComplaintDialog } from './ComplaintDialogs';
import { COMPLAINT_NOT_CLOSED, COMPLAINT_TONE } from './labels';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { useUrlFilters, useUrlSearchText } from '../../lib/urlFilters';

const MINE = 'mine';
const OVERDUE = 'overdue';
const UNLINKED = 'unlinked';

/** Address parameters of the register's filters (also used by dashboard drill-downs). */
const FILTER_PARAMS = ['site', 'status', 'severity', 'supplier', 'customer', 'linked', 'dtype', 'category', 'item', 'mine', 'overdue', 'from', 'to'] as const;

/** Round 3, batch B: the customer as "number name", or the typed name with "Not in the customer list". */
export function CustomerName({ c }: { c: Pick<ComplaintListItem, 'customerId' | 'customerNo' | 'customerName'> }) {
  const t = useT();
  return (
    <span className="customer-name">
      {c.customerNo ? <span className="customer-name__no">{c.customerNo}</span> : null}
      <span>{c.customerName}</span>
      {c.customerId ? null : (
        <Pill small tone="gray">
          {t('complaint.notLinked')}
        </Pill>
      )}
    </span>
  );
}

/** Status, severity and "overdue" as small pills. */
export function ComplaintPills({ c, small }: { c: Pick<ComplaintListItem, 'status' | 'severity' | 'overdue'>; small?: boolean }) {
  const t = useT();
  return (
    <>
      <Pill small={small} tone={COMPLAINT_TONE[c.status]}>
        {t(`complaint.status.${c.status}` as MessageKey)}
      </Pill>
      <Pill small={small} tone={SEVERITY_TONE[c.severity]}>
        {t(`severity.${c.severity}` as MessageKey)}
      </Pill>
      {c.overdue ? (
        <Pill small={small} tone="red">
          {t('capa.overdue')}
        </Pill>
      ) : null}
    </>
  );
}

/** Complaints as cards: the register on a phone. */
export function ComplaintCards({ rows, caption, className }: { rows: ComplaintListItem[]; caption: string; className?: string }) {
  const t = useT();
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/complaints/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              <ComplaintPills small c={x} />
            </span>
            <span className="capa-card__title">
              <CustomerName c={x} />
            </span>
            <span className="caption">{[x.siteCode, [x.itemNo, x.itemName].filter(Boolean).join(' '), `${t('complaint.responseDue')} ${formatDate(x.responseDue)}`].filter(Boolean).join(' · ')}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Manage › Customer complaints: the register with filters and CSV. */
export function ComplaintList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const text = useText();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const { suppliers, defectCategories } = useLookups();
  const perms = permissions(me);
  const url = useUrlFilters();
  // Not closed unless the address says otherwise: "all" (status=all), a status, global search
  // ("show all", every status so closed complaints are found too) or a dashboard drill-down.
  const status = url.get('status');
  const filters: ComplaintQuery = {
    status: status === 'all' ? undefined : (status ?? (url.get('q') || url.get('from') ? undefined : COMPLAINT_NOT_CLOSED)),
    siteId: url.get('site'),
    severity: url.get('severity') as Severity | undefined,
    supplierId: url.get('supplier'),
    customerId: url.get('customer'),
    linked: url.get('linked') === 'false' ? false : undefined,
    defectTypeId: url.get('dtype'),
    defectCategoryId: url.get('category'),
    itemNo: url.get('item'),
    mine: url.get('mine') === '1' || undefined,
    overdue: url.get('overdue') === '1' || undefined,
    from: url.get('from'),
    to: url.get('to'),
  };
  const [q, setQ] = useUrlSearchText(url.get('q'));
  const [creating, setCreating] = useState(false);
  const search = useDebouncedValue(q.trim());
  const query: ComplaintQuery = { ...filters, q: search || undefined };
  const customers = useQuery({ queryKey: qk.customers('lookup', filters.siteId), queryFn: () => api.lookupCustomers(filters.siteId), enabled: perms.canSeeComplaints, staleTime: 5 * 60_000 });
  const paging = usePaging('complaints', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.complaints('list', query, paging.page, paging.pageSize),
    queryFn: () => api.getComplaints({ ...query, page: paging.page, pageSize: paging.pageSize }),
    enabled: perms.canSeeComplaints,
  });
  const exportCsv = useMutation({ mutationFn: () => api.exportComplaints(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const all = t('inspect.all');
  const filtered = FILTER_PARAMS.some((k) => url.get(k));
  const statusOpts = [{ value: COMPLAINT_NOT_CLOSED, label: t('ncr.notClosed') }, ...COMPLAINT_STATUSES.map((s) => ({ value: s, label: t(`complaint.status.${s}` as MessageKey) }))];
  const severityOpts = SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}` as MessageKey) }));
  const supplierOpts = suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.number }));
  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const defectOpts = defectCategories.flatMap((c) => c.types.filter((x) => x.isActive).map((x) => ({ value: x.id, label: text(x.name), hint: x.code })));
  const customerOpts = (customers.data ?? []).map((c) => ({ value: c.id, label: c.name, hint: c.number }));
  const categoryOpts = defectCategories.map((c) => ({ value: c.id, label: text(c.name) }));
  const showOpts = [
    { value: MINE, label: t('complaint.mine') },
    { value: OVERDUE, label: t('capa.overdue') },
    { value: UNLINKED, label: t('complaint.notLinked') },
  ];
  const show = filters.mine ? MINE : filters.overdue ? OVERDUE : filters.linked === false ? UNLINKED : undefined;
  const setStatus = (v: string) => url.set({ status: v || 'all' });
  const defectName = (id: string | null) => {
    const type = defectCategories.flatMap((c) => c.types).find((x) => x.id === id);
    return type ? text(type.name) : '–';
  };

  if (!perms.canSeeComplaints) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="flag" title={t('nav.complaints')} text={t('complaint.noAccess')} />
        </Card>
      </div>
    );
  }
  const heading = (label: string, param: string, options: { value: string; label: string; hint?: string }[], value: string | undefined) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={(v) => url.set({ [param]: v || undefined })} />
  );
  const columns: Column<ComplaintListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'customer', header: t('complaint.customer'), filter: heading(t('complaint.customer'), 'customer', customerOpts, filters.customerId), render: (x) => <CustomerName c={x} /> },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') || '–' },
    { key: 'status', header: t('inspect.status'), filter: <SearchSelect variant="icon" label={t('inspect.status')} allLabel={all} options={statusOpts} value={filters.status} onChange={setStatus} />, render: (x) => <ComplaintPills small c={{ ...x, severity: x.severity }} /> },
    { key: 'defect', header: t('defect.type'), className: 'col-optional', filter: heading(t('defect.type'), 'dtype', defectOpts, filters.defectTypeId), render: (x) => defectName(x.defectTypeId) },
    { key: 'received', header: t('complaint.received'), className: 'nowrap', render: (x) => formatDate(x.receivedOn) },
    { key: 'due', header: t('complaint.responseDue'), className: 'nowrap', render: (x) => (x.status === 'Responded' || x.status === 'Closed' ? '–' : formatDate(x.responseDue)) },
    { key: 'owner', header: t('capa.owner'), className: 'col-optional', render: (x) => x.ownerName },
    { key: 'site', header: t('common.site'), filter: sites.length > 1 ? heading(t('common.site'), 'site', siteOpts, filters.siteId) : undefined, render: (x) => x.siteCode },
    { key: 'supplier', header: t('defect.supplier'), className: 'col-optional', filter: heading(t('defect.supplier'), 'supplier', supplierOpts, filters.supplierId), render: (x) => x.supplierName ?? '–' },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__text">
          <h1 className="h1">{t('nav.complaints')}</h1>
          <p className="secondary">{t('complaint.intro')}</p>
        </div>
        {perms.canLogComplaint ? (
          <Button icon="plus" size="md" onClick={() => setCreating(true)}>
            {t('complaint.new')}
          </Button>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('complaint.searchHint')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button variant="secondary" size="md" icon="download" loading={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
            {t('inspect.export')}
          </Button>
        </div>
        <div className="toolbar">
          {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={siteOpts} value={filters.siteId} onChange={(v) => url.set({ site: v || undefined, customer: undefined })} /> : null}
          <ChipSelect allLabel={all} label={t('inspect.status')} options={statusOpts} value={filters.status} onChange={setStatus} />
          <ChipSelect allLabel={all} label={t('defect.severity')} options={severityOpts} value={filters.severity} onChange={(v) => url.set({ severity: v || undefined })} />
          <ChipSelect
            allLabel={all}
            label={t('complaint.show')}
            options={showOpts}
            value={show}
            onChange={(v) => url.set({ mine: v === MINE ? '1' : undefined, overdue: v === OVERDUE ? '1' : undefined, linked: v === UNLINKED ? 'false' : undefined })}
          />
          <ChipSelect allLabel={all} label={t('complaint.customer')} options={customerOpts} value={filters.customerId} onChange={(v) => url.set({ customer: v || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => url.set({ supplier: v || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.category')} options={categoryOpts} value={filters.defectCategoryId} onChange={(v) => url.set({ category: v || undefined, dtype: undefined })} />
          {filters.itemNo ? (
            <button type="button" className="chip chip--on" onClick={() => url.set({ item: undefined })} aria-label={t('complaint.removeItemFilter', { item: filters.itemNo })}>
              {t('inspect.item')}: {filters.itemNo} ×
            </button>
          ) : null}
          <label className="date-filter">
            <span>{t('inspect.from')}</span>
            <input type="date" className="input input--sm" value={filters.from ?? ''} onChange={(e) => url.set({ from: e.target.value || undefined })} />
          </label>
          <label className="date-filter">
            <span>{t('inspect.to')}</span>
            <input type="date" className="input input--sm" value={filters.to ?? ''} onChange={(e) => url.set({ to: e.target.value || undefined })} />
          </label>
          {filtered ? (
            <button type="button" className="link-btn" onClick={() => url.set(Object.fromEntries(FILTER_PARAMS.map((k) => [k, undefined])))}>
              {t('filter.clearAll')}
            </button>
          ) : null}
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="flag" title={t('complaint.none')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.complaints')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/complaints/${x.id}`)} />
            </div>
            <ComplaintCards className="show-phone" caption={t('nav.complaints')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.complaints')} />
          </>
        )}
      </Card>
      {creating ? <NewComplaintDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
