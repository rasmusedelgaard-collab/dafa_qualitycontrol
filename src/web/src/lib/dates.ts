import { formatDateIn, formatDateTimeIn } from './displayFormat';
// Date helpers. Calendar dates are ISO `yyyy-MM-dd` strings and are treated as calendar dates
// (UTC arithmetic, no time zones); moments (`...T14:05:00Z`) are shown in the browser's time zone.
// Month names follow the display language (lib/displayFormat).

const DAY_MS = 86_400_000;

export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function toUtc(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`);
}

function fromUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Today's date in the user's local calendar, as ISO. */
export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(iso: string, days: number): string {
  return fromUtc(new Date(toUtc(iso).getTime() + days * DAY_MS));
}

/** Adds calendar months, clamping to the last day of the target month (31 Jan + 1 = 28/29 Feb). */
export function addMonths(iso: string, months: number): string {
  const d = toUtc(iso);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return fromUtc(target);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / DAY_MS);
}

/** "15 Dec 2026" (English), "15. dec. 2026" (Danish), ... A date-time string is cut to its date. */
export function formatDate(iso: string | null | undefined, fallback = '–'): string {
  if (!iso) return fallback;
  const d = toUtc(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return formatDateIn(d);
}

/** "15 Dec 2026, 14:05" in the browser's time zone and the display language. */
export function formatDateTime(isoDateTime: string | null | undefined, fallback = '–'): string {
  if (!isoDateTime) return fallback;
  const d = new Date(isoDateTime);
  if (Number.isNaN(d.getTime())) return fallback;
  return formatDateTimeIn(d);
}
