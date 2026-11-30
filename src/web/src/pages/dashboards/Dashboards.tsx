import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { CapaStats, ComplaintStats, InspectorWorkload, ParetoRow, QualityDashboard, QualityExportTable, SiteKpi } from '../../api/types';
import { permissions, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Pager, SkeletonRows, Table, useTableView, type Column } from '../../components';
import { useI18n, useText, type MessageKey } from '../../i18n';
import { formatNumber } from '../../lib/displayFormat';
import { dec, duration, monthRange, pct, registerLink, useDashboardFilters, usePeriodText } from './dashboardUtils';
import { Bars, DashboardHead, ExportButton, FilterNote, KpiTile, Split, StatTile, TrendCard } from './shared';

type TrendMetric = 'passRate' | 'firstPassYield' | 'defectsPer100' | 'completed';

/** Top defects by quantity; bars of the types that start before 80 % are highlighted. */
export function Pareto({ rows, title, note, action, link }: { rows: ParetoRow[]; title: string; note?: string; action?: ReactNode; link?: (defectTypeId: string) => string }) {
  const { t } = useI18n();
  const text = useText();
  const label = (r: ParetoRow) => (r.isOther ? t('dash.other') : r.name ? text(r.name) : t('dash.uncatalogued'));
  return (
    <Card pad className="dash-card">
      <CardTitle id="dash-pareto" action={action}>
        {title}
      </CardTitle>
      {rows.length === 0 ? (
        <EmptyState compact title={t('dash.noDefects')} />
      ) : (
        <>
          {note ? <p className="caption dash-note">{note}</p> : null}
          <Bars
            labelledBy="dash-pareto"
            headers={[t('dash.defectType'), t('dash.quantity'), t('dash.cumulative')]}
            rows={rows.map((r, i) => ({
              key: r.defectTypeId ?? (r.isOther ? 'other' : `none-${i}`),
              label: label(r),
              value: r.quantity,
              display: formatNumber(r.quantity, 2),
              secondary: pct(r.cumulativePercent),
              strong: r.cumulativePercent - r.percent < 80,
              to: r.defectTypeId && link ? link(r.defectTypeId) : undefined,
            }))}
          />
        </>
      )}
    </Card>
  );
}

/** CAPA counts now, with links into the register. */
function CapaCard({ capas, siteId, supplierId }: { capas: CapaStats; siteId?: string; supplierId?: string }) {
  const { t } = useI18n();
  const to = (extra?: string) => `/capa?${[siteId ? `site=${siteId}` : '', supplierId ? `supplier=${supplierId}` : '', extra ?? ''].filter(Boolean).join('&')}`;
  return (
    <Card pad className="dash-card dash-full">
      <CardTitle
        id="dash-capas"
        action={
          <Link className="link-btn" to={to()}>
            {t('dash.capaRegister')}
          </Link>
        }
      >
        {t('dash.capas')}
      </CardTitle>
      <dl className="dash-stats" aria-labelledby="dash-capas">
        <div>
          <dt>{t('dash.capaOpen')}</dt>
          <dd>
            <Link to={to()}>{formatNumber(capas.open)}</Link>
          </dd>
        </div>
        <div>
          <dt>{t('capa.overdue')}</dt>
          <dd className={capas.overdue > 0 ? 'dash-stats__bad' : undefined}>
            <Link to={to('overdue=1')}>{formatNumber(capas.overdue)}</Link>
          </dd>
        </div>
        <div>
          <dt>{t('dash.capaVerification')}</dt>
          <dd>
            <Link to={to('status=Verification')}>{formatNumber(capas.verification)}</Link>
          </dd>
        </div>
        <div>
          <dt>{t('dash.capaDaysToClose')}</dt>
          <dd>{capas.avgDaysToClose === null ? '–' : t('dash.days', { n: formatNumber(capas.avgDaysToClose, 1) })}</dd>
        </div>
      </dl>
      <p className="caption">{t('dash.capaNote', { n: capas.closedInPeriod })}</p>
    </Card>
  );
}

/** Release 4 (P18): customer complaints received in the period and open now, with links into the register. */
function ComplaintCard({ stats, siteId, supplierId }: { stats: ComplaintStats; siteId?: string; supplierId?: string }) {
  const { t } = useI18n();
  const to = (extra?: string) => `/complaints?${[siteId ? `site=${siteId}` : '', supplierId ? `supplier=${supplierId}` : '', extra ?? ''].filter(Boolean).join('&')}`;
  return (
    <Card pad className="dash-card dash-full">
      <CardTitle
        id="dash-complaints"
        action={
          <Link className="link-btn" to={to()}>
            {t('dash.complaintRegister')}
          </Link>
        }
      >
        {t('nav.complaints')}
      </CardTitle>
      <dl className="dash-stats" aria-labelledby="dash-complaints">
        <div>
          <dt>{t('dash.complaintsReceived')}</dt>
          <dd>
            {formatNumber(stats.received)}
            <span className="caption"> · {t('dash.complaintsBefore', { n: stats.previousReceived })}</span>
          </dd>
        </div>
        <div>
          <dt>{t('dash.complaintsOpen')}</dt>
          <dd>
            <Link to={to()}>{formatNumber(stats.open)}</Link>
          </dd>
        </div>
        <div>
          <dt>{t('capa.overdue')}</dt>
          <dd className={stats.overdue > 0 ? 'dash-stats__bad' : undefined}>
            <Link to={to('overdue=1')}>{formatNumber(stats.overdue)}</Link>
          </dd>
        </div>
        <div>
          <dt>{t('dash.complaintsJustified')}</dt>
          <dd>{stats.justifiedRate === null ? '–' : `${formatNumber(stats.justifiedRate, 1)} %`}</dd>
        </div>
        <div>
          <dt>{t('dash.complaintsDays')}</dt>
          <dd>{stats.avgDaysToRespond === null ? '–' : t('dash.days', { n: formatNumber(stats.avgDaysToRespond, 1) })}</dd>
        </div>
      </dl>
    </Card>
  );
}

/** Manage › Dashboards: quality KPIs for the Group CFO and site QC managers (T14, filters and CAPAs T18, drill-down R4). */
export function Dashboards() {
  const api = useApi();
  const me = useMe();
  const { t } = useI18n();
  const period = usePeriodText();
  const { query, setFilter, setRange } = useDashboardFilters();
  const allowed = permissions(me).canSeeDashboards;
  const dash = useQuery({ queryKey: ['dashboards', 'quality', query], queryFn: () => api.getQualityDashboard(query), enabled: allowed, placeholderData: keepPreviousData });
  const d = dash.data;

  const sites = useTableView<SiteKpi>(
    d?.sites ?? [],
    [
      { key: 'site', sort: (s) => s.siteCode, filter: (s) => ({ value: s.siteId, label: s.siteCode }) },
      { key: 'completed', sort: (s) => s.kpis.completed },
      { key: 'pass', sort: (s) => s.kpis.passRate },
      { key: 'fpy', sort: (s) => s.kpis.firstPassYield },
      { key: 'per100', sort: (s) => s.kpis.defectsPer100 },
      { key: 'lead', sort: (s) => s.kpis.avgLeadTimeHours },
      { key: 'wait', sort: (s) => s.kpis.avgApprovalWaitHours },
      { key: 'open', sort: (s) => s.open.total },
    ],
    { tableId: 'dash-sites' },
  );
  const workload = useTableView<InspectorWorkload>(
    d?.inspectors ?? [],
    [
      { key: 'name', sort: (w) => w.name.toLowerCase(), filter: (w) => ({ value: w.userId, label: w.name || '–' }) },
      { key: 'progress', sort: (w) => w.inProgress },
      { key: 'waiting', sort: (w) => w.waitingApproval },
      { key: 'returned', sort: (w) => w.returned },
      { key: 'completed', sort: (w) => w.completed },
    ],
    { tableId: 'dash-workload' },
  );

  if (!allowed) {
    return (
      <div className="page">
        <h1 className="h1">{t('nav.dashboards')}</h1>
        <EmptyState icon="chart" title={t('dash.noAccess')} />
      </div>
    );
  }

  const csv = (table: QualityExportTable, label: string) => <ExportButton iconOnly file={() => api.exportQualityDashboard(query, table)} label={t('dash.exportOf', { name: label })} />;
  const inspections = (extra: Record<string, string | undefined> = {}, completed = true) => registerLink('/inspections', query, extra, completed);
  const defects = (extra: Record<string, string | undefined> = {}) => registerLink('/defects', query, extra);
  const siteColumns: Column<SiteKpi>[] = [
    { key: 'site', header: t('common.site'), render: (s) => <strong>{s.siteCode}</strong> },
    { key: 'completed', header: t('dash.completedShort'), className: 'num', render: (s) => formatNumber(s.kpis.completed) },
    { key: 'pass', header: t('dash.passRate'), className: 'num', render: (s) => pct(s.kpis.passRate) },
    { key: 'fpy', header: t('dash.fpy'), className: 'num', render: (s) => pct(s.kpis.firstPassYield) },
    { key: 'per100', header: t('dash.per100'), className: 'num', render: (s) => dec(s.kpis.defectsPer100) },
    { key: 'lead', header: t('dash.leadTime'), className: 'num', render: (s) => duration(t, s.kpis.avgLeadTimeHours) },
    { key: 'wait', header: t('dash.approvalWait'), className: 'num', render: (s) => duration(t, s.kpis.avgApprovalWaitHours) },
    { key: 'open', header: t('dash.open'), className: 'num', render: (s) => formatNumber(s.open.total) },
  ];
  const workloadColumns: Column<InspectorWorkload>[] = [
    {
      key: 'name',
      header: t('dash.inspector'),
      render: (w) => (
        <Link to={inspections({ inspector: w.userId }, false)} onClick={(e) => e.stopPropagation()}>
          {w.name || '–'}
        </Link>
      ),
    },
    { key: 'progress', header: t('dash.inProgress'), className: 'num', render: (w) => formatNumber(w.inProgress) },
    { key: 'waiting', header: t('dash.waiting'), className: 'num', render: (w) => formatNumber(w.waitingApproval) },
    { key: 'returned', header: t('dash.returned'), className: 'num', render: (w) => formatNumber(w.returned) },
    { key: 'completed', header: t('dash.completedShort'), className: 'num', render: (w) => formatNumber(w.completed) },
  ];
  const metricLabel: Record<TrendMetric, string> = { passRate: t('dash.passRate'), firstPassYield: t('dash.fpy'), defectsPer100: t('dash.per100'), completed: t('dash.inspections') };
  type Point = QualityDashboard['trend'][number];
  const onMonth = (month: string) => {
    const r = monthRange(month, query);
    setRange(r.from, r.to);
  };

  return (
    <div className="page dash">
      <DashboardHead section="quality" title={t('dash.title')} subtitle={d ? period(d) : undefined} exportFile={d ? () => api.exportQualityDashboard(query) : undefined} />

      {dash.isLoading ? (
        <Card pad>
          <SkeletonRows rows={6} label={t('common.loading')} />
        </Card>
      ) : dash.isError || !d ? (
        <Card pad>
          <ErrorState onRetry={() => void dash.refetch()} />
        </Card>
      ) : (
        <>
          <section className="kpis" aria-label={t('dash.title')} aria-busy={dash.isFetching || undefined}>
            <KpiTile label={t('dash.completed')} hint={t('dash.hintCompleted')} kind="count" current={d.current.completed} previous={d.previous.completed} good={null} to={inspections()} />
            <KpiTile label={t('dash.passRate')} hint={t('dash.hintPassRate')} kind="pct" current={d.current.passRate} previous={d.previous.passRate} good="up" />
            <KpiTile label={t('dash.fpy')} hint={t('dash.hintFpy')} kind="pct" current={d.current.firstPassYield} previous={d.previous.firstPassYield} good="up" />
            <KpiTile label={t('dash.per100')} hint={t('dash.hintPer100')} kind="per100" current={d.current.defectsPer100} previous={d.previous.defectsPer100} good="down" to={defects()} />
            <KpiTile label={t('dash.leadTime')} hint={t('dash.hintLead')} kind="hours" current={d.current.avgLeadTimeHours} previous={d.previous.avgLeadTimeHours} good="down" />
            <KpiTile label={t('dash.approvalWait')} hint={t('dash.hintWait')} kind="hours" current={d.current.avgApprovalWaitHours} previous={d.previous.avgApprovalWaitHours} good="down" />
            {d.score && (d.score.scored > 0 || d.score.previousScored > 0) ? (
              <KpiTile label={t('dash.avgScore')} hint={t('dash.avgScoreOf', { n: d.score.scored })} kind="pct" current={d.score.average} previous={d.score.previousAverage} good="up" />
            ) : null}
            {d.reinspections && d.reinspections.completed > 0 ? (
              <StatTile
                label={t('dash.reinspections')}
                value={formatNumber(d.reinspections.completed)}
                hint={t('dash.reinspectionsHint', { passed: d.reinspections.passed, rate: pct(d.reinspections.passRate) })}
                to={inspections({ reinspection: 'only' })}
              />
            ) : null}
            <StatTile
              label={t('dash.open')}
              value={formatNumber(d.open.total)}
              hint={t('dash.openSplit', { inProgress: d.open.inProgress, waiting: d.open.waitingApproval, returned: d.open.returned })}
              to={inspections({ status: 'InProgress,Submitted,Returned' }, false)}
            />
          </section>

          {d.current.completed === 0 ? <EmptyState compact title={t('dash.empty')} /> : null}

          <div className="dash-grid">
            <TrendCard<TrendMetric, Point>
              id="dash-trend"
              title={t('dash.trend')}
              points={d.trend}
              metrics={metricLabel}
              initial="passRate"
              value={(p, m) => (m === 'completed' ? p.kpis.completed : p.kpis[m])}
              display={(v, m) => (m === 'completed' ? (v === null ? '–' : formatNumber(v)) : m === 'defectsPer100' ? dec(v) : pct(v))}
              scale={(m) => (m === 'passRate' || m === 'firstPassYield' ? 100 : undefined)}
              onMonth={onMonth}
              columns={[
                { key: 'completed', header: t('dash.completedShort'), className: 'num', render: (p) => formatNumber(p.kpis.completed) },
                { key: 'pass', header: t('dash.passRate'), className: 'num', render: (p) => pct(p.kpis.passRate) },
                { key: 'fpy', header: t('dash.fpy'), className: 'num', render: (p) => pct(p.kpis.firstPassYield) },
                { key: 'per100', header: t('dash.per100'), className: 'num', render: (p) => dec(p.kpis.defectsPer100) },
              ]}
            />
            <Pareto rows={d.pareto} title={t('dash.pareto')} note={t('dash.paretoNote')} action={d.pareto.length ? csv('pareto', t('dash.pareto')) : undefined} link={(id) => defects({ dtype: id })} />
            <div className="dash-pair">
              <Split
                id="dash-results"
                title={t('dash.results')}
                empty={t('dash.empty')}
                action={csv('results', t('dash.results'))}
                parts={[
                  { key: 'pass', label: t('result.Pass'), value: d.results.pass, color: 'var(--dot-green)', to: inspections({ result: 'Pass' }) },
                  { key: 'cond', label: t('result.ConditionalPass'), value: d.results.conditionalPass, color: 'var(--dot-amber)', to: inspections({ result: 'ConditionalPass' }) },
                  { key: 'fail', label: t('result.Fail'), value: d.results.fail, color: 'var(--dot-red)', to: inspections({ result: 'Fail' }) },
                ]}
              />
              <Split
                id="dash-severity"
                title={t('dash.severity')}
                empty={t('dash.noDefects')}
                action={csv('severity', t('dash.severity'))}
                parts={d.severity.map((s) => ({
                  key: s.severity,
                  label: t(`severity.${s.severity}` as MessageKey),
                  value: s.quantity,
                  color: s.severity === 'Critical' ? 'var(--dot-red)' : s.severity === 'Major' ? 'var(--dot-amber)' : 'var(--bar-soft)',
                  to: defects({ severity: s.severity }),
                }))}
              />
            </div>
            <CapaCard capas={d.capas} siteId={query.siteId} supplierId={query.supplierId} />
            {d.complaints ? <ComplaintCard stats={d.complaints} siteId={query.siteId} supplierId={query.supplierId} /> : null}
          </div>

          {d.sites.length > 1 ? (
            <Card className="dash-card">
              <div className="dash-card__head">
                <CardTitle>{t('dash.sites')}</CardTitle>
                <p className="caption">{t('dash.sitesHint')}</p>
                <FilterNote count={sites.activeFilters} onClear={sites.clearFilters} />
              </div>
              <Table
                caption={t('dash.sites')}
                columns={sites.decorate(siteColumns)}
                rows={sites.rows}
                rowKey={(s) => s.siteId}
                sort={sites.sort}
                onSort={sites.setSort}
                onRowClick={(s) => setFilter('siteId', s.siteId)}
              />
              <Pager total={sites.total} paging={sites.paging} label={t('dash.sites')} />
            </Card>
          ) : null}

          <Card className="dash-card">
            <div className="dash-card__head">
              <CardTitle action={d.inspectors.length ? csv('workload', t('dash.workload')) : undefined}>{t('dash.workload')}</CardTitle>
              <FilterNote count={workload.activeFilters} onClear={workload.clearFilters} />
            </div>
            {d.inspectors.length === 0 ? (
              <EmptyState compact title={t('dash.noWorkload')} />
            ) : (
              <>
                <Table caption={t('dash.workload')} columns={workload.decorate(workloadColumns)} rows={workload.rows} rowKey={(w) => w.userId} sort={workload.sort} onSort={workload.setSort} />
                <Pager total={workload.total} paging={workload.paging} label={t('dash.workload')} />
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
