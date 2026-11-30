import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import type { CopqDashboard, CopqRow, Disposition } from '../../api/types';
import { permissions, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Pager, Segmented, SkeletonRows, Table, useTableView, type Column } from '../../components';
import { useI18n, useText, type MessageKey } from '../../i18n';
import { formatNumber } from '../../lib/displayFormat';
import { formatMoney } from '../../lib/format';
import { money, monthRange, pct, registerLink, useDashboardFilters, usePeriodText } from './dashboardUtils';
import { Bars, DashboardHead, FilterNote, KpiTile, Split, TrendCard } from './shared';

type Metric = 'total' | 'labour' | 'material' | 'hours';
type Rank = 'cost' | 'quantity';

/** A list of cost rows as bars (cost and share). */
function CostBars({
  id,
  title,
  rows,
  currency,
  label,
  empty,
  note,
  link,
  pick,
}: {
  id: string;
  title: string;
  rows: CopqRow[];
  currency: string;
  label: (r: CopqRow) => string;
  empty: string;
  note?: string;
  /** Drill-down: the records (or page) behind a bar. */
  link?: (r: CopqRow) => string | null;
  /** Drill-down: narrow the dashboard to the bar instead. */
  pick?: (r: CopqRow) => (() => void) | undefined;
}) {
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
              const to = (!r.isOther && link?.(r)) || undefined;
              return {
                key: r.id ?? (r.isOther ? 'other' : `${r.code ?? 'none'}-${i}`),
                label: label(r),
                to,
                onPick: to || r.isOther ? undefined : pick?.(r),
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
  const period = usePeriodText();
  const { query, setFilter, setRange } = useDashboardFilters();
  const [rank, setRank] = useState<Rank>('cost');
  const allowed = permissions(me).canSeeDashboards;
  const dash = useQuery({ queryKey: ['dashboards', 'copq', query], queryFn: () => api.getCopqDashboard(query), enabled: allowed, placeholderData: keepPreviousData });
  const sites = useTableView<CopqRow>(
    dash.data?.sites ?? [],
    [
      { key: 'site', sort: (r) => r.code ?? '', filter: (r) => (r.id ? { value: r.id, label: r.code ?? '' } : null) },
      { key: 'defects', sort: (r) => r.copq.defects },
      { key: 'hours', sort: (r) => r.copq.hours },
      { key: 'labour', sort: (r) => r.copq.labour },
      { key: 'material', sort: (r) => r.copq.material },
      { key: 'total', sort: (r) => r.copq.total },
      { key: 'share', sort: (r) => r.percent },
    ],
    { tableId: 'copq-sites', initialSort: '-total' },
  );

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
  const defects = (extra: Record<string, string | undefined> = {}) => registerLink('/defects', query, extra);
  const onMonth = (month: string) => {
    const r = monthRange(month, query);
    setRange(r.from, r.to);
  };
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
            ? `${period(d)}. ${query.siteId ? t('copq.inSiteCurrency', { currency: cur }) : t('copq.inDkk')}`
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
            <KpiTile label={t('copq.defects')} hint={t('copq.hintDefects')} kind="count" current={d.current.defects} previous={d.previous.defects} good="down" to={defects()} />
          </section>

          {d.current.defects === 0 ? <EmptyState compact title={t('copq.empty')} /> : null}

          <div className="dash-grid">
            <TrendCard<Metric, Point>
              id="copq-trend"
              title={t('dash.trend')}
              points={d.trend}
              metrics={metricLabel}
              initial="total"
              onMonth={onMonth}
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
              <div className="dash-seg-wrap">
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
                      to: r.id && !r.isOther ? defects({ dtype: r.id }) : undefined,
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
              <CostBars id="copq-categories" title={t('copq.categories')} rows={d.categories} currency={cur} label={(r) => name(r, 'dash.uncatalogued')} empty={t('copq.empty')} link={(r) => (r.id ? defects({ category: r.id }) : null)} />
            </div>
            <div className="dash-pair">
              <CostBars
                id="copq-dispositions"
                title={t('copq.dispositions')}
                rows={d.dispositions}
                currency={cur}
                label={(r) => t(`disposition.${r.code as Disposition}` as MessageKey)}
                empty={t('copq.empty')}
                link={(r) => (r.code ? defects({ disposition: r.code }) : null)}
              />
              <CostBars
                id="copq-suppliers"
                title={t('copq.suppliers')}
                rows={d.suppliers}
                currency={cur}
                label={(r) => name(r, 'copq.noSupplier')}
                empty={t('copq.empty')}
                note={t('copq.suppliersNote')}
                link={(r) => (r.id ? `/suppliers/${r.id}${location.search}` : null)}
              />
            </div>
            <div className="dash-pair">
              <CostBars id="copq-products" title={t('copq.productTypes')} rows={d.productTypes} currency={cur} label={(r) => name(r, 'copq.noProductType')} empty={t('copq.empty')} pick={(r) => (r.id && !query.productTypeId ? () => setFilter('productTypeId', r.id!) : undefined)} />
              {d.sites.length > 1 ? (
                <CostBars id="copq-sites" title={t('dash.sitesShort')} rows={d.sites} currency={cur} label={(r) => r.code ?? ''} empty={t('copq.empty')} pick={(r) => (r.id ? () => setFilter('siteId', r.id!) : undefined)} />
              ) : null}
            </div>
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
                rowKey={(r) => r.id ?? r.code ?? ''}
                sort={sites.sort}
                onSort={sites.setSort}
                onRowClick={(r) => (r.id ? setFilter('siteId', r.id) : undefined)}
              />
              <Pager total={sites.total} paging={sites.paging} label={t('dash.sites')} />
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
