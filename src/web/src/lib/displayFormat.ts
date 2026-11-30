// Number and date display in the user's language. `setDisplayLanguage` is called by the
// I18nProvider, so every page formats in the language it is shown in. Numbers are always sent to
// the API as JSON numbers; this module only formats and parses text. A Danish, Polish or Italian
// user types a decimal comma ("12,6"); an English user a decimal point.
import type { LanguageCode, NumberFormat } from '../api/types';

const NUMBER_FORMATS: Record<LanguageCode, NumberFormat> = { en: 'en-GB', da: 'da-DK', pl: 'pl-PL', it: 'it-IT' };
const LOCALES: Record<LanguageCode, string> = { en: 'en-GB', da: 'da-DK', pl: 'pl-PL', it: 'it-IT' };

let numberFormat: NumberFormat = 'en-GB';
let locale = 'en-GB';

export function setDisplayLanguage(language: LanguageCode): void {
  numberFormat = NUMBER_FORMATS[language] ?? 'en-GB';
  locale = LOCALES[language] ?? 'en-GB';
}
export const currentNumberFormat = (): NumberFormat => numberFormat;
/** The BCP 47 locale of the display language, for Intl formatting. */
export const currentLocale = (): string => locale;

export interface Separators {
  group: string;
  decimal: string;
}
export function separators(fmt: NumberFormat = numberFormat): Separators {
  if (fmt === 'pl-PL') return { group: '\u00a0', decimal: ',' };
  return fmt === 'da-DK' || fmt === 'it-IT' ? { group: '.', decimal: ',' } : { group: ',', decimal: '.' };
}

function group(digits: string, sep: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

/** 1250000.5 -> "1,250,000.5" / "1.250.000,5". `maxFraction` rounds. */
export function formatNumber(n: number, maxFraction = 0, fmt: NumberFormat = numberFormat): string {
  if (!Number.isFinite(n)) return String(n);
  const { group: g, decimal } = separators(fmt);
  const fixed = Math.abs(n).toFixed(maxFraction);
  const [int = '0', frac = ''] = fixed.split('.');
  const trimmed = frac.replace(/0+$/, '');
  return `${n < 0 && Number(fixed) !== 0 ? '-' : ''}${group(int, g)}${trimmed ? decimal + trimmed : ''}`;
}

/**
 * Canonical text ("1250000.5", what the form state keeps) -> display text in the format, while
 * typing too: a trailing decimal separator and trailing zeros after it are kept.
 */
export function displayAmount(canonical: string, fmt: NumberFormat = numberFormat): string {
  if (!canonical) return '';
  const { group: g, decimal } = separators(fmt);
  const neg = canonical.startsWith('-');
  const [int = '', frac] = canonical.replace('-', '').split('.');
  const intPart = int === '' && frac !== undefined ? '0' : group(int.replace(/^0+(?=\d)/, ''), g);
  return `${neg ? '-' : ''}${intPart}${frac !== undefined ? decimal + frac : ''}`;
}

/**
 * Display text as typed -> canonical text. Group separators and spaces are dropped; the format's
 * decimal separator becomes "."; anything else that is not a digit is dropped. `decimals` = how
 * many fraction digits are allowed (0 for whole numbers).
 */
export function canonicalAmount(text: string, decimals = 2, fmt: NumberFormat = numberFormat): string {
  const { decimal } = separators(fmt);
  let out = '';
  let seenDecimal = false;
  let frac = 0;
  for (const [i, ch] of [...text].entries()) {
    if (ch >= '0' && ch <= '9') {
      if (seenDecimal) {
        if (frac >= decimals) continue;
        frac += 1;
      }
      out += ch;
    } else if (ch === decimal && decimals > 0 && !seenDecimal) {
      seenDecimal = true;
      out += '.';
    } else if (ch === '-' && i === 0) out += '-';
  }
  return out;
}

/** Parses display text in the format to a number (null when empty, NaN when invalid). */
export function parseDisplayAmount(text: string, fmt: NumberFormat = numberFormat): number | null {
  const t = text.trim();
  if (t === '') return null;
  const { group: g, decimal } = separators(fmt);
  const plain = t.split(g).join('').replace(/\s/g, '').replace(decimal, '.');
  if (!/^-?\d+(\.\d+)?$/.test(plain)) return Number.NaN;
  return Number(plain);
}

/**
 * Where the caret belongs after reformatting: after the same number of significant characters
 * (digits, decimal separator, minus) as before it in the raw text.
 */
export function caretAfterFormat(raw: string, rawCaret: number, formatted: string, fmt: NumberFormat = numberFormat): number {
  const { decimal } = separators(fmt);
  const significant = (ch: string) => (ch >= '0' && ch <= '9') || ch === decimal || ch === '-';
  let count = 0;
  for (let i = 0; i < rawCaret && i < raw.length; i += 1) if (significant(raw[i] as string)) count += 1;
  if (count === 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (significant(formatted[i] as string)) seen += 1;
    if (seen === count) return i + 1;
  }
  return formatted.length;
}

/** A UTC calendar date in the display language: "15 Dec 2026", "15. dec. 2026", "15 gru 2026". */
export function formatDateIn(d: Date, loc: string = locale): string {
  return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

/** A moment in the browser's time zone in the display language: "15 Dec 2026, 14:05". */
export function formatDateTimeIn(d: Date, loc: string = locale): string {
  const date = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
