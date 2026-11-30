// Non-component helpers of the dashboards: filters in the address, periods, formatting, supplier sort.
import { useSearchParams } from 'react-router-dom';
import type { DashboardQuery, SupplierRating, SupplierScore } from '../../api/types';
import { useI18n, type MessageKey, type Translate } from '../../i18n';
import { addDays, addMonths, todayIso } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { formatMoney, formatMoneyCompact, type Tone } from '../../lib/format';
import { CRITICAL_PENALTY, OVERDUE_CAPA_PENALTY } from '../../lib/kpi';

// ----- Period and filters -----

export type Preset = '30d' | '90d' | '6m' | '12m' | 'ytd';
export const PRESETS: { value: Preset; label: MessageKey }[] = [
  { value: '30d', label: 'dash.p30' },
  { value: '90d', label: 'dash.p90' },
  { value: '6m', label: 'dash.p6m' },
  { value: '12m', label: 'dash.p12m' },
  { value: 'ytd', label: 'dash.ytd' },
];

/** The period of a preset, ending today (both days inclusive). */
export function presetRange(preset: Preset, today = todayIso()): { from: string; to: string } {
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

/** Address parameter of each filter. */
const PARAM = { siteId: 'site', inspectionTypeId: 'type', productTypeId: 'product', supplierId: 'supplier' } as const;
type FilterKey = keyof typeof PARAM;

/** The dashboard filters, kept in the address so the tabs and the supplier drill-in share them. */
export function useDashboardFilters() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('p');
  const preset: Preset = PRESETS.some((p) => p.value === raw) ? (raw as Preset) : '90d';
  const filters: Pick<DashboardQuery, FilterKey> = {
    siteId: params.get(PARAM.siteId) || undefined,
    inspectionTypeId: params.get(PARAM.inspectionTypeId) || undefined,
    productTypeId: params.get(PARAM.productTypeId) || undefined,
    supplierId: params.get(PARAM.supplierId) || undefined,
  };
  const update = (key: string, value: string | undefined) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  return {
    preset,
    filters,
    query: { ...presetRange(preset), ...filters } as DashboardQuery,
    setPreset: (p: Preset) => update('p', p === '90d' ? undefined : p),
    setFilter: (key: FilterKey, value: string | undefined) => update(PARAM[key], value),
  };
}

// ----- Formatting -----

export const pct = (v: number | null) => (v === null ? '–' : `${formatNumber(v, 1)} %`);
export const dec = (v: number | null) => (v === null ? '–' : formatNumber(v, 2));

export function duration(t: Translate, hours: number | null): string {
  if (hours === null) return '–';
  return hours >= 48 ? t('dash.days', { n: formatNumber(hours / 24, 1) }) : t('dash.hours', { n: formatNumber(hours, 1) });
}

/** Money in tiles and bars: whole units, compact from 100,000 so it fits a phone tile. */
export function money(v: number | null, currency: string): string {
  if (v === null) return '–';
  return Math.abs(v) >= 100_000 ? formatMoneyCompact(v, currency) : formatMoney(v, currency);
}

export type Kind = 'count' | 'pct' | 'per100' | 'hours' | 'money' | 'days';

export function format(t: Translate, kind: Kind, v: number | null, currency = 'DKK'): string {
  if (kind === 'pct') return pct(v);
  if (kind === 'per100') return dec(v);
  if (kind === 'hours') return duration(t, v);
  if (kind === 'money') return money(v, currency);
  if (kind === 'days') return v === null ? '–' : t('dash.days', { n: formatNumber(v, 1) });
  return v === null ? '–' : formatNumber(v);
}

export function useMonthLabel(): (yearMonth: string, long?: boolean) => string {
  const { language } = useI18n();
  return (ym, long) => {
    const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1));
    const month = new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' }).format(d).replace('.', '');
    return long ? `${month} ${ym.slice(0, 4)}` : month;
  };
}

export const RATING_TONE: Record<SupplierRating, Tone> = { A: 'green', B: 'blue', C: 'amber', D: 'red' };

/** The rating formula as a sentence (shown under the title and on the supplier page). */
export function useRatingHint(): string {
  const { t } = useI18n();
  return t('sup.formula', { critical: CRITICAL_PENALTY, overdue: OVERDUE_CAPA_PENALTY });
}

type SortKey = 'score' | 'name' | 'inspections' | 'passRate' | 'per100' | 'critical' | 'copq' | 'capas';
const value: Record<SortKey, (s: SupplierScore) => number | string | null> = {
  score: (s) => s.score,
  name: (s) => s.name.toLowerCase(),
  inspections: (s) => s.kpis.completed,
  passRate: (s) => s.kpis.passRate,
  per100: (s) => s.kpis.defectsPer100,
  critical: (s) => s.critical,
  copq: (s) => s.copq,
  capas: (s) => s.openCapas * 1000 + s.overdueCapas,
};

/** Sorted by a field; `-field` is descending. Suppliers without a value go last either way. */
export function sortSuppliers(rows: SupplierScore[], sort: string): SupplierScore[] {
  const desc = sort.startsWith('-');
  const key = (desc ? sort.slice(1) : sort) as SortKey;
  const get = value[key] ?? value.score;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x === null || y === null) return x === y ? a.name.localeCompare(b.name) : x === null ? 1 : -1;
    const c = x < y ? -1 : x > y ? 1 : 0;
    return (desc ? -c : c) || a.name.localeCompare(b.name);
  });
}

