import { useDeferredValue, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { DefectListItem, DefectQuery, Disposition, Severity } from '../../api/types';
import { DISPOSITIONS, SEVERITIES } from '../../api/types';
import { permissions, qk, useApi, useMe, useSites } from '../../app/context';
import { Card, ChipSelect, EmptyState, ErrorState, Pill, SkeletonRows, Table, TextInput, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatMoney } from '../../lib/format';
import { formatNumber } from '../../lib/displayFormat';
import { SEVERITY_TONE, useDefectLabel } from '../inspect/labels';
import { NewCapaDialog } from '../capa/CapaDialogs';

/** Manage › Defects: every logged defect the user can see, with cost in DKK. */
export function DefectList() {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const sites = useSites();
  const [filters, setFilters] = useState<DefectQuery>({});
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const query: DefectQuery = { ...filters, q: search || undefined, pageSize: 200 };
  const list = useQuery({ queryKey: qk.inspections('defects', query), queryFn: () => api.getDefects(query) });
  const set = (patch: Partial<DefectQuery>) => setFilters((f) => ({ ...f, ...patch }));
  const label = useDefectLabel();
  const perms = permissions(useMe());
  const [raise, setRaise] = useState<DefectListItem | null>(null);
  // CAPAs raised from defects, to show a defect's CAPA instead of offering a second one. The raise
  // dialog checks the one defect again, so a CAPA outside this page of results is still found.
  const capas = useQuery({ queryKey: qk.capas('defects', filters.siteId), queryFn: () => api.getCapas({ siteId: filters.siteId, pageSize: 200 }), enabled: perms.canSeeCapa });
  const byDefect = new Map((capas.data?.items ?? []).filter((c) => c.defectId).map((c) => [c.defectId!, c]));

  const columns: Column<DefectListItem>[] = [
    { key: 'date', header: t('defect.date'), className: 'nowrap', render: (d) => formatDate(d.createdAt) },
    { key: 'inspection', header: t('defect.inspection'), className: 'nowrap', render: (d) => <strong>{d.inspectionNumber}</strong> },
    { key: 'site', header: t('common.site'), render: (d) => d.siteCode },
    { key: 'severity', header: t('defect.severity'), render: (d) => <Pill small tone={SEVERITY_TONE[d.severity]}>{t(`severity.${d.severity}` as MessageKey)}</Pill> },
    { key: 'defect', header: t('defect.description'), render: (d) => label(d) },
    { key: 'item', header: t('inspect.item'), render: (d) => [d.itemNo, d.itemName].filter(Boolean).join(' ') || '–' },
    { key: 'supplier', header: t('defect.supplier'), render: (d) => d.supplierName ?? '–' },
    { key: 'qty', header: t('defect.quantity'), className: 'num', render: (d) => formatNumber(d.quantity, 2) },
    { key: 'disposition', header: t('defect.disposition'), render: (d) => t(`disposition.${d.disposition}` as MessageKey) },
    { key: 'cost', header: 'DKK', className: 'num', render: (d) => (d.costDkk > 0 ? formatMoney(d.costDkk, '').trim() : '–') },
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
        {list.data ? <p className="secondary">{t('defect.summary', { n: list.data.total, qty: list.data.totalQuantity, cost: formatMoney(list.data.totalCostDkk, 'DKK') })}</p> : null}
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" aria-label={t('common.search')} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          {sites.length > 1 ? <ChipSelect allLabel={t('inspect.all')} label={t('common.site')} options={sites.map((s) => ({ value: s.id, label: s.code }))} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} /> : null}
          <ChipSelect allLabel={t('inspect.all')} label={t('defect.severity')} options={SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}`) }))} value={filters.severity} onChange={(v) => set({ severity: (v || undefined) as Severity | undefined })} />
          <ChipSelect allLabel={t('inspect.all')} label={t('defect.disposition')} options={DISPOSITIONS.map((x) => ({ value: x, label: t(`disposition.${x}`) }))} value={filters.disposition} onChange={(v) => set({ disposition: (v || undefined) as Disposition | undefined })} />
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="flag" title={t('defect.none')} />
        ) : (
          <Table caption={t('nav.defects')} columns={columns} rows={list.data!.items} rowKey={(d) => d.id} onRowClick={(d) => navigate(`/inspections/${d.inspectionId}`)} />
        )}
      </Card>
      {raise ? <NewCapaDialog defect={{ id: raise.id, siteId: raise.siteId, severity: raise.severity, label: label(raise), inspectionNumber: raise.inspectionNumber }} onClose={() => setRaise(null)} /> : null}
    </div>
  );
}
