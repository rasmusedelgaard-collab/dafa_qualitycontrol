// Building blocks of the dashboards (quality, cost of poor quality, suppliers): the filters kept in
// the address (so the tabs and the supplier drill-in share them), the section tabs, KPI tiles and
// the CSS bar charts with their values as text.
import { useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import type { FileDownload } from '../../api/types';
import { useLookups, useSites } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, EmptyState, Segmented, Table, useToast, type Column } from '../../components';
import { useI18n, useText } from '../../i18n';
import { formatNumber } from '../../lib/displayFormat';
import { formatMoney, saveBlob } from '../../lib/format';
import { duration, format, money, pct, PRESETS, useDashboardFilters, useMonthLabel, type Kind } from './dashboardUtils';

export type DashboardSection = 'quality' | 'copq' | 'suppliers';
const SECTION_PATH: Record<DashboardSection, string> = { quality: '/dashboards', copq: '/dashboards/copq', suppliers: '/dashboards/suppliers' };

/** Page head of every dashboard: title, subtitle, section tabs, filters and the export button. */
export function DashboardHead({
  section,
  title,
  subtitle,
  exportFile,
  exportLabel,
  hideSupplier,
  back,
}: {
  section: DashboardSection;
  title: string;
  subtitle?: ReactNode;
  /** The CSV of the page; the button is disabled until the data is there. */
  exportFile?: () => Promise<FileDownload>;
  exportLabel?: string;
  /** The supplier drill-in has its supplier fixed. */
  hideSupplier?: boolean;
  back?: ReactNode;
}) {
  const { t } = useI18n();
  const text = useText();
  const navigate = useNavigate();
  const location = useLocation();
  const sites = useSites();
  const { inspectionTypes, productTypes, suppliers } = useLookups();
  const { preset, filters, setPreset, setFilter } = useDashboardFilters();
  const all = t('inspect.all');
  const sectionLabel: Record<DashboardSection, string> = { quality: t('dash.title'), copq: t('copq.title'), suppliers: t('sup.title') };
  return (
    <>
      <header className="page-head page-head--stack">
        {back}
        <h1 className="h1">{title}</h1>
        {subtitle ? <p className="secondary">{subtitle}</p> : null}
      </header>
      {back ? null : (
        <div className="dash-scroll dash-tabs">
          <Segmented<DashboardSection>
            mode="tabs"
            ariaLabel={t('nav.dashboards')}
            options={(Object.keys(SECTION_PATH) as DashboardSection[]).map((s) => ({ value: s, label: sectionLabel[s] }))}
            value={section}
            onChange={(s) => navigate({ pathname: SECTION_PATH[s], search: location.search })}
          />
        </div>
      )}
      <div className="toolbar dash-toolbar">
        <div className="dash-scroll">
          <Segmented size="sm" ariaLabel={t('dash.period')} options={PRESETS.map((p) => ({ value: p.value, label: t(p.label) }))} value={preset} onChange={setPreset} />
        </div>
        {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={sites.map((s) => ({ value: s.id, label: s.code }))} value={filters.siteId} onChange={(v) => setFilter('siteId', v || undefined)} /> : null}
        <ChipSelect allLabel={all} label={t('inspect.type')} options={inspectionTypes.filter((x) => x.isActive).map((x) => ({ value: x.id, label: text(x.name) }))} value={filters.inspectionTypeId} onChange={(v) => setFilter('inspectionTypeId', v || undefined)} />
        <ChipSelect allLabel={all} label={t('dash.productType')} options={productTypes.filter((x) => x.isActive).map((x) => ({ value: x.id, label: text(x.name) }))} value={filters.productTypeId} onChange={(v) => setFilter('productTypeId', v || undefined)} />
        {hideSupplier ? null : (
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={suppliers.map((x) => ({ value: x.id, label: x.name }))} value={filters.supplierId} onChange={(v) => setFilter('supplierId', v || undefined)} />
        )}
        {exportFile ? <ExportButton className="dash-export" file={exportFile} label={exportLabel ?? t('dash.export')} variant="secondary" /> : null}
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
}

export function KpiTile({ label, hint, kind, current, previous, good, currency }: KpiProps) {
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
    <Card pad className="kpi">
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
    </Card>
  );
}

/** A tile without a comparison (counts now, a rating). */
export function StatTile({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'bad' }) {
  return (
    <Card pad className="kpi">
      <h2 className="kpi__label">{label}</h2>
      <p className={`kpi__value${tone === 'bad' ? ' kpi__value--bad' : ''}`}>{value}</p>
      {hint ? <p className="kpi__hint">{hint}</p> : null}
    </Card>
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

/** One column per month, value on top. */
export function Columns({ labelledBy, points, max, metricLabel }: { labelledBy: string; points: ColumnPoint[]; max: number; metricLabel: string }) {
  return (
    <div className="dash-scroll">
      <ol className="cols" aria-labelledby={labelledBy} style={{ minWidth: points.length * 34 }}>
        {points.map((p) => (
          <li key={p.key} className="cols__col">
            <span className="cols__value">{p.display}</span>
            <span className="cols__track" aria-hidden="true">
              {p.value !== null ? <span className="cols__bar" style={{ height: `${Math.max(p.value > 0 ? 2 : 0, (p.value / Math.max(max, 1e-9)) * 100)}%` }} /> : null}
            </span>
            <span className="cols__label">
              <span aria-hidden="true">{p.label}</span>
              <span className="sr-only">{`${p.longLabel}: ${metricLabel} ${p.display}`}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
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
      <div className="dash-scroll">
        <Segmented size="sm" ariaLabel={title} options={(Object.keys(metrics) as M[]).map((m) => ({ value: m, label: metrics[m] }))} value={metric} onChange={setMetric} />
      </div>
      <Columns
        labelledBy={id}
        metricLabel={metrics[metric]}
        max={max}
        points={points.map((p, i) => ({ key: p.month, label: month(p.month), longLabel: month(p.month, true), value: values[i] ?? null, display: display(values[i] ?? null, metric) }))}
      />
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
}

/** Horizontal bars with the values as text (Pareto style). */
export function Bars({ labelledBy, rows, headers }: { labelledBy: string; rows: BarRow[]; headers: [string, string, string?] }) {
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
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row" className="bars__label">
              <span className="bars__name">{r.label}</span>
              <span className="bars__track" aria-hidden="true">
                <span className={`bars__bar${r.strong ? ' bars__bar--strong' : ''}`} style={{ width: `${Math.max(0, (r.value / max) * 100)}%` }} />
              </span>
            </th>
            <td className="num bars__num">{r.display}</td>
            {headers[2] ? <td className="num bars__num secondary">{r.secondary ?? ''}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface Part {
  key: string;
  label: string;
  value: number;
  color: string;
}

/** 100 % stacked bar with a legend. */
export function Split({ id, title, parts, empty, display, action }: { id: string; title: string; parts: Part[]; empty: string; display?: (v: number) => string; action?: ReactNode }) {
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
                <span key={p.key} className="dash-stack__seg" style={{ flexGrow: p.value, background: p.color }} title={`${p.label}: ${show(p.value)}`} />
              ))}
          </div>
          <ul className="legend" aria-labelledby={id}>
            {parts.map((p) => (
              <li key={p.key}>
                <span className="legend__dot" style={{ background: p.color }} aria-hidden="true" />
                <span className="legend__label">{p.label}</span>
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
