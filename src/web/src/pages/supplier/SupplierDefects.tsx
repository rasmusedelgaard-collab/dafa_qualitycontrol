import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { Severity, SupplierDefect } from '../../api/types';
import { SEVERITIES } from '../../api/types';
import { qk, useApi } from '../../app/context';
import { Card, ChipSelect, EmptyState, ErrorState, Pager, Pill, SkeletonRows, Table, TextInput, usePaging, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { SEVERITY_TONE } from '../inspect/labels';
import { formatNumber } from '../../lib/displayFormat';
import { useUrlSearchText } from '../../lib/urlFilters';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

const describe = (d: SupplierDefect) => (d.defectTypeName && d.defectTypeName !== d.description ? `${d.defectTypeName}: ${d.description}` : d.description);

/** Defects on the supplier's deliveries, from the inspections DAFA shared (no costs). */
export function SupplierDefectList() {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useUrlSearchText(params.get('q') ?? undefined);
  const [severity, setSeverity] = useState<Severity | ''>('');
  const search = useDebouncedValue(q.trim());
  const filters = { q: search || undefined, severity: severity || undefined };
  const paging = usePaging('supplier-defects', JSON.stringify(filters));
  const query = { ...filters, page: paging.page, pageSize: paging.pageSize };
  const list = useQuery({ queryKey: qk.supplier('defects', query), queryFn: () => api.getSupplierDefects(query) });
  const columns: Column<SupplierDefect>[] = [
    { key: 'date', header: t('defect.date'), className: 'nowrap', render: (d) => formatDate(d.createdAt) },
    { key: 'severity', header: t('defect.severity'), render: (d) => <Pill tone={SEVERITY_TONE[d.severity]}>{t(`severity.${d.severity}` as MessageKey)}</Pill> },
    { key: 'description', header: t('defect.description'), className: 'cell-wide', render: describe },
    { key: 'qty', header: t('defect.quantity'), className: 'num', render: (d) => formatNumber(d.quantity, 2) },
    { key: 'disposition', header: t('defect.disposition'), render: (d) => t(`disposition.${d.disposition}` as MessageKey) },
    { key: 'item', header: t('inspect.item'), render: (d) => [d.itemNo, d.itemName].filter(Boolean).join(' ') || '–' },
    { key: 'inspection', header: t('defect.inspection'), className: 'nowrap', render: (d) => d.inspectionNumber },
  ];

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.defects')}</h1>
        <p className="secondary">{t('portal.defectsIntro')}</p>
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <ChipSelect allLabel={t('inspect.all')} label={t('defect.severity')} options={SEVERITIES.map((s) => ({ value: s, label: t(`severity.${s}` as MessageKey) }))} value={severity} onChange={(v) => setSeverity(v as Severity | '')} />
        </div>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="flag" title={t('portal.defectsNone')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.defects')} columns={columns} rows={list.data!.items} rowKey={(d) => d.id} onRowClick={(d) => navigate(`/inspections/${d.inspectionId}`)} />
            </div>
            <ul className="inspection-cards show-phone" aria-label={t('nav.defects')}>
              {list.data!.items.map((d) => (
                <li key={d.id}>
                  <Link to={`/inspections/${d.inspectionId}`} className="inspection-card">
                    <span className="inspection-card__top">
                      <Pill small tone={SEVERITY_TONE[d.severity]}>
                        {t(`severity.${d.severity}` as MessageKey)}
                      </Pill>
                      <strong>
                        {t('defect.quantity')}: {formatNumber(d.quantity, 2)}
                      </strong>
                    </span>
                    <span>{describe(d)}</span>
                    <span className="caption">
                      {[d.inspectionNumber, [d.itemNo, d.itemName].filter(Boolean).join(' '), t(`disposition.${d.disposition}` as MessageKey), formatDate(d.createdAt)].filter(Boolean).join(' · ')}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <Pager total={list.data!.total} paging={paging} label={t('nav.defects')} />
          </>
        )}
      </Card>
    </div>
  );
}
