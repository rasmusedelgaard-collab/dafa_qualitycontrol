import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { COMPLAINT_STATUSES, SEVERITIES, type ComplaintListItem, type ComplaintQuery } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, ChipSelect, EmptyState, ErrorState, Pager, Pill, SearchSelect, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { saveBlob } from '../../lib/format';
import { SEVERITY_TONE } from '../inspect/labels';
import { NewComplaintDialog } from './ComplaintDialogs';
import { COMPLAINT_NOT_CLOSED, COMPLAINT_TONE } from './labels';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

const MINE = 'mine';
const OVERDUE = 'overdue';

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
function ComplaintCards({ rows, caption, className }: { rows: ComplaintListItem[]; caption: string; className?: string }) {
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
            <span className="capa-card__title">{x.customerName}</span>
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
  const [params] = useSearchParams();
  const [filters, setFilters] = useState<ComplaintQuery>(() => ({
    // From global search ("show all"): every status, so closed complaints are found too.
    status: params.get('status') || (params.get('q') ? undefined : COMPLAINT_NOT_CLOSED),
    siteId: params.get('site') || undefined,
    supplierId: params.get('supplier') || undefined,
    mine: params.get('mine') === '1' || undefined,
    overdue: params.get('overdue') === '1' || undefined,
  }));
  const [q, setQ] = useState(params.get('q') ?? '');
  const [creating, setCreating] = useState(false);
  const search = useDebouncedValue(q.trim());
  const query: ComplaintQuery = { ...filters, q: search || undefined };
  const paging = usePaging('complaints', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.complaints('list', query, paging.page, paging.pageSize),
    queryFn: () => api.getComplaints({ ...query, page: paging.page, pageSize: paging.pageSize }),
    enabled: perms.canSeeComplaints,
  });
  const exportCsv = useMutation({ mutationFn: () => api.exportComplaints(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const set = (patch: Partial<ComplaintQuery>) => setFilters((f) => ({ ...f, ...patch }));
  const all = t('inspect.all');
  const statusOpts = [{ value: COMPLAINT_NOT_CLOSED, label: t('ncr.notClosed') }, ...COMPLAINT_STATUSES.map((s) => ({ value: s, label: t(`complaint.status.${s}` as MessageKey) }))];
  const severityOpts = SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}` as MessageKey) }));
  const supplierOpts = suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.number }));
  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const defectOpts = defectCategories.flatMap((c) => c.types.filter((x) => x.isActive).map((x) => ({ value: x.id, label: text(x.name), hint: x.code })));
  const showOpts = [
    { value: MINE, label: t('complaint.mine') },
    { value: OVERDUE, label: t('capa.overdue') },
  ];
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
  const heading = (label: string, options: { value: string; label: string; hint?: string }[], value: string | undefined, onChange: (v: string) => void) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={onChange} />
  );
  const columns: Column<ComplaintListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'customer', header: t('complaint.customer'), className: 'cell-wide', render: (x) => x.customerName },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') || '–' },
    { key: 'status', header: t('inspect.status'), filter: heading(t('inspect.status'), statusOpts, filters.status, (v) => set({ status: v || undefined })), render: (x) => <ComplaintPills small c={{ ...x, severity: x.severity }} /> },
    { key: 'defect', header: t('defect.type'), className: 'col-optional', filter: heading(t('defect.type'), defectOpts, filters.defectTypeId, (v) => set({ defectTypeId: v || undefined })), render: (x) => defectName(x.defectTypeId) },
    { key: 'received', header: t('complaint.received'), className: 'nowrap', render: (x) => formatDate(x.receivedOn) },
    { key: 'due', header: t('complaint.responseDue'), className: 'nowrap', render: (x) => (x.status === 'Responded' || x.status === 'Closed' ? '–' : formatDate(x.responseDue)) },
    { key: 'owner', header: t('capa.owner'), className: 'col-optional', render: (x) => x.ownerName },
    { key: 'site', header: t('common.site'), filter: sites.length > 1 ? heading(t('common.site'), siteOpts, filters.siteId, (v) => set({ siteId: v || undefined })) : undefined, render: (x) => x.siteCode },
    { key: 'supplier', header: t('defect.supplier'), className: 'col-optional', filter: heading(t('defect.supplier'), supplierOpts, filters.supplierId, (v) => set({ supplierId: v || undefined })), render: (x) => x.supplierName ?? '–' },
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
          {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={siteOpts} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} /> : null}
          <ChipSelect allLabel={all} label={t('inspect.status')} options={statusOpts} value={filters.status} onChange={(v) => set({ status: v || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.severity')} options={severityOpts} value={filters.severity} onChange={(v) => set({ severity: (v || undefined) as ComplaintQuery['severity'] })} />
          <ChipSelect
            allLabel={all}
            label={t('complaint.show')}
            options={showOpts}
            value={filters.mine ? MINE : filters.overdue ? OVERDUE : undefined}
            onChange={(v) => set({ mine: v === MINE || undefined, overdue: v === OVERDUE || undefined })}
          />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => set({ supplierId: v || undefined })} />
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
