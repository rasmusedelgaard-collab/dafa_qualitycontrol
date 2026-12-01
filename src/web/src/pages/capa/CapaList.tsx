import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { CapaListItem, CapaQuery, Severity } from '../../api/types';
import { CAPA_STATUSES, SEVERITIES } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, ChipSelect, ClearFilters, FilterBar, EmptyState, ErrorState, Pager, Pill, SearchSelect, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { saveBlob } from '../../lib/format';
import { filtersDiffer, filtersSet } from '../../lib/urlFilters';
import { SEVERITY_TONE } from '../inspect/labels';
import { CapaCards } from './CapaCards';
import { NewCapaDialog } from './CapaDialogs';
import { CAPA_STATUS_TONE, NOT_CLOSED } from './labels';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/** The owner filter: "mine" (owner or an open action) or one person. */
const MINE = 'mine';

/** Manage › CAPA: the register with filters, CSV export and "New CAPA" for QC managers. */
export function CapaList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const { users, suppliers } = useLookups();
  const perms = permissions(me);
  // Links from My work and the dashboards open the register with filters (?mine=1, ?overdue=1, ?status=, ?site=, ?supplier=).
  // A search ("Show all" in global search, ?q=) looks in every status.
  const [params] = useSearchParams();
  const urlQ = params.get('q') ?? undefined;
  const [filters, setFilters] = useState<CapaQuery>(() => ({
    status: params.get('status') || (urlQ ? undefined : NOT_CLOSED),
    siteId: params.get('site') || undefined,
    supplierId: params.get('supplier') || undefined,
    mine: params.get('mine') === '1' || undefined,
    overdue: params.get('overdue') === '1' || undefined,
  }));
  const [q, setQ] = useState(urlQ ?? '');
  const [seenQ, setSeenQ] = useState(urlQ);
  if (seenQ !== urlQ) {
    setSeenQ(urlQ);
    setQ(urlQ ?? '');
    if (urlQ) setFilters((f) => ({ ...f, status: undefined }));
  }
  const [creating, setCreating] = useState(false);
  const search = useDebouncedValue(q.trim());
  const query: CapaQuery = { ...filters, q: search || undefined };
  const paging = usePaging('capas', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.capas('list', query, paging.page, paging.pageSize),
    queryFn: () => api.getCapas({ ...query, page: paging.page, pageSize: paging.pageSize }),
    enabled: perms.canSeeCapa,
  });
  const exportCsv = useMutation({ mutationFn: () => api.exportCapas(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const set = (patch: Partial<CapaQuery>) => setFilters((f) => ({ ...f, ...patch }));
  // Round 3, batch A: the default view is every CAPA that is not closed.
  const defaults: CapaQuery = { status: NOT_CLOSED };
  const clear = () => {
    setFilters(defaults);
    setQ('');
  };
  const all = t('inspect.all');
  const statusOpts = [{ value: NOT_CLOSED, label: t('capa.notClosed') }, ...CAPA_STATUSES.map((s) => ({ value: s, label: t(`capaStatus.${s}`) }))];
  const severityOpts = SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}`) }));
  const supplierOpts = suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.number }));
  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const owners = users.filter((u) => me.seesAllSites || u.siteIds.some((s) => me.siteIds.includes(s))).sort((a, b) => a.name.localeCompare(b.name));

  if (!perms.canSeeCapa) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="flag" title={t('nav.capa')} text={t('capa.noAccess')} />
        </Card>
      </div>
    );
  }

  const ownerValue = filters.mine ? MINE : filters.ownerId;
  const ownerOpts = [{ value: MINE, label: t('capa.mine') }, ...owners.map((u) => ({ value: u.id, label: u.name }))];
  const setOwner = (v: string) => set(v === MINE ? { mine: true, ownerId: undefined } : { mine: undefined, ownerId: v || undefined });
  const heading = (label: string, options: { value: string; label: string; hint?: string }[], value: string | undefined, onChange: (v: string) => void) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={onChange} />
  );
  const columns: Column<CapaListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'title', header: t('capa.titleField'), className: 'cell-wide', render: (x) => x.title },
    { key: 'status', header: t('inspect.status'), filter: heading(t('inspect.status'), statusOpts, filters.status, (v) => set({ status: v || undefined })), render: (x) => <Pill small tone={CAPA_STATUS_TONE[x.status]}>{t(`capaStatus.${x.status}` as MessageKey)}</Pill> },
    { key: 'severity', header: t('defect.severity'), filter: heading(t('defect.severity'), severityOpts, filters.severity, (v) => set({ severity: (v || undefined) as Severity | undefined })), render: (x) => <Pill small tone={SEVERITY_TONE[x.severity]}>{t(`severity.${x.severity}` as MessageKey)}</Pill> },
    { key: 'owner', header: t('capa.owner'), filter: heading(t('capa.owner'), ownerOpts, ownerValue, setOwner), render: (x) => x.ownerName },
    {
      key: 'due',
      header: t('capa.dueDate'),
      className: 'nowrap',
      render: (x) =>
        x.overdue ? (
          <span className="capa-overdue">
            {formatDate(x.dueDate)} · {t('capa.overdue')}
          </span>
        ) : (
          formatDate(x.dueDate)
        ),
    },
    { key: 'actions', header: t('capa.openActions'), className: 'num nowrap col-optional', render: (x) => (x.actionsTotal ? `${x.actionsOpen} / ${x.actionsTotal}` : '–') },
    { key: 'site', header: t('common.site'), filter: sites.length > 1 ? heading(t('common.site'), siteOpts, filters.siteId, (v) => set({ siteId: v || undefined })) : undefined, render: (x) => x.siteCode },
    {
      key: 'supplier',
      header: t('defect.supplier'),
      filter: heading(t('defect.supplier'), supplierOpts, filters.supplierId, (v) => set({ supplierId: v || undefined })),
      render: (x) =>
        x.supplierName ? (
          <span className="capa-supplier">
            {x.supplierName}
            {x.supplierEscalated ? (
              <Pill small tone="amber">
                {t('capa.escalatedShort')}
              </Pill>
            ) : null}
          </span>
        ) : (
          '–'
        ),
    },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__text">
          <h1 className="h1">{t('nav.capa')}</h1>
          <p className="secondary">{t('capa.intro')}</p>
        </div>
        {perms.canRaiseCapa ? (
          <Button icon="plus" size="md" onClick={() => setCreating(true)}>
            {t('capa.new')}
          </Button>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('capa.searchHint')} value={q} onChange={(e) => setQ(e.target.value)} />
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
          <ChipSelect
            allLabel={all}
            label={t('inspect.status')}
            options={statusOpts}
            value={filters.status}
            onChange={(v) => set({ status: v || undefined })}
          />
          <ChipSelect allLabel={all} label={t('defect.severity')} options={severityOpts} value={filters.severity} onChange={(v) => set({ severity: (v || undefined) as Severity | undefined })} />
          <ChipSelect
            allLabel={all}
            label={t('capa.owner')}
            options={ownerOpts}
            value={ownerValue}
            onChange={setOwner}
          />
          <ChipSelect allLabel={all} label={t('capa.dueDate')} options={[{ value: 'overdue', label: t('capa.overdue') }]} value={filters.overdue ? 'overdue' : undefined} onChange={(v) => set({ overdue: v === 'overdue' || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => set({ supplierId: v || undefined })} />
        </FilterBar>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="flag" title={t('capa.none')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.capa')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/capa/${x.id}`)} />
            </div>
            <CapaCards className="show-phone" caption={t('nav.capa')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.capa')} />
          </>
        )}
      </Card>
      {creating ? <NewCapaDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
