import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { SupplierDetail as Detail } from '../../api/types';
import { permissions, qk, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Icon, SkeletonRows } from '../../components';
import { useI18n } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { formatMoney } from '../../lib/format';
import { NotFound } from '../NotFound';
import { CapaCards } from '../capa/CapaCards';
import { NOT_CLOSED } from '../capa/labels';
import { NcrCards } from '../flow/NcrCards';
import { NCR_NOT_CLOSED } from '../flow/labels';
import { ComplaintCards } from '../records/ComplaintList';
import { COMPLAINT_NOT_CLOSED } from '../records/labels';
import { Pareto } from './Dashboards';
import { dec, money, monthRange, pct, recordLink, registerLink, useDashboardFilters, useRatingHint } from './dashboardUtils';
import { DashboardHead, KpiTile, StatTile, TrendCard } from './shared';
import { SupplierSamplingCard } from './SupplierSampling';
import { RatingPill } from './Suppliers';

type Metric = 'passRate' | 'defectQuantity' | 'copq' | 'completed';

/** Manage › Suppliers › one supplier: score, trend, top defects and its CAPAs (T18). */
export function SupplierDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const me = useMe();
  const { t } = useI18n();
  const location = useLocation();
  const hint = useRatingHint();
  const { query, setRange } = useDashboardFilters();
  const filters = { ...query, supplierId: undefined };
  const allowed = permissions(me).canSeeDashboards;
  const detail = useQuery({ queryKey: ['dashboards', 'supplier', id, filters], queryFn: () => api.getSupplierDetail(id, filters), enabled: allowed, placeholderData: keepPreviousData });
  const capas = useQuery({
    queryKey: qk.capas('supplier', id, query.siteId),
    queryFn: () => api.getCapas({ supplierId: id, siteId: query.siteId, status: NOT_CLOSED, pageSize: 20 }),
    enabled: allowed && permissions(me).canSeeCapa,
  });
  // Round 3, batch B: the supplier's open NCRs and complaints.
  const ncrs = useQuery({
    queryKey: qk.ncrs('supplier', id, query.siteId),
    queryFn: () => api.getNcrs({ supplierId: id, siteId: query.siteId, status: NCR_NOT_CLOSED, pageSize: 10 }),
    enabled: allowed && permissions(me).canSeeNcr,
  });
  const complaints = useQuery({
    queryKey: qk.complaints('supplier', id, query.siteId),
    queryFn: () => api.getComplaints({ supplierId: id, siteId: query.siteId, status: COMPLAINT_NOT_CLOSED, pageSize: 10 }),
    enabled: allowed && permissions(me).canSeeComplaints,
  });

  if (!allowed) {
    return (
      <div className="page">
        <h1 className="h1">{t('nav.dashboards')}</h1>
        <EmptyState icon="chart" title={t('dash.noAccess')} />
      </div>
    );
  }
  if (detail.error instanceof ApiError && detail.error.status === 404) return <NotFound />;

  const d = detail.data;
  const cur = d?.currency ?? 'DKK';
  const s = d?.current;
  const back = new URLSearchParams(location.search);
  back.delete('supplier');
  const backSearch = back.toString() ? `?${back.toString()}` : '';
  const metricLabel: Record<Metric, string> = { passRate: t('dash.passRate'), defectQuantity: t('sup.defectQuantity'), copq: t('sup.copq'), completed: t('dash.inspections') };
  type Point = Detail['trend'][number];
  const scoped = { ...filters, supplierId: id };
  const inspections = () => registerLink('/inspections', scoped);
  const defects = (extra: Record<string, string | undefined> = {}) => registerLink('/defects', scoped, extra);
  const onMonth = (month: string) => {
    const r = monthRange(month, query);
    setRange(r.from, r.to);
  };
  const capaLink = `/capa?supplier=${id}${query.siteId ? `&site=${query.siteId}` : ''}`;
  const records = (path: '/complaints' | '/ncr', open = false) => recordLink(path, scoped, {}, open);
  const perms = permissions(me);

  return (
    <div className="page dash">
      <DashboardHead
        hideSupplier
        title={s?.name ?? t('sup.title')}
        subtitle={d && s ? `${s.number} · ${t('dash.subtitle', { from: formatDate(d.from), to: formatDate(d.to), prevFrom: formatDate(d.previousFrom), prevTo: formatDate(d.previousTo) })}` : undefined}
        back={
          <Link to={`/suppliers${backSearch}`} className="link-btn back-link">
            <Icon name="chevronLeft" size={14} /> {t('sup.back')}
          </Link>
        }
      />

      {detail.isLoading ? (
        <Card pad>
          <SkeletonRows rows={6} label={t('common.loading')} />
        </Card>
      ) : detail.isError || !d || !s ? (
        <Card pad>
          <ErrorState onRetry={() => void detail.refetch()} />
        </Card>
      ) : (
        <>
          <section className="kpis" aria-label={s.name} aria-busy={detail.isFetching || undefined}>
            <StatTile label={t('sup.rating')} value={<RatingPill score={s} />} hint={t('sup.bands')} />
            <KpiTile label={t('dash.inspections')} hint={t('dash.hintCompleted')} kind="count" current={s.kpis.completed} previous={d.previous.completed} good={null} to={inspections()} />
            <KpiTile label={t('dash.passRate')} hint={t('dash.hintPassRate')} kind="pct" current={s.kpis.passRate} previous={d.previous.passRate} good="up" />
            <KpiTile label={t('dash.per100')} hint={t('dash.hintPer100')} kind="per100" current={s.kpis.defectsPer100} previous={d.previous.defectsPer100} good="down" to={defects()} />
            <KpiTile label={t('sup.copq')} hint={t('sup.hintCopq')} kind="money" currency={cur} current={s.copq} previous={d.previousCopq} good="down" />
            <StatTile
              label={t('sup.defects')}
              value={
                <>
                  <span className={s.critical > 0 ? 'sup-critical' : undefined}>{s.critical}</span> · {s.major} · {s.minor}
                </>
              }
            />
            <StatTile label={t('sup.capas')} value={formatNumber(s.openCapas)} hint={t('sup.overdueHint', { n: s.overdueCapas })} tone={s.overdueCapas > 0 ? 'bad' : undefined} />
            {perms.canSeeNcr ? <StatTile label={t('nav.ncr')} value={formatNumber(s.ncrs)} hint={t('sup.ncrsHint')} to={records('/ncr')} /> : null}
            {perms.canSeeComplaints ? <StatTile label={t('nav.complaints')} value={formatNumber(s.complaints)} hint={t('sup.complaintsHint')} to={records('/complaints')} /> : null}
          </section>

          <p className="caption sup-hint">{hint}</p>

          <div className="dash-grid">
            <TrendCard<Metric, Point>
              id="sup-trend"
              title={t('dash.trend')}
              points={d.trend}
              metrics={metricLabel}
              initial="passRate"
              onMonth={onMonth}
              value={(p, m) => (m === 'passRate' ? p.kpis.passRate : m === 'completed' ? p.kpis.completed : p[m])}
              display={(v, m) => (m === 'passRate' ? pct(v) : m === 'copq' ? money(v, cur) : v === null ? '–' : formatNumber(v, 2))}
              scale={(m) => (m === 'passRate' ? 100 : undefined)}
              columns={[
                { key: 'completed', header: t('dash.completedShort'), className: 'num', render: (p) => formatNumber(p.kpis.completed) },
                { key: 'pass', header: t('dash.passRate'), className: 'num', render: (p) => pct(p.kpis.passRate) },
                { key: 'per100', header: t('dash.per100'), className: 'num', render: (p) => dec(p.kpis.defectsPer100) },
                { key: 'qty', header: t('sup.defectQuantity'), className: 'num', render: (p) => formatNumber(p.defectQuantity, 2) },
                { key: 'copq', header: t('sup.copq'), className: 'num', render: (p) => formatMoney(p.copq, cur) },
              ]}
            />
            <Pareto rows={d.topDefects} title={t('sup.topDefects')} note={t('dash.paretoNote')} link={(type) => defects({ dtype: type })} />
          </div>

          <Card pad className="dash-card">
            <CardTitle
              id="sup-capas"
              action={
                <Link className="link-btn" to={capaLink}>
                  {t('sup.allCapas')}
                </Link>
              }
            >
              {t('sup.openCapas')}
            </CardTitle>
            {capas.isLoading ? (
              <SkeletonRows rows={2} label={t('common.loading')} />
            ) : capas.isError ? (
              <ErrorState onRetry={() => void capas.refetch()} />
            ) : (capas.data?.items.length ?? 0) === 0 ? (
              <EmptyState compact title={t('sup.noCapas')} />
            ) : (
              <CapaCards caption={t('sup.openCapas')} rows={capas.data!.items} />
            )}
          </Card>

          {perms.canSeeNcr ? (
            <Card pad className="dash-card">
              <CardTitle
                action={
                  <Link className="link-btn" to={records('/ncr', true)}>
                    {t('sup.allNcrs')}
                  </Link>
                }
              >
                {t('sup.openNcrs')}
              </CardTitle>
              {ncrs.isLoading ? (
                <SkeletonRows rows={2} label={t('common.loading')} />
              ) : ncrs.isError ? (
                <ErrorState onRetry={() => void ncrs.refetch()} />
              ) : (ncrs.data?.items.length ?? 0) === 0 ? (
                <EmptyState compact title={t('sup.noNcrs')} />
              ) : (
                <NcrCards caption={t('sup.openNcrs')} rows={ncrs.data!.items} />
              )}
            </Card>
          ) : null}

          {perms.canSeeComplaints ? (
            <Card pad className="dash-card">
              <CardTitle
                action={
                  <Link className="link-btn" to={records('/complaints', true)}>
                    {t('sup.allComplaints')}
                  </Link>
                }
              >
                {t('sup.openComplaints')}
              </CardTitle>
              {complaints.isLoading ? (
                <SkeletonRows rows={2} label={t('common.loading')} />
              ) : complaints.isError ? (
                <ErrorState onRetry={() => void complaints.refetch()} />
              ) : (complaints.data?.items.length ?? 0) === 0 ? (
                <EmptyState compact title={t('sup.noComplaints')} />
              ) : (
                <ComplaintCards caption={t('sup.openComplaints')} rows={complaints.data!.items} />
              )}
            </Card>
          ) : null}

          <SupplierSamplingCard supplierId={id} />
        </>
      )}
    </div>
  );
}
