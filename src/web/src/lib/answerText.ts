// An answer as text in a language, like Reports/AnswerText.cs on the server: notifications, the
// supplier view and read-only lists show answers the same way.
import { pickText, translate } from '../i18n';
import type { LanguageCode, TemplateItem } from '../api/types';
import { range } from './checklist';

interface AnswerLike {
  outcome: string;
  numberValue: number | null;
  textValue: string | null;
  choices: string[];
}

const LOCALES: Record<LanguageCode, string> = { en: 'en-GB', da: 'da-DK', pl: 'pl-PL', it: 'it-IT' };

const num = (v: number, lang: LanguageCode) => new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 3 }).format(v);

export const withUnit = (value: string, unit: string | null | undefined) => (unit?.trim() ? `${value} ${unit}` : value);

/** The value of an answer; empty when it has none of its own (pass/fail, photo, signature). */
export function answerValue(item: TemplateItem, a: AnswerLike | null | undefined, lang: LanguageCode): string {
  if (!a) return '';
  switch (item.type) {
    case 'Measurement':
    case 'Number':
    case 'Counter':
      return a.numberValue === null ? '' : withUnit(num(a.numberValue, lang), item.unit);
    case 'Rating':
    case 'Scale':
    case 'Slider':
      return a.numberValue === null ? '' : translate(lang, 'answer.outOf', { value: num(a.numberValue, lang), max: num(range(item)[1], lang) });
    case 'Text':
    case 'Time':
      return a.textValue ?? '';
    case 'Date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.textValue ?? '');
      return m ? new Intl.DateTimeFormat(LOCALES[lang], { dateStyle: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!))) : (a.textValue ?? '');
    }
    case 'SingleChoice':
    case 'MultiChoice':
    case 'YesNo':
      return a.choices.map((id) => pickText(item.choices.find((c) => c.id === id)?.text, lang) || id).join(', ');
    default:
      return '';
  }
}

/** The answer, or its outcome (Pass, Fail, N/A) when it has no value of its own. */
export function answerText(item: TemplateItem, a: AnswerLike | null | undefined, lang: LanguageCode): string {
  const value = answerValue(item, a, lang);
  if (value || !a) return value;
  if (a.outcome === 'Pass') return translate(lang, 'inspect.pass');
  if (a.outcome === 'Fail') return translate(lang, 'inspect.fail');
  if (a.outcome === 'NotApplicable') return translate(lang, 'inspect.na');
  return '';
}
