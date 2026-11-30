import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { NcrListItem, NcrQuery } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, ChipSelect, ClearFilters, EmptyState, ErrorState, Pager, SearchSelect, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { saveBlob } from '../../lib/format';
import { filtersDiffer } from '../../lib/urlFilters';
import { NewNcrDialog } from './FlowDialogs';
import { NCR_DISPOSITIONS, NCR_NOT_CLOSED, NCR_STATUSES } from './labels';
import { NcrCards, NcrPills } from './NcrCards';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

const MINE = 'mine';

/** Manage › NCR: material on hold, its review and disposition, with filters and CSV. */
export function NcrList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const { suppliers } = useLookups();
  const perms = permissions(me);
  const [params] = useSearchParams();
  const [filters, setFilters] = useState<NcrQuery>(() => ({
    status: params.get('status') || NCR_NOT_CLOSED,
    siteId: params.get('site') || undefined,
    supplierId: params.get('supplier') || undefined,
    reviewByMe: params.get('review') === '1' || undefined,
  }));
  const [q, setQ] = useState(params.get('q') ?? '');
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
  const set = (patch: Partial<NcrQuery>) => setFilters((f) => ({ ...f, ...patch }));
  // Round 3, batch A: the default view is every NCR that is not closed.
  const defaults: NcrQuery = { status: NCR_NOT_CLOSED };
  const clear = () => {
    setFilters(defaults);
    setQ('');
  };
  const all = t('inspect.all');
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
  const heading = (label: string, options: { value: string; label: string; hint?: string }[], value: string | undefined, onChange: (v: string) => void) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={onChange} />
  );
  const columns: Column<NcrListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') },
    { key: 'status', header: t('inspect.status'), filter: heading(t('inspect.status'), statusOpts, filters.status, (v) => set({ status: v || undefined })), render: (x) => <NcrPills small ncr={{ status: x.status, disposition: null, waitingForMe: x.waitingForMe }} /> },
    { key: 'disposition', header: t('ncr.disposition'), filter: heading(t('ncr.disposition'), dispositionOpts, filters.disposition, (v) => set({ disposition: v || undefined })), render: (x) => (x.disposition ? t(`disposition.${x.disposition}` as MessageKey) : '–') },
    { key: 'qty', header: t('ncr.quantityHeld'), className: 'num nowrap', render: (x) => `${formatNumber(x.quantity, 2)} ${x.unit}` },
    { key: 'location', header: t('ncr.location'), className: 'col-optional', render: (x) => x.location },
    { key: 'held', header: t('ncr.heldSince'), className: 'nowrap', render: (x) => `${formatDate(x.heldSince)} · ${t('ncr.daysHeld', { n: x.daysHeld })}` },
    { key: 'review', header: t('ncr.review'), className: 'nowrap col-optional', render: (x) => (x.reviewers ? `${x.recommendations} / ${x.reviewers}` : '–') },
    { key: 'site', header: t('common.site'), filter: sites.length > 1 ? heading(t('common.site'), siteOpts, filters.siteId, (v) => set({ siteId: v || undefined })) : undefined, render: (x) => x.siteCode },
    { key: 'supplier', header: t('defect.supplier'), filter: heading(t('defect.supplier'), supplierOpts, filters.supplierId, (v) => set({ supplierId: v || undefined })), render: (x) => x.supplierName ?? '–' },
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
        <div className="toolbar">
          {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={siteOpts} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} /> : null}
          <ChipSelect allLabel={all} label={t('inspect.status')} options={statusOpts} value={filters.status} onChange={(v) => set({ status: v || undefined })} />
          <ChipSelect allLabel={all} label={t('ncr.disposition')} options={dispositionOpts} value={filters.disposition} onChange={(v) => set({ disposition: v || undefined })} />
          <ChipSelect allLabel={all} label={t('ncr.review')} options={reviewOpts} value={filters.reviewByMe ? MINE : undefined} onChange={(v) => set({ reviewByMe: v === MINE || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => set({ supplierId: v || undefined })} />
          <ClearFilters active={q.trim() !== '' || filtersDiffer(filters, defaults)} onClear={clear} />
        </div>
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
