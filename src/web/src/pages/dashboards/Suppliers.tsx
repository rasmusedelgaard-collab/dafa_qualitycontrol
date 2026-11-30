import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { SupplierScore } from '../../api/types';
import { permissions, useApi, useMe } from '../../app/context';
import { Card, ChipSelect, EmptyState, ErrorState, Pager, Pill, SkeletonRows, Table, useTableView, type Column } from '../../components';
import { useI18n } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { formatMoney } from '../../lib/format';
import { dec, pct, RATING_TONE, sortSuppliers, useDashboardFilters, useRatingHint } from './dashboardUtils';
import { DashboardHead } from './shared';

/** Release 4 (P15): accepted of reviewed self-inspections, and how many failed at incoming inspection anyway. */
export function SelfScore({ score }: { score: Pick<SupplierScore, 'selfInspections'> }) {
  const { t } = useI18n();
  const x = score.selfInspections;
  if (!x || x.reviewed === 0) return <span className="secondary">–</span>;
  return (
    <span className="sup-self" title={t('self.scoreHint')}>
      {x.accepted}/{x.reviewed}
      {x.disagreements > 0 ? <span className="sup-critical"> · {t('self.disagreements', { n: x.disagreements })}</span> : null}
    </span>
  );
}

/** The rating as a pill with the score, or a dash without inspections. */
export function RatingPill({ score }: { score: Pick<SupplierScore, 'rating' | 'score'> }) {
  const { t } = useI18n();
  if (!score.rating || score.score === null) return <span className="secondary">–</span>;
  return (
    <span className="sup-rating">
      <Pill small tone={RATING_TONE[score.rating]}>
        <span aria-label={t('sup.ratingLabel', { rating: score.rating })}>{score.rating}</span>
      </Pill>
      <span className="num">{formatNumber(score.score, 1)}</span>
    </span>
  );
}

/** Manage › Suppliers: the scorecard (T18). Worst score first. */
export function Suppliers() {
  const api = useApi();
  const me = useMe();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const hint = useRatingHint();
  const { query } = useDashboardFilters();
  const [sort, setSort] = useState('score');
  const allowed = permissions(me).canSeeDashboards;
  const card = useQuery({ queryKey: ['dashboards', 'suppliers', query], queryFn: () => api.getSupplierScorecard(query), enabled: allowed, placeholderData: keepPreviousData });

  const d = card.data;
  const cur = d?.currency ?? 'DKK';
  const href = (s: SupplierScore) => `/suppliers/${s.supplierId}${location.search}`;
  const sorted = d ? sortSuppliers(d.suppliers, sort) : [];
  // Sorting stays with sortSuppliers (ties by name); the view adds the heading filters and pages.
  const view = useTableView<SupplierScore>(
    sorted,
    [
      { key: 'name', filter: (s) => ({ value: s.supplierId, label: s.name }) },
      { key: 'rating', filter: (s) => (s.rating ? { value: s.rating, label: s.rating } : { value: '-', label: '–' }) },
      { key: 'capas', filter: (s) => (s.overdueCapas > 0 ? { value: 'overdue', label: t('capa.overdue') } : null) },
    ],
    { tableId: 'suppliers' },
  );
  const rows = view.rows;

  if (!allowed) {
    return (
      <div className="page">
        <h1 className="h1">{t('nav.suppliers')}</h1>
        <EmptyState icon="chart" title={t('dash.noAccess')} />
      </div>
    );
  }
  const columns: Column<SupplierScore>[] = [
    {
      key: 'name',
      sortKey: 'name',
      header: t('defect.supplier'),
      className: 'cell-wide',
      render: (s) => (
        <span className="sup-name">
          <Link to={href(s)} onClick={(e) => e.stopPropagation()}>
            {s.name}
          </Link>
          <span className="caption">{s.number}</span>
        </span>
      ),
    },
    { key: 'rating', sortKey: 'score', header: t('sup.rating'), render: (s) => <RatingPill score={s} /> },
    { key: 'inspections', sortKey: 'inspections', header: t('dash.inspections'), className: 'num', render: (s) => formatNumber(s.kpis.completed) },
    { key: 'pass', sortKey: 'passRate', header: t('dash.passRate'), className: 'num', render: (s) => pct(s.kpis.passRate) },
    { key: 'fpy', header: t('dash.fpy'), className: 'num', render: (s) => pct(s.kpis.firstPassYield) },
    { key: 'per100', sortKey: 'per100', header: t('dash.per100'), className: 'num', render: (s) => dec(s.kpis.defectsPer100) },
    {
      key: 'defects',
      sortKey: 'critical',
      header: t('sup.defects'),
      className: 'num nowrap',
      render: (s) => (
        <span title={`${t('severity.Critical')} · ${t('severity.Major')} · ${t('severity.Minor')}`}>
          <span className={s.critical > 0 ? 'sup-critical' : undefined}>{s.critical}</span> · {s.major} · {s.minor}
        </span>
      ),
    },
    { key: 'copq', sortKey: 'copq', header: t('copq.cost'), className: 'num nowrap', render: (s) => formatMoney(s.copq, cur) },
    {
      key: 'capas',
      sortKey: 'capas',
      header: t('sup.capas'),
      className: 'num nowrap',
      render: (s) => (s.overdueCapas > 0 ? <span className="capa-overdue">{t('sup.capasOverdue', { open: s.openCapas, overdue: s.overdueCapas })}</span> : formatNumber(s.openCapas)),
    },
    // Round 3, batch B: NCRs raised and complaints received in the period, apart from the score.
    { key: 'ncrs', sortKey: 'ncrs', header: t('nav.ncr'), className: 'num', render: (s) => formatNumber(s.ncrs) },
    { key: 'complaints', sortKey: 'complaints', header: t('dash.recComplaintsShort'), className: 'num', render: (s) => formatNumber(s.complaints) },
    // Release 4 (P15): supplier self-inspections, apart from the score.
    { key: 'self', header: <span title={t('self.scoreHint')}>{t('self.scoreColumn')}</span>, label: t('self.scoreColumn'), className: 'num nowrap', render: (s) => <SelfScore score={s} /> },
  ];
  const sortOptions: { value: string; label: string }[] = [
    { value: 'score', label: t('sup.sortWorst') },
    { value: '-score', label: t('sup.sortBest') },
    { value: 'name', label: t('sup.sortName') },
    { value: '-copq', label: t('sup.sortCopq') },
    { value: '-inspections', label: t('sup.sortInspections') },
    { value: '-ncrs', label: t('sup.sortNcrs') },
    { value: '-complaints', label: t('sup.sortComplaints') },
  ];

  return (
    <div className="page dash">
      <DashboardHead
        hideSupplier
        title={t('sup.title')}
        subtitle={d ? `${formatDate(d.from)} – ${formatDate(d.to)}. ${query.siteId ? t('copq.inSiteCurrency', { currency: cur }) : t('copq.inDkk')}` : undefined}
        exportFile={d ? () => api.exportSupplierScorecard(query) : undefined}
      />
      <p className="caption sup-hint">{hint}</p>

      {card.isLoading ? (
        <Card pad>
          <SkeletonRows rows={6} label={t('common.loading')} />
        </Card>
      ) : card.isError || !d ? (
        <Card pad>
          <ErrorState onRetry={() => void card.refetch()} />
        </Card>
      ) : sorted.length === 0 ? (
        <Card pad>
          <EmptyState icon="building" title={t('sup.empty')} />
        </Card>
      ) : (
        <Card className="dash-card" aria-busy={card.isFetching || undefined}>
          <div className="hide-phone sup-table">
            <Table caption={t('sup.title')} columns={view.decorate(columns)} rows={rows} rowKey={(s) => s.supplierId} sort={sort} onSort={setSort} onRowClick={(s) => navigate(href(s))} />
          </div>
          <div className="show-phone sup-cards">
            <div className="toolbar">
              <ChipSelect label={t('sup.sort')} allLabel={t('sup.sortWorst')} options={sortOptions.slice(1)} value={sort === 'score' ? undefined : sort} onChange={(v) => setSort(v || 'score')} />
            </div>
            <ul className="sup-list" aria-label={t('sup.title')}>
              {rows.map((s) => (
                <li key={s.supplierId}>
                  <Link to={href(s)} className="sup-card">
                    <span className="sup-card__head">
                      <strong>{s.name}</strong>
                      <RatingPill score={s} />
                    </span>
                    <span className="sup-card__facts">
                      <span>
                        {t('dash.inspections')}: {formatNumber(s.kpis.completed)}
                      </span>
                      <span>
                        {t('dash.passRate')}: {pct(s.kpis.passRate)}
                      </span>
                      <span>
                        {t('sup.defects')}: {s.critical} · {s.major} · {s.minor}
                      </span>
                      <span>
                        {t('sup.copq')}: {formatMoney(s.copq, cur)}
                      </span>
                      <span className={s.overdueCapas > 0 ? 'capa-overdue' : undefined}>
                        {t('sup.capas')}: {s.overdueCapas > 0 ? t('sup.capasOverdue', { open: s.openCapas, overdue: s.overdueCapas }) : formatNumber(s.openCapas)}
                      </span>
                      <span>
                        {t('nav.ncr')}: {formatNumber(s.ncrs)}
                      </span>
                      <span>
                        {t('dash.recComplaintsShort')}: {formatNumber(s.complaints)}
                      </span>
                      {s.selfInspections ? (
                        <span>
                          {t('self.scoreColumn')}: <SelfScore score={s} />
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <Pager total={view.total} paging={view.paging} label={t('sup.title')} />
        </Card>
      )}
    </div>
  );
}
