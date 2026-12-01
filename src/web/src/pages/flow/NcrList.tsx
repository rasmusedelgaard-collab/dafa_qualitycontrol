import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { NcrListItem, NcrQuery } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, ChipSelect, ClearFilters, FilterBar, EmptyState, ErrorState, Pager, SearchSelect, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { saveBlob } from '../../lib/format';
import { NewNcrDialog } from './FlowDialogs';
import { NCR_DISPOSITIONS, NCR_NOT_CLOSED, NCR_STATUSES } from './labels';
import { NcrCards, NcrPills } from './NcrCards';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { useUrlFilters, useUrlSearchText } from '../../lib/urlFilters';

const MINE = 'mine';

/** Address parameters of the register's filters (also used by dashboard drill-downs). */
const FILTER_PARAMS = ['site', 'status', 'supplier', 'disposition', 'review', 'dtype', 'item', 'from', 'to'] as const;

/** Manage › NCR: material on hold, its review and disposition, with filters and CSV. */
export function NcrList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const text = useText();
  const { suppliers, defectCategories } = useLookups();
  const perms = permissions(me);
  const url = useUrlFilters();
  // Not closed unless the address says otherwise ("all", a status, or a dashboard drill-down with a period).
  const status = url.get('status');
  const filters: NcrQuery = {
    status: status === 'all' ? undefined : (status ?? (url.get('from') ? undefined : NCR_NOT_CLOSED)),
    siteId: url.get('site'),
    supplierId: url.get('supplier'),
    disposition: url.get('disposition'),
    reviewByMe: url.get('review') === '1' || undefined,
    defectTypeId: url.get('dtype'),
    itemNo: url.get('item'),
    from: url.get('from'),
    to: url.get('to'),
  };
  const [q, setQ] = useUrlSearchText(url.get('q'));
  const [creating, setCreating] = useState(false);
  const search = useDebouncedValue(q.trim());
  const query: NcrQuery = { ...filters, q: search || undefined };
  const paging = usePaging('ncrs', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.ncrs('list', query, paging.page, paging.pageSize),
    queryFn: () => api.getNcrs({ ...query, page: paging.page, pageSize: paging.pageSize }),
    enabled: perms.canSeeNcr,
  });
  const exportCsv = useMutation({ mutationFn: () => api.exportNcrs(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const all = t('inspect.all');
  const filtered = FILTER_PARAMS.some((k) => url.get(k));
  const setStatus = (v: string) => url.set({ status: v || 'all' });
  const typeOpts = defectCategories.flatMap((c) => c.types.map((x) => ({ value: x.id, label: text(x.name), hint: text(c.name) })));
  const statusOpts = [{ value: NCR_NOT_CLOSED, label: t('ncr.notClosed') }, ...NCR_STATUSES.map((s) => ({ value: s, label: t(`ncr.status.${s}` as MessageKey) }))];
  const dispositionOpts = NCR_DISPOSITIONS.map((d) => ({ value: d, label: t(`disposition.${d}` as MessageKey) }));
  const supplierOpts = suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.number }));
  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const reviewOpts = [{ value: MINE, label: t('ncr.waitingForMe') }];

  if (!perms.canSeeNcr) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="flag" title={t('nav.ncr')} text={t('ncr.noAccess')} />
        </Card>
      </div>
    );
  }
  const heading = (label: string, param: string, options: { value: string; label: string; hint?: string }[], value: string | undefined) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={(v) => url.set({ [param]: v || (param === 'status' ? 'all' : undefined) })} />
  );
  const columns: Column<NcrListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') },
    { key: 'status', header: t('inspect.status'), filter: heading(t('inspect.status'), 'status', statusOpts, filters.status), render: (x) => <NcrPills small ncr={{ status: x.status, disposition: null, waitingForMe: x.waitingForMe }} /> },
    { key: 'disposition', header: t('ncr.disposition'), filter: heading(t('ncr.disposition'), 'disposition', dispositionOpts, filters.disposition), render: (x) => (x.disposition ? t(`disposition.${x.disposition}` as MessageKey) : '–') },
    { key: 'qty', header: t('ncr.quantityHeld'), className: 'num nowrap', render: (x) => `${formatNumber(x.quantity, 2)} ${x.unit}` },
    { key: 'location', header: t('ncr.location'), className: 'col-optional', render: (x) => x.location },
    { key: 'held', header: t('ncr.heldSince'), className: 'nowrap', render: (x) => `${formatDate(x.heldSince)} · ${t('ncr.daysHeld', { n: x.daysHeld })}` },
    { key: 'review', header: t('ncr.review'), className: 'nowrap col-optional', render: (x) => (x.reviewers ? `${x.recommendations} / ${x.reviewers}` : '–') },
    { key: 'site', header: t('common.site'), filter: sites.length > 1 ? heading(t('common.site'), 'site', siteOpts, filters.siteId) : undefined, render: (x) => x.siteCode },
    { key: 'supplier', header: t('defect.supplier'), filter: heading(t('defect.supplier'), 'supplier', supplierOpts, filters.supplierId), render: (x) => x.supplierName ?? '–' },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__text">
          <h1 className="h1">{t('nav.ncr')}</h1>
          <p className="secondary">{t('ncr.intro')}</p>
        </div>
        {perms.canRaiseNcr ? (
          <Button icon="plus" size="md" onClick={() => setCreating(true)}>
            {t('ncr.new')}
          </Button>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('ncr.searchHint')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button variant="secondary" size="md" icon="download" loading={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
            {t('inspect.export')}
          </Button>
        </div>
        <FilterBar
          active={FILTER_PARAMS.filter((k) => url.get(k)).length}
          aside={
            <ClearFilters
              active={filtered || q.trim() !== ''}
              onClear={() => {
                setQ('');
                url.set({ ...Object.fromEntries(FILTER_PARAMS.map((k) => [k, undefined])), q: undefined });
              }}
            />
          }
        >
          {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={siteOpts} value={filters.siteId} onChange={(v) => url.set({ site: v || undefined })} /> : null}
          <ChipSelect allLabel={all} label={t('inspect.status')} options={statusOpts} value={filters.status} onChange={setStatus} />
          <ChipSelect allLabel={all} label={t('ncr.disposition')} options={dispositionOpts} value={filters.disposition} onChange={(v) => url.set({ disposition: v || undefined })} />
          <ChipSelect allLabel={all} label={t('ncr.review')} options={reviewOpts} value={filters.reviewByMe ? MINE : undefined} onChange={(v) => url.set({ review: v === MINE ? '1' : undefined })} />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => url.set({ supplier: v || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.type')} options={typeOpts} value={filters.defectTypeId} onChange={(v) => url.set({ dtype: v || undefined })} />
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
        </FilterBar>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="flag" title={t('ncr.none')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.ncr')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/ncr/${x.id}`)} />
            </div>
            <NcrCards className="show-phone" caption={t('nav.ncr')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.ncr')} />
          </>
        )}
      </Card>
      {creating ? <NewNcrDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
