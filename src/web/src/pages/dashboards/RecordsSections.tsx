// Round 3, batch B: customer complaints and NCRs on the quality dashboard (KPIs, trend, open by
// status and age, the largest groups), and the suppliers table. Every figure opens the records it
// counts in the complaint or NCR register, with the dashboard's filters.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { DashboardQuery, RecordAgeRow, RecordGroup, RecordKpis, RecordMonth, SupplierScore } from '../../api/types';
import { permissions, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Pager, SkeletonRows, Table, useTableView, type Column } from '../../components';
import { useI18n, useText, type MessageKey } from '../../i18n';
import { addDays, todayIso } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { dec, monthRange, pct, recordLink, useDashboardFilters } from './dashboardUtils';
import { Bars, ExportButton, KpiTile, StatTile, TrendCard } from './shared';
import { RatingPill } from './Suppliers';

type Register = '/complaints' | '/ncr';
type Metric = 'opened' | 'closed';

/** Age buckets of the records open now: [key, from, to] in days before today, both inclusive. */
const AGES: [keyof Omit<RecordAgeRow, 'status' | 'total'>, number, number | null][] = [
  ['days0To30', 0, 30],
  ['days31To90', 31, 90],
  ['over90', 91, null],
];

/** The register filter of an age bucket (received / raised between the two days). */
function ageFilter(from: number, to: number | null, today = todayIso()) {
  return { from: to === null ? undefined : addDays(today, -to), to: addDays(today, -from) };
}

/** KPIs, trend, open by age and the groups of one register. */
function RecordSection({
  id,
  path,
  title,
  kpis,
  ages,
  trend,
  groups,
  query,
  statusKey,
  overdueLink,
  overdueHint,
  justified,
}: {
  id: string;
  path: Register;
  title: string;
  kpis: RecordKpis;
  ages: RecordAgeRow[];
  trend: RecordMonth[];
  groups: { id: string; title: string; rows: RecordGroup[]; label: (g: RecordGroup) => string; param: string; none?: Record<string, string> }[];
  query: DashboardQuery;
  statusKey: (status: string) => MessageKey;
  overdueLink: string;
  overdueHint: string;
  justified: boolean;
}) {
  const { t } = useI18n();
  const { setRange } = useDashboardFilters();
  const link = (extra: Record<string, string | undefined> = {}, open = false) => recordLink(path, query, extra, open);
  const metrics: Record<Metric, string> = { opened: path === '/complaints' ? t('dash.recReceived') : t('dash.recRaised'), closed: t('dash.recClosed') };
  const ageColumns: Column<RecordAgeRow>[] = [
    // The status keeps whole words ("Investigating", "Undersøges", "W trakcie analizy"): never broken mid-word.
    { key: 'status', header: t('inspect.status'), className: 'dash-age__status', render: (r) => <Link to={link({ status: r.status }, true)}>{t(statusKey(r.status))}</Link> },
    ...AGES.map(([key, from, to]) => ({
      key,
      header: t(`dash.age.${key}` as MessageKey),
      className: 'num',
      render: (r: RecordAgeRow) => (r[key] > 0 ? <Link to={link({ status: r.status, ...ageFilter(from, to) }, true)}>{formatNumber(r[key])}</Link> : '0'),
    })),
    { key: 'total', header: t('dash.recTotal'), className: 'num', render: (r) => <strong>{formatNumber(r.total)}</strong> },
  ];
  const totalOpen = ages.reduce((n, r) => n + r.total, 0);

  return (
    <section className="dash-records" aria-labelledby={id}>
      <h2 className="h2 dash-records__title" id={id}>
        {title}
      </h2>
      <div className="kpis">
        <KpiTile label={metrics.opened} hint={t('dash.recOpenedHint')} kind="count" current={kpis.opened} previous={kpis.previousOpened} good={null} to={link()} />
        <KpiTile label={t('dash.recClosed')} hint={t('dash.recClosedHint')} kind="count" current={kpis.closed} previous={kpis.previousClosed} good={null} />
        <StatTile label={t('dash.recOpen')} value={formatNumber(kpis.open)} hint={t('dash.recOpenHint')} to={link({}, true)} />
        <StatTile label={t('capa.overdue')} value={formatNumber(kpis.overdue)} hint={overdueHint} tone={kpis.overdue > 0 ? 'bad' : undefined} to={overdueLink} />
        <StatTile label={t('dash.recDaysToClose')} value={kpis.avgDaysToClose === null ? '–' : t('dash.days', { n: formatNumber(kpis.avgDaysToClose, 1) })} hint={t('dash.recDaysHint')} />
        {justified ? <StatTile label={t('dash.complaintsJustified')} value={pct(kpis.justifiedRate)} hint={t('dash.recJustifiedHint')} /> : null}
      </div>
      <div className="dash-grid">
        <TrendCard<Metric, RecordMonth>
          id={`${id}-trend`}
          title={t('dash.recTrend')}
          points={trend}
          metrics={metrics}
          initial="opened"
          value={(p, m) => p[m]}
          display={(v) => (v === null ? '–' : formatNumber(v))}
          onMonth={(month) => {
            const r = monthRange(month, query);
            setRange(r.from, r.to);
          }}
          columns={[
            { key: 'opened', header: metrics.opened, className: 'num', render: (p) => formatNumber(p.opened) },
            { key: 'closed', header: metrics.closed, className: 'num', render: (p) => formatNumber(p.closed) },
          ]}
        />
        <Card pad className="dash-card">
          <CardTitle id={`${id}-ages`}>{t('dash.recAges')}</CardTitle>
          {totalOpen === 0 ? (
            <EmptyState compact title={t('dash.recNoneOpen')} />
          ) : (
            <>
              <Table caption={t('dash.recAges')} columns={ageColumns} rows={ages.filter((r) => r.total > 0)} rowKey={(r) => r.status} />
              <p className="caption dash-note">{t('dash.recAgesHint')}</p>
            </>
          )}
        </Card>
        <div className="dash-groups">
          {groups.map((g) => (
            <Card pad className="dash-card" key={g.id}>
              <CardTitle id={g.id}>{g.title}</CardTitle>
              {g.rows.length === 0 ? (
                <EmptyState compact title={t('dash.recNone')} />
              ) : (
                <Bars
                  labelledBy={g.id}
                  headers={[g.title, t('dash.recCount'), t('dash.recOpen')]}
                  rows={g.rows.map((r, i) => ({
                    key: r.id ?? (r.isOther ? 'other' : `none-${i}`),
                    label: g.label(r),
                    value: r.count,
                    display: formatNumber(r.count),
                    secondary: t('dash.recOpenN', { n: r.open }),
                    to: r.isOther ? undefined : r.id ? link({ [g.param]: r.id }) : g.none ? link(g.none) : undefined,
                  }))}
                />
              )}
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Complaints and NCRs of the dashboard's period and filters, and the CSV of both. */
export function RecordsSections({ query }: { query: DashboardQuery }) {
  const api = useApi();
  const me = useMe();
  const { t } = useI18n();
  const text = useText();
  const perms = permissions(me);
  const records = useQuery({ queryKey: ['dashboards', 'records', query], queryFn: () => api.getRecordsDashboard(query), placeholderData: keepPreviousData });
  const d = records.data;
  if (records.isLoading) {
    return (
      <Card pad>
        <SkeletonRows rows={4} label={t('common.loading')} />
      </Card>
    );
  }
  if (records.isError || !d) {
    return (
      <Card pad>
        <ErrorState onRetry={() => void records.refetch()} />
      </Card>
    );
  }
  const other = t('dash.recOther');
  const supplier = (g: RecordGroup) => (g.isOther ? other : g.name ? `${g.name}${g.code ? ` (${g.code})` : ''}` : t('dash.recNoSupplier'));
  const overdueNcr = addDays(todayIso(), -31);
  return (
    <div className="dash-records-wrap" aria-busy={records.isFetching || undefined}>
      <div className="dash-records__bar">
        <p className="caption">{t('dash.recIntro')}</p>
        <ExportButton file={() => api.exportRecordsDashboard(query)} label={t('dash.recExport')} variant="secondary" />
      </div>
      {perms.canSeeComplaints ? (
        <RecordSection
          id="dash-complaints"
          path="/complaints"
          title={t('nav.complaints')}
          kpis={d.complaints.kpis}
          ages={d.complaints.openByStatus}
          trend={d.complaints.trend}
          query={query}
          statusKey={(s) => `complaint.status.${s}` as MessageKey}
          overdueLink={recordLink('/complaints', query, { overdue: '1' }, true)}
          overdueHint={t('dash.recOverdueComplaint')}
          justified
          groups={[
            {
              id: 'dash-c-customer',
              title: t('dash.recByCustomer'),
              rows: d.complaints.byCustomer,
              param: 'customer',
              none: { linked: 'false' },
              label: (g) => (g.isOther ? other : g.id ? [g.code, g.name].filter(Boolean).join(' ') : `${g.name ?? ''} (${t('complaint.notLinked')})`),
            },
            { id: 'dash-c-supplier', title: t('dash.recBySupplier'), rows: d.complaints.bySupplier, param: 'supplier', label: supplier },
            {
              id: 'dash-c-category',
              title: t('dash.recByCategory'),
              rows: d.complaints.byCategory,
              param: 'category',
              label: (g) => (g.isOther ? other : g.text ? text(g.text) : t('dash.uncatalogued')),
            },
          ]}
        />
      ) : null}
      {perms.canSeeNcr ? (
        <RecordSection
          id="dash-ncrs"
          path="/ncr"
          title={t('nav.ncr')}
          kpis={d.ncrs.kpis}
          ages={d.ncrs.openByStatus}
          trend={d.ncrs.trend}
          query={query}
          statusKey={(s) => `ncr.status.${s}` as MessageKey}
          overdueLink={recordLink('/ncr', query, { to: overdueNcr }, true)}
          overdueHint={t('dash.recOverdueNcr', { n: 30 })}
          justified={false}
          groups={[
            { id: 'dash-n-supplier', title: t('dash.recBySupplier'), rows: d.ncrs.bySupplier, param: 'supplier', label: supplier },
            {
              id: 'dash-n-type',
              title: t('dash.recByDefectType'),
              rows: d.ncrs.byDefectType,
              param: 'dtype',
              label: (g) => (g.isOther ? other : g.text ? `${g.code ? `${g.code} ` : ''}${text(g.text)}` : t('dash.uncatalogued')),
            },
          ]}
        />
      ) : null}
    </div>
  );
}

/** The suppliers of the dashboard's scope, sortable; a row opens the supplier's page. */
export function SuppliersCard({ query }: { query: DashboardQuery }) {
  const api = useApi();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const card = useQuery({ queryKey: ['dashboards', 'suppliers', query], queryFn: () => api.getSupplierScorecard(query), placeholderData: keepPreviousData });
  const rows = card.data?.suppliers ?? [];
  const view = useTableView<SupplierScore>(
    rows,
    [
      { key: 'name', sort: (s) => s.name.toLowerCase(), filter: (s) => ({ value: s.supplierId, label: s.name }) },
      { key: 'rating', sort: (s) => s.score },
      { key: 'inspections', sort: (s) => s.kpis.completed },
      { key: 'pass', sort: (s) => s.kpis.passRate },
      { key: 'per100', sort: (s) => s.kpis.defectsPer100 },
      { key: 'ncrs', sort: (s) => s.ncrs },
      { key: 'complaints', sort: (s) => s.complaints },
      { key: 'capas', sort: (s) => s.openCapas },
    ],
    { tableId: 'dash-suppliers', initialSort: 'rating' },
  );
  // The supplier page keeps the dashboard's period and filters, without the supplier filter.
  const search = new URLSearchParams(location.search);
  search.delete('supplier');
  const href = (s: SupplierScore) => `/suppliers/${s.supplierId}${search.toString() ? `?${search.toString()}` : ''}`;
  const columns: Column<SupplierScore>[] = [
    {
      key: 'name',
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
    { key: 'rating', header: t('sup.rating'), render: (s) => <RatingPill score={s} /> },
    { key: 'inspections', header: t('dash.inspections'), className: 'num', render: (s) => formatNumber(s.kpis.completed) },
    { key: 'pass', header: t('dash.passRate'), className: 'num', render: (s) => pct(s.kpis.passRate) },
    { key: 'per100', header: t('dash.per100'), className: 'num col-optional', render: (s) => dec(s.kpis.defectsPer100) },
    { key: 'ncrs', header: t('nav.ncr'), className: 'num', render: (s) => formatNumber(s.ncrs) },
    { key: 'complaints', header: t('dash.recComplaintsShort'), className: 'num', render: (s) => formatNumber(s.complaints) },
    { key: 'capas', header: t('sup.capas'), className: 'num col-optional', render: (s) => (s.overdueCapas > 0 ? <span className="capa-overdue">{t('sup.capasOverdue', { open: s.openCapas, overdue: s.overdueCapas })}</span> : formatNumber(s.openCapas)) },
  ];
  return (
    <Card className="dash-card" aria-busy={card.isFetching || undefined}>
      <div className="dash-card__head">
        <CardTitle
          action={
            <Link className="link-btn" to={`/suppliers${location.search}`}>
              {t('dash.recAllSuppliers')}
            </Link>
          }
        >
          {t('sup.title')}
        </CardTitle>
        <p className="caption">{t('dash.recSuppliersHint')}</p>
      </div>
      {card.isLoading ? (
        <SkeletonRows rows={4} label={t('common.loading')} />
      ) : card.isError ? (
        <ErrorState onRetry={() => void card.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState compact title={t('sup.empty')} />
      ) : (
        <>
          <Table caption={t('sup.title')} columns={view.decorate(columns)} rows={view.rows} rowKey={(s) => s.supplierId} sort={view.sort} onSort={view.setSort} onRowClick={(s) => navigate(href(s))} />
          <Pager total={view.total} paging={view.paging} label={t('sup.title')} />
        </>
      )}
    </Card>
  );
}
