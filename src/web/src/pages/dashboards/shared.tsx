// Building blocks of the dashboards (quality, cost of poor quality) and the supplier pages: the
// filters kept in the address (period presets or a custom range, searchable filter chips), the
// section tabs, KPI tiles and the CSS charts. Release 4: every chart can be drilled into: a bar,
// segment or month opens the matching records in a register, or narrows the dashboard.
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { FileDownload } from '../../api/types';
import { qk, useApi, useLookups, useSites } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, ClearFilters, EmptyState, FilterBar, Icon, Segmented, Table, useToast, type Column } from '../../components';
import { useI18n, useText } from '../../i18n';
import { formatNumber } from '../../lib/displayFormat';
import { formatMoney, saveBlob } from '../../lib/format';
import { filtersSet } from '../../lib/urlFilters';
import { duration, format, MAX_DAYS, money, pct, PRESETS, rangeProblem, useDashboardFilters, useMonthLabel, type Kind, type Preset } from './dashboardUtils';

export type DashboardSection = 'quality' | 'copq';
const SECTION_PATH: Record<DashboardSection, string> = { quality: '/dashboards', copq: '/dashboards/copq' };

/** From/to date fields of a custom period; applied when both are valid. */
function CustomRange() {
  const { t } = useI18n();
  const { range, setRange } = useDashboardFilters();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const problem = from && to ? rangeProblem(from, to) : null;
  const apply = (f: string, tt: string) => {
    setFrom(f);
    setTo(tt);
    if (f && tt && rangeProblem(f, tt) === null) setRange(f, tt);
  };
  return (
    <div className="dash-range">
      <label className="date-filter">
        <span>{t('inspect.from')}</span>
        <input type="date" className="input input--sm" value={from} max={to || undefined} onChange={(e) => apply(e.target.value, to)} aria-invalid={problem ? true : undefined} />
      </label>
      <label className="date-filter">
        <span>{t('inspect.to')}</span>
        <input type="date" className="input input--sm" value={to} min={from || undefined} onChange={(e) => apply(from, e.target.value)} aria-invalid={problem ? true : undefined} />
      </label>
      {problem ? (
        <span className="field__error" role="alert">
          {problem === 'order' ? t('dash.rangeOrder') : t('dash.rangeLong', { n: MAX_DAYS })}
        </span>
      ) : null}
    </div>
  );
}

/** Page head of the dashboards and supplier pages: title, subtitle, section tabs, period, filters and the export button. */
export function DashboardHead({
  section,
  title,
  subtitle,
  exportFile,
  exportLabel,
  hideSupplier,
  back,
}: {
  /** The dashboard tabs; none on the supplier pages. */
  section?: DashboardSection;
  title: string;
  subtitle?: ReactNode;
  /** The CSV of the page; the button is disabled until the data is there. */
  exportFile?: () => Promise<FileDownload>;
  exportLabel?: string;
  /** The supplier pages have their own supplier (or list them all). */
  hideSupplier?: boolean;
  back?: ReactNode;
}) {
  const { t } = useI18n();
  const api = useApi();
  const text = useText();
  const navigate = useNavigate();
  const location = useLocation();
  const sites = useSites();
  const { inspectionTypes, productTypes, suppliers } = useLookups();
  const { preset, filters, filtered, periodChanged, setPreset, setFilter, clearAll, range, setRange } = useDashboardFilters();
  const [customOpen, setCustomOpen] = useState(false);
  // Round 3, batch B: customers of the chosen site (or all sites) and the item master, both searchable.
  const customers = useQuery({ queryKey: qk.customers('lookup', filters.siteId), queryFn: () => api.lookupCustomers(filters.siteId), staleTime: 5 * 60_000 });
  const items = useQuery({ queryKey: ['dashboards', 'items'], queryFn: () => api.getDashboardItems(), staleTime: 5 * 60_000 });
  const customerOpts = (customers.data ?? []).map((c) => ({ value: c.id, label: c.name, hint: [c.number, sites.length > 1 ? sites.find((s) => s.id === c.siteId)?.code : null].filter(Boolean).join(' · ') }));
  const itemOpts = (items.data ?? []).map((x) => ({ value: x.number, label: x.number, hint: x.name }));
  const custom = preset === 'custom' || customOpen;
  const all = t('inspect.all');
  const sectionLabel: Record<DashboardSection, string> = { quality: t('dash.title'), copq: t('copq.title') };
  const periodOptions: { value: Preset | 'custom'; label: string }[] = [...PRESETS.map((p) => ({ value: p.value, label: t(p.label) })), { value: 'custom', label: t('dash.custom') }];
  return (
    <>
      <header className="page-head page-head--stack">
        {back}
        <h1 className="h1">{title}</h1>
        {subtitle ? <p className="secondary">{subtitle}</p> : null}
      </header>
      {section ? (
        <div className="dash-tabs">
          <Segmented<DashboardSection>
            mode="tabs"
            ariaLabel={t('nav.dashboards')}
            options={(Object.keys(SECTION_PATH) as DashboardSection[]).map((s) => ({ value: s, label: sectionLabel[s] }))}
            value={section}
            onChange={(s) => navigate({ pathname: SECTION_PATH[s], search: location.search })}
          />
        </div>
      ) : null}
      <div className="dash-filters">
        <div className="dash-period">
          <Segmented<Preset | 'custom'>
            size="sm"
            ariaLabel={t('dash.period')}
            options={periodOptions}
            value={custom ? 'custom' : preset}
            onChange={(p) => {
              if (p === 'custom') {
                setCustomOpen(true);
                if (preset !== 'custom') setRange(range.from, range.to);
              } else {
                setCustomOpen(false);
                setPreset(p);
              }
            }}
          />
          {custom ? <CustomRange key={`${range.from}-${range.to}`} /> : null}
        </div>
        {/* Round 5: the period stays in view; the other filters fold away behind "Show all filters". */}
        <FilterBar
          className="dash-toolbar"
          active={filtersSet(hideSupplier ? { ...filters, supplierId: undefined } : filters)}
          aside={
            <>
              {/* Round 3, batch A: one "Clear filters" everywhere; it also puts the period back (e.g. a month on the supplier page). */}
              <ClearFilters
                active={filtered || periodChanged || customOpen}
                onClear={() => {
                  setCustomOpen(false);
                  clearAll();
                }}
              />
              {exportFile ? <ExportButton className="dash-export" file={exportFile} label={exportLabel ?? t('dash.export')} variant="secondary" /> : null}
            </>
          }
        >
          {sites.length > 1 ? (
            <ChipSelect
              allLabel={all}
              label={t('common.site')}
              options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
              value={filters.siteId}
              onChange={(v) => {
                setFilter('siteId', v || undefined);
                // A customer belongs to one site.
                if (v && filters.customerId && customers.data?.find((c) => c.id === filters.customerId)?.siteId !== v) setFilter('customerId', undefined);
              }}
            />
          ) : null}
          <ChipSelect allLabel={all} label={t('inspect.type')} options={inspectionTypes.filter((x) => x.isActive || x.id === filters.inspectionTypeId).map((x) => ({ value: x.id, label: text(x.name) }))} value={filters.inspectionTypeId} onChange={(v) => setFilter('inspectionTypeId', v || undefined)} />
          <ChipSelect allLabel={all} label={t('dash.productType')} options={productTypes.filter((x) => x.isActive || x.id === filters.productTypeId).map((x) => ({ value: x.id, label: text(x.name), hint: x.code }))} value={filters.productTypeId} onChange={(v) => setFilter('productTypeId', v || undefined)} />
          {hideSupplier ? null : (
            <ChipSelect allLabel={all} label={t('defect.supplier')} options={suppliers.map((x) => ({ value: x.id, label: x.name, hint: x.number }))} value={filters.supplierId} onChange={(v) => setFilter('supplierId', v || undefined)} />
          )}
          <ChipSelect allLabel={all} label={t('complaint.customer')} searchFrom={0} options={customerOpts} value={filters.customerId} onChange={(v) => setFilter('customerId', v || undefined)} />
          <ChipSelect allLabel={all} label={t('inspect.item')} searchFrom={0} options={itemOpts} value={filters.itemNo} onChange={(v) => setFilter('itemNo', v || undefined)} />
        </FilterBar>
      </div>
    </>
  );
}

/** Downloads a CSV; errors as a toast. */
export function ExportButton({ file, label, className, variant = 'ghost', iconOnly }: { file: () => Promise<FileDownload>; label: string; className?: string; variant?: 'ghost' | 'secondary'; iconOnly?: boolean }) {
  const toast = useToast();
  const run = useMutation({ mutationFn: file, onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  return (
    <Button className={className} variant={variant} size="sm" icon="download" loading={run.isPending} onClick={() => run.mutate()} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined}>
      {iconOnly ? 'CSV' : label}
    </Button>
  );
}

// ----- KPI tile -----

export interface KpiProps {
  label: string;
  hint: string;
  kind: Kind;
  current: number | null;
  previous: number | null;
  /** Which way is good; null when a change is neither good nor bad (volume). */
  good: 'up' | 'down' | null;
  currency?: string;
  /** Drill-down: the records behind the figure. */
  to?: string;
}

/** A card that is a link when it has somewhere to go. */
function TileCard({ to, label, children }: { to?: string; label: string; children: ReactNode }) {
  const { t } = useI18n();
  if (!to) {
    return (
      <Card pad className="kpi">
        {children}
      </Card>
    );
  }
  return (
    <Link to={to} className="kpi-link" aria-label={`${label}. ${t('dash.openRecords')}`}>
      <Card pad className="kpi kpi--link">
        {children}
      </Card>
    </Link>
  );
}

export function KpiTile({ label, hint, kind, current, previous, good, currency, to }: KpiProps) {
  const { t } = useI18n();
  let delta: { text: string; tone: 'good' | 'bad' | 'flat'; word: string } | null = null;
  if (current !== null && previous !== null) {
    const raw = current - previous;
    const diff = Math.round(raw * 100) / 100;
    const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';
    const abs = Math.abs(diff);
    const amount =
      kind === 'pct' ? t('dash.pts', { n: formatNumber(abs, 1) }) : kind === 'hours' ? duration(t, abs) : kind === 'per100' ? formatNumber(abs, 2) : kind === 'money' ? money(abs, currency ?? 'DKK') : formatNumber(abs, kind === 'days' ? 1 : 0);
    const tone = diff === 0 || good === null ? 'flat' : diff > 0 === (good === 'up') ? 'good' : 'bad';
    delta = { text: `${diff > 0 ? '▲' : diff < 0 ? '▼' : ''} ${sign}${amount}`.trim(), tone, word: tone === 'good' ? t('dash.better') : tone === 'bad' ? t('dash.worse') : diff === 0 ? t('dash.unchanged') : '' };
  }
  return (
    <TileCard to={to} label={label}>
      <h2 className="kpi__label">{label}</h2>
      <p className="kpi__value" title={kind === 'money' && current !== null ? formatMoney(current, currency ?? 'DKK') : undefined}>
        {format(t, kind, current, currency)}
      </p>
      <p className="kpi__delta">
        {delta ? (
          <>
            <span className={`kpi__change kpi__change--${delta.tone}`}>
              {delta.text}
              {delta.word ? <span className="sr-only"> ({delta.word})</span> : null}
            </span>
            <span className="secondary">{t('dash.previous', { value: format(t, kind, previous, currency) })}</span>
          </>
        ) : (
          <span className="secondary">{previous === null && current !== null ? t('dash.noPrevious') : ' '}</span>
        )}
      </p>
      <p className="kpi__hint">{hint}</p>
    </TileCard>
  );
}

/** A tile without a comparison (counts now, a rating). */
export function StatTile({ label, value, hint, tone, to }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'bad'; to?: string }) {
  return (
    <TileCard to={to} label={label}>
      <h2 className="kpi__label">{label}</h2>
      <p className={`kpi__value${tone === 'bad' ? ' kpi__value--bad' : ''}`}>{value}</p>
      {hint ? <p className="kpi__hint">{hint}</p> : null}
    </TileCard>
  );
}

// ----- Charts (CSS bars with text values; a table view for trends) -----

export interface ColumnPoint {
  key: string;
  label: string;
  longLabel: string;
  value: number | null;
  display: string;
}

/** One column per month, value on top; a column can be clicked to look at that month only. */
export function Columns({ labelledBy, points, max, metricLabel, onPick }: { labelledBy: string; points: ColumnPoint[]; max: number; metricLabel: string; onPick?: (key: string) => void }) {
  const { t } = useI18n();
  return (
    <ol className={`cols${points.length > 8 ? ' cols--dense' : ''}`} aria-labelledby={labelledBy}>
      {points.map((p) => {
        const body = (
          <>
            <span className="cols__value">{p.display}</span>
            <span className="cols__track" aria-hidden="true">
              {p.value !== null ? <span className="cols__bar" style={{ height: `${Math.max(p.value > 0 ? 2 : 0, (p.value / Math.max(max, 1e-9)) * 100)}%` }} /> : null}
            </span>
            <span className="cols__label">
              <span aria-hidden="true">{p.label}</span>
              <span className="sr-only">{`${p.longLabel}: ${metricLabel} ${p.display}`}</span>
            </span>
          </>
        );
        return (
          <li key={p.key} className="cols__col">
            {onPick ? (
              <button type="button" className="cols__btn" title={t('dash.showMonth', { month: p.longLabel })} onClick={() => onPick(p.key)}>
                {body}
                <span className="sr-only">. {t('dash.showMonth', { month: p.longLabel })}</span>
              </button>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** A monthly trend card with a metric switch, the columns and a table view. */
export function TrendCard<M extends string, P extends { month: string }>({
  id,
  title,
  points,
  metrics,
  initial,
  value,
  display,
  columns,
  action,
  scale,
  onMonth,
}: {
  id: string;
  title: string;
  points: P[];
  metrics: Record<M, string>;
  initial: M;
  value: (p: P, metric: M) => number | null;
  display: (v: number | null, metric: M) => string;
  columns: Column<P>[];
  action?: ReactNode;
  /** Upper end of the scale (100 for percentages); default the largest value. */
  scale?: (metric: M) => number | undefined;
  /** Drill-down: narrow the dashboard to one month. */
  onMonth?: (month: string) => void;
}) {
  const { t } = useI18n();
  const month = useMonthLabel();
  const [metric, setMetric] = useState<M>(initial);
  const values = points.map((p) => value(p, metric));
  const max = scale?.(metric) ?? Math.max(1, ...values.map((v) => v ?? 0));
  return (
    <Card pad className="dash-card dash-card--wide">
      <CardTitle id={id} action={action}>
        {title}
      </CardTitle>
      <div className="dash-seg-wrap">
        <Segmented size="sm" ariaLabel={title} options={(Object.keys(metrics) as M[]).map((m) => ({ value: m, label: metrics[m] }))} value={metric} onChange={setMetric} />
      </div>
      <Columns
        labelledBy={id}
        metricLabel={metrics[metric]}
        max={max}
        onPick={points.length > 1 ? onMonth : undefined}
        points={points.map((p, i) => ({ key: p.month, label: month(p.month), longLabel: month(p.month, true), value: values[i] ?? null, display: display(values[i] ?? null, metric) }))}
      />
      {onMonth && points.length > 1 ? <p className="caption dash-hint">{t('dash.monthHint')}</p> : null}
      <details className="dash-details">
        <summary>{t('dash.showTable')}</summary>
        <Table caption={title} columns={[{ key: 'month', header: t('dash.month'), render: (p: P) => month(p.month, true) }, ...columns]} rows={points} rowKey={(p) => p.month} />
      </details>
    </Card>
  );
}

export interface BarRow {
  key: string;
  label: ReactNode;
  value: number;
  display: string;
  /** Second number (e.g. cumulative % or share). */
  secondary?: string;
  strong?: boolean;
  /** Drill-down: the records behind the bar. */
  to?: string;
  /** Drill-down: narrow the dashboard instead (e.g. to a site). */
  onPick?: () => void;
}

/** Horizontal bars with the values as text (Pareto style); a bar opens what it counts. */
export function Bars({ labelledBy, rows, headers }: { labelledBy: string; rows: BarRow[]; headers: [string, string, string?] }) {
  const navigate = useNavigate();
  const max = Math.max(1e-9, ...rows.map((r) => r.value));
  return (
    <table className="bars" aria-labelledby={labelledBy}>
      <thead className="sr-only">
        <tr>
          <th scope="col">{headers[0]}</th>
          <th scope="col">{headers[1]}</th>
          {headers[2] ? <th scope="col">{headers[2]}</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const pick = r.to ? () => navigate(r.to!) : r.onPick;
          return (
            <tr key={r.key} className={pick ? 'bars__row--click' : undefined} onClick={pick}>
              <th scope="row" className="bars__label">
                <span className="bars__name">
                  {r.to ? (
                    <Link to={r.to} onClick={(e) => e.stopPropagation()}>
                      {r.label}
                    </Link>
                  ) : r.onPick ? (
                    <button
                      type="button"
                      className="link-btn bars__pick"
                      onClick={(e) => {
                        e.stopPropagation();
                        r.onPick?.();
                      }}
                    >
                      {r.label}
                    </button>
                  ) : (
                    r.label
                  )}
                </span>
                <span className="bars__track" aria-hidden="true">
                  <span className={`bars__bar${r.strong ? ' bars__bar--strong' : ''}`} style={{ width: `${Math.max(0, (r.value / max) * 100)}%` }} />
                </span>
              </th>
              <td className="num bars__num">{r.display}</td>
              {headers[2] ? <td className="num bars__num secondary">{r.secondary ?? ''}</td> : null}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export interface Part {
  key: string;
  label: string;
  value: number;
  color: string;
  /** Drill-down: the records behind the segment. */
  to?: string;
}

/** 100 % stacked bar with a legend; a segment or legend entry opens what it counts. */
export function Split({ id, title, parts, empty, display, action }: { id: string; title: string; parts: Part[]; empty: string; display?: (v: number) => string; action?: ReactNode }) {
  const navigate = useNavigate();
  const total = parts.reduce((n, p) => n + p.value, 0);
  const show = display ?? ((v: number) => formatNumber(v, 2));
  return (
    <Card pad className="dash-card">
      <CardTitle id={id} action={action}>
        {title}
      </CardTitle>
      {total === 0 ? (
        <EmptyState compact title={empty} />
      ) : (
        <>
          <div className="dash-stack" aria-hidden="true">
            {parts
              .filter((p) => p.value > 0)
              .map((p) => (
                <span
                  key={p.key}
                  className={`dash-stack__seg${p.to ? ' dash-stack__seg--click' : ''}`}
                  style={{ flexGrow: p.value, background: p.color }}
                  title={`${p.label}: ${show(p.value)}`}
                  onClick={p.to ? () => navigate(p.to!) : undefined}
                />
              ))}
          </div>
          <ul className="legend" aria-labelledby={id}>
            {parts.map((p) => (
              <li key={p.key}>
                <span className="legend__dot" style={{ background: p.color }} aria-hidden="true" />
                <span className="legend__label">{p.to && p.value > 0 ? <Link to={p.to}>{p.label}</Link> : p.label}</span>
                <span className="num">{show(p.value)}</span>
                <span className="num secondary">{pct(Math.round((p.value / total) * 1000) / 10)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** A small "filtered by" note with a way back, for tables whose heading filters are in use. */
export function FilterNote({ count, onClear }: { count: number; onClear: () => void }) {
  const { t } = useI18n();
  if (count === 0) return null;
  return (
    <p className="caption dash-filter-note">
      <Icon name="filter" size={12} /> {t('filter.headingFilters', { n: count })}{' '}
      <button type="button" className="link-btn" onClick={onClear}>
        {t('filter.clearAll')}
      </button>
    </p>
  );
}
