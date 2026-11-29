import { useDeferredValue, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { InspectionQuery, InspectionResult, InspectionSummary } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, ButtonLink, Card, ChipSelect, EmptyState, ErrorState, Pill, Segmented, SkeletonRows, Table, TextInput, useToast, type Column } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { saveBlob } from '../../lib/format';
import { RESULT_TONE, STATUS_TONE } from './labels';

type View = 'mine' | 'all';
const STATUSES = ['InProgress', 'Submitted', 'Returned', 'Approved'] as const;
const RESULTS: InspectionResult[] = ['Pass', 'ConditionalPass', 'Fail'];

/** Inspections table, shared by the register and Approvals. */
export function InspectionTable({ rows, caption }: { rows: InspectionSummary[]; caption: string }) {
  const t = useT();
  const text = useText();
  const navigate = useNavigate();
  const { inspectionTypes } = useLookups();
  const columns: Column<InspectionSummary>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'status', header: t('inspect.status'), render: (x) => <Pill tone={STATUS_TONE[x.status]}>{t(`status.${x.status}` as MessageKey)}</Pill> },
    { key: 'result', header: t('inspect.result'), render: (x) => (x.result === 'None' ? '–' : <Pill tone={RESULT_TONE[x.result]}>{t(`result.${x.result}` as MessageKey)}</Pill>) },
    { key: 'type', header: t('inspect.type'), render: (x) => text(inspectionTypes.find((y) => y.id === x.inspectionTypeId)?.name) || '–' },
    { key: 'order', header: t('inspect.order'), className: 'nowrap', render: (x) => x.orderNo || '–' },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') || '–' },
    { key: 'party', header: `${t('inspect.supplier')} / ${t('inspect.customer')}`, render: (x) => x.supplierName ?? x.customerName ?? '–' },
    { key: 'site', header: t('common.site'), render: (x) => x.siteCode },
    { key: 'defects', header: t('inspect.defects'), className: 'num', render: (x) => x.defectCount || '–' },
    { key: 'inspector', header: t('inspect.inspector'), render: (x) => x.inspectorName },
    { key: 'date', header: t('inspect.date'), className: 'nowrap', render: (x) => formatDate(x.submittedAt ?? x.createdAt) },
  ];
  return (
    <>
      <div className="hide-phone">
        <Table caption={caption} columns={columns} rows={rows} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/inspections/${x.id}`)} minWidth={1100} />
      </div>
      {/* Phone: one card per inspection instead of a wide table. */}
      <ul className="inspection-cards show-phone" aria-label={caption}>
        {rows.map((x) => (
          <li key={x.id}>
            <Link to={`/inspections/${x.id}`} className="inspection-card">
              <span className="inspection-card__top">
                <strong>{x.number}</strong>
                <Pill small tone={STATUS_TONE[x.status]}>
                  {t(`status.${x.status}` as MessageKey)}
                </Pill>
                {x.result !== 'None' ? (
                  <Pill small tone={RESULT_TONE[x.result]}>
                    {t(`result.${x.result}` as MessageKey)}
                  </Pill>
                ) : null}
              </span>
              <span>{[x.orderNo, [x.itemNo, x.itemName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</span>
              <span className="caption">
                {x.siteCode} · {text(inspectionTypes.find((y) => y.id === x.inspectionTypeId)?.name)} · {x.inspectorName} · {formatDate(x.submittedAt ?? x.createdAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Inspections: "My open" for inspectors, and the register with filters and CSV export. */
export function InspectionList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const text = useText();
  const toast = useToast();
  const sites = useSites();
  const { inspectionTypes } = useLookups();
  const perms = permissions(me);
  const [view, setView] = useState<View>(perms.canInspect ? 'mine' : 'all');
  const [filters, setFilters] = useState<InspectionQuery>({});
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const query: InspectionQuery = view === 'mine' ? { mine: true, status: 'InProgress,Returned', q: search || undefined } : { ...filters, q: search || undefined };
  const list = useQuery({ queryKey: qk.inspections('list', query), queryFn: () => api.getInspections({ ...query, pageSize: 100 }) });
  const exportCsv = useMutation({ mutationFn: () => api.exportInspections(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const set = (patch: Partial<InspectionQuery>) => setFilters((f) => ({ ...f, ...patch }));
  const all = t('inspect.all');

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
              onChange={setView}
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
          <div className="toolbar">
            {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={sites.map((s) => ({ value: s.id, label: s.code }))} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} /> : null}
            <ChipSelect allLabel={all} label={t('inspect.type')} options={inspectionTypes.map((x) => ({ value: x.id, label: text(x.name) }))} value={filters.inspectionTypeId} onChange={(v) => set({ inspectionTypeId: v || undefined })} />
            <ChipSelect allLabel={all} label={t('inspect.status')} options={STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))} value={filters.status} onChange={(v) => set({ status: v || undefined })} />
            <ChipSelect allLabel={all} label={t('inspect.result')} options={RESULTS.map((r) => ({ value: r, label: t(`result.${r}`) }))} value={filters.result} onChange={(v) => set({ result: (v || undefined) as InspectionResult | undefined })} />
            <label className="date-filter">
              <span>{t('inspect.from')}</span>
              <input type="date" className="input input--sm" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
            </label>
            <label className="date-filter">
              <span>{t('inspect.to')}</span>
              <input type="date" className="input input--sm" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
            </label>
          </div>
        ) : null}
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="clipboard" title={t('inspect.none')} />
        ) : (
          <>
            <InspectionTable caption={t('nav.inspections')} rows={list.data!.items} />
            {list.data!.total > list.data!.items.length ? <p className="caption">{t('inspect.showing', { n: list.data!.items.length, total: list.data!.total })}</p> : null}
          </>
        )}
      </Card>
    </div>
  );
}
