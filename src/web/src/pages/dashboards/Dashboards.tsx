import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import type { DashboardQuery, InspectorWorkload, KpiSet, ParetoRow, QualityDashboard, SiteKpi } from '../../api/types';
import { permissions, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, EmptyState, ErrorState, Segmented, SkeletonRows, Table, useToast, type Column } from '../../components';
import { useI18n, useText, type MessageKey, type Translate } from '../../i18n';
import { addDays, addMonths, formatDate, todayIso } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { saveBlob } from '../../lib/format';

type Preset = '30d' | '90d' | '6m' | '12m' | 'ytd';
const PRESETS: { value: Preset; label: MessageKey }[] = [
  { value: '30d', label: 'dash.p30' },
  { value: '90d', label: 'dash.p90' },
  { value: '6m', label: 'dash.p6m' },
  { value: '12m', label: 'dash.p12m' },
  { value: 'ytd', label: 'dash.ytd' },
];

/** The period of a preset, ending today (both days inclusive). */
function presetRange(preset: Preset, today = todayIso()): { from: string; to: string } {
  switch (preset) {
    case '30d':
      return { from: addDays(today, -29), to: today };
    case '90d':
      return { from: addDays(today, -89), to: today };
    case '6m':
      return { from: addDays(addMonths(today, -6), 1), to: today };
    case '12m':
      return { from: addDays(addMonths(today, -12), 1), to: today };
    case 'ytd':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

// ----- Formatting -----

const pct = (v: number | null) => (v === null ? '–' : `${formatNumber(v, 1)} %`);
const dec = (v: number | null) => (v === null ? '–' : formatNumber(v, 2));

function duration(t: Translate, hours: number | null): string {
  if (hours === null) return '–';
  return hours >= 48 ? t('dash.days', { n: formatNumber(hours / 24, 1) }) : t('dash.hours', { n: formatNumber(hours, 1) });
}

type Kind = 'count' | 'pct' | 'per100' | 'hours';

function format(t: Translate, kind: Kind, v: number | null): string {
  if (kind === 'pct') return pct(v);
  if (kind === 'per100') return dec(v);
  if (kind === 'hours') return duration(t, v);
  return v === null ? '–' : formatNumber(v);
}

function useMonthLabel(): (yearMonth: string, long?: boolean) => string {
  const { language } = useI18n();
  return (ym, long) => {
    const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1));
    const month = new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' }).format(d).replace('.', '');
    return long ? `${month} ${ym.slice(0, 4)}` : month;
  };
}

// ----- KPI tile -----

interface KpiProps {
  label: string;
  hint: string;
  kind: Kind;
  current: number | null;
  previous: number | null;
  /** Which way is good; null when a change is neither good nor bad (volume). */
  good: 'up' | 'down' | null;
}

function KpiTile({ label, hint, kind, current, previous, good }: KpiProps) {
  const { t } = useI18n();
  let delta: { text: string; tone: 'good' | 'bad' | 'flat'; word: string } | null = null;
  if (current !== null && previous !== null) {
    const raw = current - previous;
    const diff = Math.round(raw * 100) / 100;
    const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';
    const abs = Math.abs(diff);
    const amount = kind === 'pct' ? t('dash.pts', { n: formatNumber(abs, 1) }) : kind === 'hours' ? duration(t, abs) : kind === 'per100' ? formatNumber(abs, 2) : formatNumber(abs);
    const tone = diff === 0 || good === null ? 'flat' : (diff > 0) === (good === 'up') ? 'good' : 'bad';
    delta = { text: `${diff > 0 ? '▲' : diff < 0 ? '▼' : ''} ${sign}${amount}`.trim(), tone, word: tone === 'good' ? t('dash.better') : tone === 'bad' ? t('dash.worse') : diff === 0 ? t('dash.unchanged') : '' };
  }
  return (
    <Card pad className="kpi">
      <h2 className="kpi__label">{label}</h2>
      <p className="kpi__value">{format(t, kind, current)}</p>
      <p className="kpi__delta">
        {delta ? (
          <>
            <span className={`kpi__change kpi__change--${delta.tone}`}>
              {delta.text}
              {delta.word ? <span className="sr-only"> ({delta.word})</span> : null}
            </span>
            <span className="secondary">{t('dash.previous', { value: format(t, kind, previous) })}</span>
          </>
        ) : (
          <span className="secondary">{previous === null && current !== null ? t('dash.noPrevious') : ' '}</span>
        )}
      </p>
      <p className="kpi__hint">{hint}</p>
    </Card>
  );
}

// ----- Charts (CSS bars with text values; a table view for the trend) -----

type TrendMetric = 'passRate' | 'firstPassYield' | 'defectsPer100' | 'completed';

function TrendChart({ data }: { data: QualityDashboard }) {
  const { t } = useI18n();
  const month = useMonthLabel();
  const [metric, setMetric] = useState<TrendMetric>('passRate');
  const kind: Kind = metric === 'completed' ? 'count' : metric === 'defectsPer100' ? 'per100' : 'pct';
  const value = (k: KpiSet) => (metric === 'completed' ? k.completed : k[metric]);
  const values = data.trend.map((p) => value(p.kpis));
  const max = kind === 'pct' ? 100 : Math.max(1, ...values.map((v) => v ?? 0));
  const metricLabel: Record<TrendMetric, string> = { passRate: t('dash.passRate'), firstPassYield: t('dash.fpy'), defectsPer100: t('dash.per100'), completed: t('dash.inspections') };
  const columns: Column<QualityDashboard['trend'][number]>[] = [
    { key: 'month', header: t('dash.month'), render: (p) => month(p.month, true) },
    { key: 'completed', header: t('dash.completedShort'), className: 'num', render: (p) => formatNumber(p.kpis.completed) },
    { key: 'pass', header: t('dash.passRate'), className: 'num', render: (p) => pct(p.kpis.passRate) },
    { key: 'fpy', header: t('dash.fpy'), className: 'num', render: (p) => pct(p.kpis.firstPassYield) },
    { key: 'per100', header: t('dash.per100'), className: 'num', render: (p) => dec(p.kpis.defectsPer100) },
  ];
  return (
    <Card pad className="dash-card dash-card--wide">
      <CardTitle id="dash-trend">{t('dash.trend')}</CardTitle>
      <div className="dash-scroll">
        <Segmented size="sm" ariaLabel={t('dash.trend')} options={(Object.keys(metricLabel) as TrendMetric[]).map((m) => ({ value: m, label: metricLabel[m] }))} value={metric} onChange={setMetric} />
      </div>
      <div className="dash-scroll">
        <ol className="cols" aria-labelledby="dash-trend" style={{ minWidth: data.trend.length * 34 }}>
          {data.trend.map((p) => {
            const v = value(p.kpis);
            return (
              <li key={p.month} className="cols__col">
                <span className="cols__value">{format(t, kind, v)}</span>
                <span className="cols__track" aria-hidden="true">
                  {v !== null ? <span className="cols__bar" style={{ height: `${Math.max(v > 0 ? 2 : 0, (v / max) * 100)}%` }} /> : null}
                </span>
                <span className="cols__label">
                  <span aria-hidden="true">{month(p.month)}</span>
                  <span className="sr-only">{`${month(p.month, true)}: ${metricLabel[metric]} ${format(t, kind, v)}`}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      <details className="dash-details">
        <summary>{t('dash.showTable')}</summary>
        <Table caption={t('dash.trend')} columns={columns} rows={data.trend} rowKey={(p) => p.month} />
      </details>
    </Card>
  );
}

function Pareto({ rows }: { rows: ParetoRow[] }) {
  const { t } = useI18n();
  const text = useText();
  const max = Math.max(1, ...rows.map((r) => r.quantity));
  const label = (r: ParetoRow) => (r.isOther ? t('dash.other') : r.name ? text(r.name) : t('dash.uncatalogued'));
  return (
    <Card pad className="dash-card">
      <CardTitle id="dash-pareto">{t('dash.pareto')}</CardTitle>
      {rows.length === 0 ? (
        <EmptyState compact title={t('dash.noDefects')} />
      ) : (
        <>
          <p className="caption dash-note">{t('dash.paretoNote')}</p>
          <table className="bars" aria-labelledby="dash-pareto">
            <thead className="sr-only">
              <tr>
                <th scope="col">{t('dash.defectType')}</th>
                <th scope="col">{t('dash.quantity')}</th>
                <th scope="col">{t('dash.cumulative')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const vital = r.cumulativePercent - r.percent < 80;
                return (
                  <tr key={r.defectTypeId ?? (r.isOther ? 'other' : `none-${i}`)}>
                    <th scope="row" className="bars__label">
                      <span className="bars__name">{label(r)}</span>
                      <span className="bars__track" aria-hidden="true">
                        <span className={`bars__bar${vital ? ' bars__bar--strong' : ''}`} style={{ width: `${(r.quantity / max) * 100}%` }} />
                      </span>
                    </th>
                    <td className="num bars__num">{formatNumber(r.quantity, 2)}</td>
                    <td className="num bars__num secondary">{pct(r.cumulativePercent)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}

interface Part {
  key: string;
  label: string;
  value: number;
  color: string;
}

function Split({ id, title, parts, empty }: { id: string; title: string; parts: Part[]; empty: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <Card pad className="dash-card">
      <CardTitle id={id}>{title}</CardTitle>
      {total === 0 ? (
        <EmptyState compact title={empty} />
      ) : (
        <>
          <div className="dash-stack" aria-hidden="true">
            {parts
              .filter((p) => p.value > 0)
              .map((p) => (
                <span key={p.key} className="dash-stack__seg" style={{ flexGrow: p.value, background: p.color }} title={`${p.label}: ${formatNumber(p.value, 2)}`} />
              ))}
          </div>
          <ul className="legend" aria-labelledby={id}>
            {parts.map((p) => (
              <li key={p.key}>
                <span className="legend__dot" style={{ background: p.color }} aria-hidden="true" />
                <span className="legend__label">{p.label}</span>
                <span className="num">{formatNumber(p.value, 2)}</span>
                <span className="num secondary">{pct(Math.round((p.value / total) * 1000) / 10)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

// ----- Page -----

/** Manage › Dashboards: quality KPIs for the Group CFO and site QC managers (T14). */
export function Dashboards() {
  const api = useApi();
  const me = useMe();
  const sites = useSites();
  const { inspectionTypes } = useLookups();
  const { t } = useI18n();
  const text = useText();
  const toast = useToast();
  const [preset, setPreset] = useState<Preset>('90d');
  const [siteId, setSiteId] = useState<string | undefined>();
  const [typeId, setTypeId] = useState<string | undefined>();
  const allowed = permissions(me).canSeeDashboards;
  const query: DashboardQuery = { ...presetRange(preset), siteId, inspectionTypeId: typeId };
  const dash = useQuery({ queryKey: ['dashboards', 'quality', query], queryFn: () => api.getQualityDashboard(query), enabled: allowed, placeholderData: keepPreviousData });
  const exportCsv = useMutation({ mutationFn: () => api.exportQualityDashboard(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });

  if (!allowed) {
    return (
      <div className="page">
        <h1 className="h1">{t('nav.dashboards')}</h1>
        <EmptyState icon="chart" title={t('dash.noAccess')} />
      </div>
    );
  }

  const d = dash.data;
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
    { key: 'name', header: t('dash.inspector'), render: (w) => w.name || '–' },
    { key: 'progress', header: t('dash.inProgress'), className: 'num', render: (w) => formatNumber(w.inProgress) },
    { key: 'waiting', header: t('dash.waiting'), className: 'num', render: (w) => formatNumber(w.waitingApproval) },
    { key: 'returned', header: t('dash.returned'), className: 'num', render: (w) => formatNumber(w.returned) },
    { key: 'completed', header: t('dash.completedShort'), className: 'num', render: (w) => formatNumber(w.completed) },
  ];

  return (
    <div className="page dash">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('dash.title')}</h1>
        {d ? <p className="secondary">{t('dash.subtitle', { from: formatDate(d.from), to: formatDate(d.to), prevFrom: formatDate(d.previousFrom), prevTo: formatDate(d.previousTo) })}</p> : null}
      </header>

      <div className="toolbar dash-toolbar">
        <div className="dash-scroll">
          <Segmented size="sm" ariaLabel={t('dash.period')} options={PRESETS.map((p) => ({ value: p.value, label: t(p.label) }))} value={preset} onChange={setPreset} />
        </div>
        {sites.length > 1 ? <ChipSelect allLabel={t('inspect.all')} label={t('common.site')} options={sites.map((s) => ({ value: s.id, label: s.code }))} value={siteId} onChange={(v) => setSiteId(v || undefined)} /> : null}
        <ChipSelect allLabel={t('inspect.all')} label={t('inspect.type')} options={inspectionTypes.filter((x) => x.isActive).map((x) => ({ value: x.id, label: text(x.name) }))} value={typeId} onChange={(v) => setTypeId(v || undefined)} />
        <Button className="dash-export" variant="secondary" size="sm" icon="download" loading={exportCsv.isPending} disabled={!d} onClick={() => exportCsv.mutate()}>
          {t('dash.export')}
        </Button>
      </div>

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
            <KpiTile label={t('dash.completed')} hint={t('dash.hintCompleted')} kind="count" current={d.current.completed} previous={d.previous.completed} good={null} />
            <KpiTile label={t('dash.passRate')} hint={t('dash.hintPassRate')} kind="pct" current={d.current.passRate} previous={d.previous.passRate} good="up" />
            <KpiTile label={t('dash.fpy')} hint={t('dash.hintFpy')} kind="pct" current={d.current.firstPassYield} previous={d.previous.firstPassYield} good="up" />
            <KpiTile label={t('dash.per100')} hint={t('dash.hintPer100')} kind="per100" current={d.current.defectsPer100} previous={d.previous.defectsPer100} good="down" />
            <KpiTile label={t('dash.leadTime')} hint={t('dash.hintLead')} kind="hours" current={d.current.avgLeadTimeHours} previous={d.previous.avgLeadTimeHours} good="down" />
            <KpiTile label={t('dash.approvalWait')} hint={t('dash.hintWait')} kind="hours" current={d.current.avgApprovalWaitHours} previous={d.previous.avgApprovalWaitHours} good="down" />
            <Card pad className="kpi">
              <h2 className="kpi__label">{t('dash.open')}</h2>
              <p className="kpi__value">{formatNumber(d.open.total)}</p>
              <p className="kpi__hint">{t('dash.openSplit', { inProgress: d.open.inProgress, waiting: d.open.waitingApproval, returned: d.open.returned })}</p>
            </Card>
          </section>

          {d.current.completed === 0 ? <EmptyState compact title={t('dash.empty')} /> : null}

          <div className="dash-grid">
            <TrendChart data={d} />
            <Pareto rows={d.pareto} />
            <div className="dash-pair">
              <Split
                id="dash-results"
                title={t('dash.results')}
                empty={t('dash.empty')}
                parts={[
                  { key: 'pass', label: t('result.Pass'), value: d.results.pass, color: 'var(--dot-green)' },
                  { key: 'cond', label: t('result.ConditionalPass'), value: d.results.conditionalPass, color: 'var(--dot-amber)' },
                  { key: 'fail', label: t('result.Fail'), value: d.results.fail, color: 'var(--dot-red)' },
                ]}
              />
              <Split
                id="dash-severity"
                title={t('dash.severity')}
                empty={t('dash.noDefects')}
                parts={d.severity.map((s) => ({ key: s.severity, label: t(`severity.${s.severity}` as MessageKey), value: s.quantity, color: s.severity === 'Critical' ? 'var(--dot-red)' : s.severity === 'Major' ? 'var(--dot-amber)' : 'var(--bar-soft)' }))}
              />
            </div>
          </div>

          {d.sites.length > 1 ? (
            <Card className="dash-card">
              <div className="dash-card__head">
                <CardTitle>{t('dash.sites')}</CardTitle>
              </div>
              <Table caption={t('dash.sites')} columns={siteColumns} rows={d.sites} rowKey={(s) => s.siteId} minWidth={640} />
            </Card>
          ) : null}

          <Card className="dash-card">
            <div className="dash-card__head">
              <CardTitle>{t('dash.workload')}</CardTitle>
            </div>
            {d.inspectors.length === 0 ? <EmptyState compact title={t('dash.noWorkload')} /> : <Table caption={t('dash.workload')} columns={workloadColumns} rows={d.inspectors} rowKey={(w) => w.userId} minWidth={480} />}
          </Card>
        </>
      )}
    </div>
  );
}
