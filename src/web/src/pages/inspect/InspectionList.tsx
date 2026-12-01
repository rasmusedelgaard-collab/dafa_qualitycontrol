import { type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { DateBasis, InspectionQuery, InspectionResult, InspectionSummary } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, ButtonLink, Card, ChipSelect, ClearFilters, EmptyState, FilterBar, ErrorState, Pager, Pill, SearchSelect, Segmented, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { saveBlob } from '../../lib/format';
import { useUrlFilters, useUrlSearchText } from '../../lib/urlFilters';
import { InspectionCards } from './InspectionCards';
import { RESULT_TONE, STATUS_TONE } from './labels';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

type View = 'mine' | 'all';
const STATUSES = ['InProgress', 'Submitted', 'SecondApproval', 'Returned', 'Approved', 'Closed'] as const;
/** Address parameters of the register's filters (also used by dashboard drill-downs). */
const FILTER_PARAMS = ['site', 'type', 'status', 'result', 'supplier', 'product', 'inspector', 'basis', 'from', 'to', 'reinspection'] as const;
const KINDS = ['only', 'exclude'] as const;
const RESULTS: InspectionResult[] = ['Pass', 'ConditionalPass', 'Fail'];

/** Inspections table, shared by the register and Approvals. `filters` puts filters in headings. */
export function InspectionTable({ rows, caption, filters }: { rows: InspectionSummary[]; caption: string; filters?: Partial<Record<string, ReactNode>> }) {
  const t = useT();
  const text = useText();
  const navigate = useNavigate();
  const { inspectionTypes } = useLookups();
  const base: Column<InspectionSummary>[] = [
    {
      key: 'number',
      header: t('inspect.number'),
      render: (x) => (
        <span className="cell-stack">
          <strong className="nowrap">{x.number}</strong>
          {/* Release 4 (P01): a re-inspection names its original. */}
          {x.originalNumber ? <span className="caption">{t('reinspect.of', { number: x.originalNumber })}</span> : null}
        </span>
      ),
    },
    { key: 'status', header: t('inspect.status'), render: (x) => <Pill small tone={STATUS_TONE[x.status]}>{t(`status.${x.status}` as MessageKey)}</Pill> },
    {
      key: 'result',
      header: t('inspect.result'),
      render: (x) => (
        <>
          {x.result === 'None' ? '–' : <Pill small tone={RESULT_TONE[x.result]}>{t(`result.${x.result}` as MessageKey)}</Pill>}
          {/* Release 4 (P13): the score of a checklist that scores. */}
          {x.score !== null && x.score !== undefined ? <span className="caption cell-score">{t('list.score')} {formatNumber(x.score, 1)} %</span> : null}
        </>
      ),
    },
    { key: 'type', header: t('inspect.type'), render: (x) => text(inspectionTypes.find((y) => y.id === x.inspectionTypeId)?.name) || '–' },
    {
      key: 'item',
      header: `${t('inspect.order')} / ${t('inspect.item')}`,
      className: 'cell-wide',
      render: (x) => (
        <span className="cell-stack">
          <span className="nowrap">{x.orderNo || '–'}</span>
          <span className="caption">{[x.itemNo, x.itemName].filter(Boolean).join(' ') || '–'}</span>
        </span>
      ),
    },
    { key: 'party', header: `${t('inspect.supplier')} / ${t('inspect.customer')}`, render: (x) => x.supplierName ?? x.customerName ?? '–' },
    { key: 'site', header: t('common.site'), render: (x) => x.siteCode },
    { key: 'defects', header: t('inspect.defects'), className: 'num col-optional', render: (x) => x.defectCount || '–' },
    { key: 'inspector', header: t('inspect.inspector'), className: 'col-optional', render: (x) => x.inspectorName },
    { key: 'date', header: t('inspect.date'), className: 'nowrap', render: (x) => formatDate(x.submittedAt ?? x.createdAt) },
  ];
  const columns = base.map((c) => (filters?.[c.key] ? { ...c, filter: filters[c.key] } : c));
  return (
    <>
      <div className="hide-phone">
        <Table caption={caption} columns={columns} rows={rows} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/inspections/${x.id}`)} />
      </div>
      {/* Phone: one card per inspection instead of a wide table. */}
      <InspectionCards className="show-phone" caption={caption} rows={rows} />
    </>
  );
}

/**
 * Inspections: "My open" for inspectors, and the register with filters and CSV export. The
 * filters live in the address, so dashboard figures open the inspections they count.
 */
export function InspectionList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const text = useText();
  const toast = useToast();
  const sites = useSites();
  const { inspectionTypes, productTypes, suppliers, users } = useLookups();
  const perms = permissions(me);
  const url = useUrlFilters();
  const filtered = FILTER_PARAMS.some((k) => url.get(k));
  const view: View = perms.canInspect ? ((url.get('view') as View | undefined) ?? (filtered ? 'all' : 'mine')) : 'all';
  const [q, setQ] = useUrlSearchText(url.get('q'));
  const search = useDebouncedValue(q.trim());
  const filters: InspectionQuery = {
    siteId: url.get('site'),
    inspectionTypeId: url.get('type'),
    status: url.get('status'),
    result: url.get('result') as InspectionResult | undefined,
    supplierId: url.get('supplier'),
    productTypeId: url.get('product'),
    inspectorId: url.get('inspector'),
    dateBasis: url.get('basis') === 'completed' ? 'completed' : undefined,
    from: url.get('from'),
    to: url.get('to'),
    reinspection: KINDS.find((k) => k === url.get('reinspection')),
  };
  const query: InspectionQuery = view === 'mine' ? { mine: true, status: 'InProgress,Returned', q: search || undefined } : { ...filters, q: search || undefined };
  const paging = usePaging('inspections', JSON.stringify(query));
  const list = useQuery({ queryKey: qk.inspections('list', { ...query, page: paging.page, pageSize: paging.pageSize }), queryFn: () => api.getInspections({ ...query, page: paging.page, pageSize: paging.pageSize }) });
  const exportCsv = useMutation({ mutationFn: () => api.exportInspections(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const all = t('inspect.all');
  const statuses = filters.status?.split(',').filter(Boolean);
  const inspectors = users.filter((u) => u.roles.includes('Inspector') && (me.seesAllSites || u.siteIds.some((s) => me.siteIds.includes(s)))).sort((a, b) => a.name.localeCompare(b.name));

  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const typeOpts = inspectionTypes.map((x) => ({ value: x.id, label: text(x.name) }));
  const statusOpts = STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }));
  const resultOpts = RESULTS.map((r) => ({ value: r, label: t(`result.${r}`) }));
  const heading = (label: string, param: string, options: { value: string; label: string }[], value: string | string[] | undefined) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={(v) => url.set({ [param]: v || undefined, view: undefined })} />
  );
  const headingFilters =
    view === 'all'
      ? {
          status: heading(t('inspect.status'), 'status', statusOpts, statuses),
          result: heading(t('inspect.result'), 'result', resultOpts, filters.result),
          type: heading(t('inspect.type'), 'type', typeOpts, filters.inspectionTypeId),
          ...(sites.length > 1 ? { site: heading(t('common.site'), 'site', siteOpts, filters.siteId) } : {}),
          inspector: heading(t('inspect.inspector'), 'inspector', inspectors.map((u) => ({ value: u.id, label: u.name })), filters.inspectorId),
        }
      : undefined;
  const data = list.data;

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="h1">{t('nav.inspections')}</h1>
        {perms.canInspect ? (
          <ButtonLink to="/inspect/new" icon="plus" size="md">
            {t('nav.newInspection')}
          </ButtonLink>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          {perms.canInspect ? (
            <Segmented<View>
              ariaLabel={t('nav.inspections')}
              options={[
                { value: 'mine', label: t('inspect.myOpen') },
                { value: 'all', label: t('inspect.all') },
              ]}
              value={view}
              onChange={(v) => url.set({ view: v })}
            />
          ) : null}
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          {view === 'all' ? (
            <Button variant="secondary" size="md" icon="download" loading={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
              {t('inspect.export')}
            </Button>
          ) : null}
        </div>
        {view === 'all' ? (
          <FilterBar
            active={FILTER_PARAMS.filter((k) => url.get(k)).length}
            aside={
              <ClearFilters
                active={filtered || q.trim() !== ''}
                onClear={() => {
                  setQ('');
                  // Stay on "All" (without filters an inspector would otherwise land on "My open").
                  url.set({ ...Object.fromEntries(FILTER_PARAMS.map((k) => [k, undefined])), q: undefined, view: perms.canInspect ? 'all' : undefined });
                }}
              />
            }
          >
            {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={siteOpts} value={filters.siteId} onChange={(v) => url.set({ site: v || undefined })} /> : null}
            <ChipSelect allLabel={all} label={t('inspect.type')} options={typeOpts} value={filters.inspectionTypeId} onChange={(v) => url.set({ type: v || undefined })} />
            <ChipSelect allLabel={all} label={t('inspect.status')} options={statusOpts} value={statuses} onChange={(v) => url.set({ status: v || undefined })} />
            <ChipSelect allLabel={all} label={t('inspect.result')} options={resultOpts} value={filters.result} onChange={(v) => url.set({ result: v || undefined })} />
            <ChipSelect
              allLabel={all}
              label={t('reinspect.kind')}
              options={[
                { value: 'only', label: t('reinspect.only') },
                { value: 'exclude', label: t('reinspect.exclude') },
              ]}
              value={filters.reinspection}
              onChange={(v) => url.set({ reinspection: v || undefined })}
            />
            <ChipSelect allLabel={all} label={t('inspect.supplier')} options={suppliers.map((x) => ({ value: x.id, label: x.name, hint: x.number }))} value={filters.supplierId} onChange={(v) => url.set({ supplier: v || undefined })} />
            <ChipSelect allLabel={all} label={t('dash.productType')} options={productTypes.map((x) => ({ value: x.id, label: text(x.name) }))} value={filters.productTypeId} onChange={(v) => url.set({ product: v || undefined })} />
            <ChipSelect allLabel={all} label={t('inspect.inspector')} options={inspectors.map((u) => ({ value: u.id, label: u.name }))} value={filters.inspectorId} onChange={(v) => url.set({ inspector: v || undefined })} />
            <ChipSelect
              allLabel={t('filter.started')}
              label={t('filter.dates')}
              options={[{ value: 'completed' satisfies DateBasis, label: t('filter.completed') }]}
              value={filters.dateBasis}
              onChange={(v) => url.set({ basis: v || undefined })}
            />
            <label className="date-filter">
              <span>{t('inspect.from')}</span>
              <input type="date" className="input input--sm" value={filters.from ?? ''} onChange={(e) => url.set({ from: e.target.value || undefined })} />
            </label>
            <label className="date-filter">
              <span>{t('inspect.to')}</span>
              <input type="date" className="input input--sm" value={filters.to ?? ''} onChange={(e) => url.set({ to: e.target.value || undefined })} />
            </label>
          </FilterBar>
        ) : null}
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : !data || data.items.length === 0 ? (
          <EmptyState icon="clipboard" title={t('inspect.none')} />
        ) : (
          <>
            <InspectionTable caption={t('nav.inspections')} rows={data.items} filters={headingFilters} />
            <Pager total={data.total} paging={paging} label={t('nav.inspections')} />
          </>
        )}
      </Card>
    </div>
  );
}
