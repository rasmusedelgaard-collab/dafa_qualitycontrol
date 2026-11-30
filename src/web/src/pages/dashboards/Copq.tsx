import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import type { CopqDashboard, CopqRow, Disposition } from '../../api/types';
import { permissions, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Segmented, SkeletonRows, Table, type Column } from '../../components';
import { useI18n, useText, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { formatMoney } from '../../lib/format';
import { money, pct, useDashboardFilters } from './dashboardUtils';
import { Bars, DashboardHead, KpiTile, Split, TrendCard } from './shared';

type Metric = 'total' | 'labour' | 'material' | 'hours';
type Rank = 'cost' | 'quantity';

/** A list of cost rows as bars (cost and share). */
function CostBars({ id, title, rows, currency, label, empty, note, link }: { id: string; title: string; rows: CopqRow[]; currency: string; label: (r: CopqRow) => string; empty: string; note?: string; link?: (r: CopqRow) => string | null }) {
  const { t } = useI18n();
  const shown = rows.filter((r) => r.copq.total > 0 || r.copq.defects > 0);
  return (
    <Card pad className="dash-card">
      <CardTitle id={id}>{title}</CardTitle>
      {shown.length === 0 ? (
        <EmptyState compact title={empty} />
      ) : (
        <>
          {note ? <p className="caption dash-note">{note}</p> : null}
          <Bars
            labelledBy={id}
            headers={[title, t('copq.cost'), t('copq.share')]}
            rows={shown.map((r, i) => {
              const to = link?.(r);
              return {
                key: r.id ?? (r.isOther ? 'other' : `${r.code ?? 'none'}-${i}`),
                label: to ? <Link to={to}>{label(r)}</Link> : label(r),
                value: r.copq.total,
                display: money(r.copq.total, currency),
                secondary: pct(r.percent),
              };
            })}
          />
        </>
      )}
    </Card>
  );
}

/** Manage › Dashboards › Cost of poor quality (T18). */
export function Copq() {
  const api = useApi();
  const me = useMe();
  const { t } = useI18n();
  const text = useText();
  const location = useLocation();
  const { query } = useDashboardFilters();
  const [rank, setRank] = useState<Rank>('cost');
  const allowed = permissions(me).canSeeDashboards;
  const dash = useQuery({ queryKey: ['dashboards', 'copq', query], queryFn: () => api.getCopqDashboard(query), enabled: allowed, placeholderData: keepPreviousData });

  if (!allowed) {
    return (
      <div className="page">
        <h1 className="h1">{t('nav.dashboards')}</h1>
        <EmptyState icon="chart" title={t('dash.noAccess')} />
      </div>
    );
  }

  const d = dash.data;
  const cur = d?.currency ?? 'DKK';
  const name = (r: CopqRow, none: MessageKey) => (r.isOther ? t('copq.other') : r.name ? text(r.name) : r.code ? r.code : t(none));
  const metricLabel: Record<Metric, string> = { total: t('copq.total'), labour: t('copq.labour'), material: t('copq.material'), hours: t('copq.hours') };
  type Point = CopqDashboard['trend'][number];
  const siteColumns: Column<CopqRow>[] = [
    { key: 'site', header: t('common.site'), render: (r) => <strong>{r.code}</strong> },
    { key: 'defects', header: t('copq.defects'), className: 'num', render: (r) => formatNumber(r.copq.defects) },
    { key: 'hours', header: t('copq.hours'), className: 'num', render: (r) => formatNumber(r.copq.hours, 1) },
    { key: 'labour', header: t('copq.labour'), className: 'num', render: (r) => formatMoney(r.copq.labour, cur) },
    { key: 'material', header: t('copq.material'), className: 'num', render: (r) => formatMoney(r.copq.material, cur) },
    { key: 'total', header: t('copq.total'), className: 'num', render: (r) => <strong>{formatMoney(r.copq.total, cur)}</strong> },
    { key: 'share', header: t('copq.share'), className: 'num', render: (r) => pct(r.percent) },
  ];
  const types = d ? (rank === 'cost' ? d.typesByCost : d.typesByQuantity) : [];

  return (
    <div className="page dash">
      <DashboardHead
        section="copq"
        title={t('copq.title')}
        subtitle={
          d
            ? `${t('dash.subtitle', { from: formatDate(d.from), to: formatDate(d.to), prevFrom: formatDate(d.previousFrom), prevTo: formatDate(d.previousTo) })}. ${query.siteId ? t('copq.inSiteCurrency', { currency: cur }) : t('copq.inDkk')}`
            : undefined
        }
        exportFile={d ? () => api.exportCopqDashboard(query) : undefined}
      />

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
          <section className="kpis" aria-label={t('copq.title')} aria-busy={dash.isFetching || undefined}>
            <KpiTile label={t('copq.total')} hint={t('copq.hintTotal')} kind="money" currency={cur} current={d.current.total} previous={d.previous.total} good="down" />
            <KpiTile label={t('copq.labour')} hint={t('copq.hintLabour', { hours: formatNumber(d.current.hours, 1) })} kind="money" currency={cur} current={d.current.labour} previous={d.previous.labour} good="down" />
            <KpiTile label={t('copq.material')} hint={t('copq.hintMaterial')} kind="money" currency={cur} current={d.current.material} previous={d.previous.material} good="down" />
            <KpiTile label={t('copq.perInspection')} hint={t('copq.hintPerInspection', { n: d.inspections })} kind="money" currency={cur} current={d.costPerInspection} previous={d.previousCostPerInspection} good="down" />
            <KpiTile label={t('copq.defects')} hint={t('copq.hintDefects')} kind="count" current={d.current.defects} previous={d.previous.defects} good="down" />
          </section>

          {d.current.defects === 0 ? <EmptyState compact title={t('copq.empty')} /> : null}

          <div className="dash-grid">
            <TrendCard<Metric, Point>
              id="copq-trend"
              title={t('dash.trend')}
              points={d.trend}
              metrics={metricLabel}
              initial="total"
              value={(p, m) => p.copq[m]}
              display={(v, m) => (m === 'hours' ? (v === null ? '–' : formatNumber(v, 1)) : money(v, cur))}
              columns={[
                { key: 'defects', header: t('copq.defects'), className: 'num', render: (p) => formatNumber(p.copq.defects) },
                { key: 'hours', header: t('copq.hours'), className: 'num', render: (p) => formatNumber(p.copq.hours, 1) },
                { key: 'labour', header: t('copq.labour'), className: 'num', render: (p) => formatMoney(p.copq.labour, cur) },
                { key: 'material', header: t('copq.material'), className: 'num', render: (p) => formatMoney(p.copq.material, cur) },
                { key: 'total', header: t('copq.total'), className: 'num', render: (p) => formatMoney(p.copq.total, cur) },
              ]}
            />
            <Card pad className="dash-card">
              <CardTitle id="copq-types">{t('copq.types')}</CardTitle>
              <div className="dash-scroll">
                <Segmented<Rank> size="sm" ariaLabel={t('copq.rankBy')} options={[{ value: 'cost', label: t('copq.byCost') }, { value: 'quantity', label: t('copq.byQuantity') }]} value={rank} onChange={setRank} />
              </div>
              {types.length === 0 ? (
                <EmptyState compact title={t('dash.noDefects')} />
              ) : (
                <>
                  <p className="caption dash-note">{rank === 'cost' ? t('copq.paretoCost') : t('copq.paretoQuantity')}</p>
                  <Bars
                    labelledBy="copq-types"
                    headers={[t('dash.defectType'), rank === 'cost' ? t('copq.cost') : t('dash.quantity'), t('dash.cumulative')]}
                    rows={types.map((r, i) => ({
                      key: r.id ?? (r.isOther ? 'other' : `none-${i}`),
                      label: r.isOther ? t('dash.other') : r.name ? text(r.name) : t('dash.uncatalogued'),
                      value: rank === 'cost' ? r.copq.total : r.copq.quantity,
                      display: rank === 'cost' ? money(r.copq.total, cur) : formatNumber(r.copq.quantity, 2),
                      secondary: pct(r.cumulativePercent),
                      strong: r.cumulativePercent - r.percent < 80,
                    }))}
                  />
                </>
              )}
            </Card>
            <div className="dash-pair">
              <Split
                id="copq-split"
                title={t('copq.split')}
                empty={t('copq.empty')}
                display={(v) => formatMoney(v, cur)}
                parts={[
                  { key: 'labour', label: t('copq.labour'), value: d.current.labour, color: 'var(--primary)' },
                  { key: 'material', label: t('copq.material'), value: d.current.material, color: 'var(--bar-soft)' },
                ]}
              />
              <CostBars id="copq-categories" title={t('copq.categories')} rows={d.categories} currency={cur} label={(r) => name(r, 'dash.uncatalogued')} empty={t('copq.empty')} />
            </div>
            <div className="dash-pair">
              <CostBars
                id="copq-dispositions"
                title={t('copq.dispositions')}
                rows={d.dispositions}
                currency={cur}
                label={(r) => t(`disposition.${r.code as Disposition}` as MessageKey)}
                empty={t('copq.empty')}
              />
              <CostBars
                id="copq-suppliers"
                title={t('copq.suppliers')}
                rows={d.suppliers}
                currency={cur}
                label={(r) => name(r, 'copq.noSupplier')}
                empty={t('copq.empty')}
                note={t('copq.suppliersNote')}
                link={(r) => (r.id ? `/dashboards/suppliers/${r.id}${location.search}` : null)}
              />
            </div>
            <div className="dash-pair">
              <CostBars id="copq-products" title={t('copq.productTypes')} rows={d.productTypes} currency={cur} label={(r) => name(r, 'copq.noProductType')} empty={t('copq.empty')} />
              {d.sites.length > 1 ? (
                <CostBars id="copq-sites" title={t('dash.sitesShort')} rows={d.sites} currency={cur} label={(r) => r.code ?? ''} empty={t('copq.empty')} />
              ) : null}
            </div>
          </div>

          {d.sites.length > 1 ? (
            <Card className="dash-card">
              <div className="dash-card__head">
                <CardTitle>{t('dash.sites')}</CardTitle>
              </div>
              <Table caption={t('dash.sites')} columns={siteColumns} rows={d.sites} rowKey={(r) => r.id ?? r.code ?? ''} minWidth={640} />
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
