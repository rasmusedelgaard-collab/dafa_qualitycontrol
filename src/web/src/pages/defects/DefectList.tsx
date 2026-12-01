import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { DateBasis, DefectListItem, DefectQuery, Disposition, Severity } from '../../api/types';
import { DISPOSITIONS, SEVERITIES } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Card, ChipSelect, ClearFilters, FilterBar, EmptyState, ErrorState, Pager, Pill, SearchSelect, SkeletonRows, Table, TextInput, usePaging, type Column } from '../../components';
import { useT, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatMoney } from '../../lib/format';
import { formatNumber } from '../../lib/displayFormat';
import { useUrlFilters, useUrlSearchText } from '../../lib/urlFilters';
import { SEVERITY_TONE, useDefectLabel } from '../inspect/labels';
import { NewCapaDialog } from '../capa/CapaDialogs';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/** Address parameters of the register's filters (also used by dashboard drill-downs). */
const FILTER_PARAMS = ['site', 'severity', 'disposition', 'dtype', 'category', 'supplier', 'itype', 'product', 'basis', 'from', 'to'] as const;

/**
 * Manage › Defects: every logged defect the user can see, with cost in DKK. The filters live in
 * the address, so a dashboard bar opens the defects it counts.
 */
export function DefectList() {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const sites = useSites();
  const text = useText();
  const { defectCategories, inspectionTypes, productTypes, suppliers } = useLookups();
  const url = useUrlFilters();
  const filters: DefectQuery = {
    siteId: url.get('site'),
    severity: url.get('severity') as Severity | undefined,
    disposition: url.get('disposition') as Disposition | undefined,
    defectTypeId: url.get('dtype'),
    defectCategoryId: url.get('category'),
    supplierId: url.get('supplier'),
    inspectionTypeId: url.get('itype'),
    productTypeId: url.get('product'),
    dateBasis: url.get('basis') === 'completed' ? 'completed' : undefined,
    from: url.get('from'),
    to: url.get('to'),
  };
  const [q, setQ] = useUrlSearchText(url.get('q'));
  const search = useDebouncedValue(q.trim());
  const query: DefectQuery = { ...filters, q: search || undefined };
  const paging = usePaging('defects', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.inspections('defects', query, paging.page, paging.pageSize),
    queryFn: () =>
      api.getDefects({
        ...query,
        page: paging.page,
        pageSize: paging.pageSize,
      }),
  });
  const all = t('inspect.all');
  const filtered = FILTER_PARAMS.some((k) => url.get(k));
  const typeOpts = defectCategories
    .filter((c) => !filters.defectCategoryId || c.id === filters.defectCategoryId)
    .flatMap((c) =>
      c.types.map((x) => ({
        value: x.id,
        label: text(x.name),
        hint: text(c.name),
      })),
    );
  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const severityOpts = SEVERITIES.map((s) => ({
    value: s,
    label: t(`severity.${s}`),
  }));
  const dispositionOpts = DISPOSITIONS.map((x) => ({
    value: x,
    label: t(`disposition.${x}`),
  }));
  const supplierOpts = suppliers.map((x) => ({
    value: x.id,
    label: x.name,
    hint: x.number,
  }));
  const heading = (label: string, param: string, options: { value: string; label: string; hint?: string }[], value: string | undefined) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={(v) => url.set({ [param]: v || undefined })} />
  );
  const label = useDefectLabel();
  const perms = permissions(useMe());
  const [raise, setRaise] = useState<DefectListItem | null>(null);
  // CAPAs raised from defects, to show a defect's CAPA instead of offering a second one. The raise
  // dialog checks the one defect again, so a CAPA outside this page of results is still found.
  const capas = useQuery({
    queryKey: qk.capas('defects', filters.siteId),
    queryFn: () => api.getCapas({ siteId: filters.siteId, pageSize: 200 }),
    enabled: perms.canSeeCapa,
  });
  const byDefect = new Map((capas.data?.items ?? []).filter((c) => c.defectId).map((c) => [c.defectId!, c]));

  const columns: Column<DefectListItem>[] = [
    {
      key: 'date',
      header: t('defect.date'),
      className: 'nowrap',
      render: (d) => formatDate(d.createdAt),
    },
    {
      key: 'inspection',
      header: t('defect.inspection'),
      className: 'nowrap',
      render: (d) => <strong>{d.inspectionNumber}</strong>,
    },
    {
      key: 'site',
      header: t('common.site'),
      className: 'col-optional',
      render: (d) => d.siteCode,
      filter: sites.length > 1 ? heading(t('common.site'), 'site', siteOpts, filters.siteId) : undefined,
    },
    {
      key: 'severity',
      header: t('defect.severity'),
      filter: heading(t('defect.severity'), 'severity', severityOpts, filters.severity),
      render: (d) => (
        <Pill small tone={SEVERITY_TONE[d.severity]}>
          {t(`severity.${d.severity}` as MessageKey)}
        </Pill>
      ),
    },
    {
      key: 'defect',
      header: t('defect.description'),
      className: 'cell-wide',
      label: t('defect.description'),
      filter: heading(t('defect.type'), 'dtype', typeOpts, filters.defectTypeId),
      render: (d) => {
        const item = [d.itemNo, d.itemName].filter(Boolean).join(' ');
        return (
          <span className="cell-stack">
            <span>{label(d)}</span>
            {item ? <span className="caption">{item}</span> : null}
          </span>
        );
      },
    },
    {
      key: 'supplier',
      header: t('defect.supplier'),
      filter: heading(t('defect.supplier'), 'supplier', supplierOpts, filters.supplierId),
      render: (d) => d.supplierName ?? '–',
    },
    {
      key: 'qty',
      header: t('defect.quantity'),
      className: 'num',
      render: (d) => formatNumber(d.quantity, 2),
    },
    {
      key: 'disposition',
      header: t('defect.disposition'),
      filter: heading(t('defect.disposition'), 'disposition', dispositionOpts, filters.disposition),
      render: (d) => t(`disposition.${d.disposition}` as MessageKey),
    },
    {
      key: 'cost',
      header: 'DKK',
      className: 'num',
      render: (d) => (d.costDkk > 0 ? formatMoney(d.costDkk, '').trim() : '–'),
    },
    ...(perms.canSeeCapa
      ? [
          {
            key: 'capa',
            header: t('nav.capa'),
            className: 'nowrap',
            render: (d: DefectListItem) => {
              const capa = byDefect.get(d.id);
              if (capa) {
                return (
                  <Link to={`/capa/${capa.id}`} className="link-btn" onClick={(e) => e.stopPropagation()}>
                    {capa.number}
                  </Link>
                );
              }
              return perms.canRaiseCapa && capas.isSuccess ? (
                <button
                  type="button"
                  className="link-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRaise(d);
                  }}
                >
                  {t('capa.raise')}
                </button>
              ) : (
                '–'
              );
            },
          },
        ]
      : []),
  ];

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.defects')}</h1>
        {list.data ? (
          <p className="secondary">
            {t('defect.summary', {
              n: list.data.total,
              qty: list.data.totalQuantity,
              cost: formatMoney(list.data.totalCostDkk, 'DKK'),
            })}
          </p>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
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
          <ChipSelect allLabel={all} label={t('defect.severity')} options={severityOpts} value={filters.severity} onChange={(v) => url.set({ severity: v || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.disposition')} options={dispositionOpts} value={filters.disposition} onChange={(v) => url.set({ disposition: v || undefined })} />
          <ChipSelect
            allLabel={all}
            label={t('defect.category')}
            options={defectCategories.map((c) => ({
              value: c.id,
              label: text(c.name),
            }))}
            value={filters.defectCategoryId}
            onChange={(v) => url.set({ category: v || undefined, dtype: undefined })}
          />
          <ChipSelect allLabel={all} label={t('defect.type')} options={typeOpts} value={filters.defectTypeId} onChange={(v) => url.set({ dtype: v || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => url.set({ supplier: v || undefined })} />
          <ChipSelect
            allLabel={all}
            label={t('inspect.type')}
            options={inspectionTypes.map((x) => ({
              value: x.id,
              label: text(x.name),
            }))}
            value={filters.inspectionTypeId}
            onChange={(v) => url.set({ itype: v || undefined })}
          />
          <ChipSelect
            allLabel={all}
            label={t('dash.productType')}
            options={productTypes.map((x) => ({
              value: x.id,
              label: text(x.name),
            }))}
            value={filters.productTypeId}
            onChange={(v) => url.set({ product: v || undefined })}
          />
          <ChipSelect
            allLabel={t('filter.logged')}
            label={t('filter.dates')}
            options={[
              {
                value: 'completed' satisfies DateBasis,
                label: t('filter.completed'),
              },
            ]}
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
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="flag" title={t('defect.none')} />
        ) : (
          <>
            <Table caption={t('nav.defects')} columns={columns} rows={list.data!.items} rowKey={(d) => d.id} onRowClick={(d) => navigate(`/inspections/${d.inspectionId}`)} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.defects')} />
          </>
        )}
      </Card>
      {raise ? (
        <NewCapaDialog
          defect={{
            id: raise.id,
            siteId: raise.siteId,
            severity: raise.severity,
            label: label(raise),
            inspectionNumber: raise.inspectionNumber,
          }}
          onClose={() => setRaise(null)}
        />
      ) : null}
    </div>
  );
}
