/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { LanguageCode, Text } from '../api/types';
import { setDisplayLanguage } from '../lib/displayFormat';
import { da } from './da';
import { en, type MessageKey, type Messages } from './en';
import { it } from './it';
import { pl } from './pl';

const DICTIONARIES: Record<LanguageCode, Messages> = { en, da, pl, it };

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Looks up a key in the language, falling back to English; `{name}` placeholders are filled in. */
export function translate(language: LanguageCode, key: MessageKey, vars?: Record<string, string | number>): string {
  const text = DICTIONARIES[language]?.[key] ?? en[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** The browser's language when it is one of ours, else English (used before sign-in). */
export function browserLanguage(): LanguageCode {
  const lang = (typeof navigator !== 'undefined' ? navigator.language : 'en').slice(0, 2).toLowerCase();
  return lang === 'da' || lang === 'pl' || lang === 'it' ? lang : 'en';
}

/** An admin-maintained text in the language, falling back to English. */
export function pickText(text: Text | null | undefined, language: LanguageCode): string {
  if (!text) return '';
  const value = language === 'en' ? text.en : text[language];
  return value && value.trim() ? value : text.en;
}

/** Hook form of `pickText` for the signed-in user's language. */
export function useText(): (text: Text | null | undefined) => string {
  const { language } = useContext(I18nContext);
  return (text) => pickText(text, language);
}

interface I18n {
  language: LanguageCode;
  t: Translate;
}

const I18nContext = createContext<I18n>({ language: 'en', t: (key, vars) => translate('en', key, vars) });

export function I18nProvider({ language, children }: { language: LanguageCode; children: ReactNode }) {
  // Dates and numbers follow the language. Set while rendering (not in an effect) so the pages
  // below, which render after this line, already format in the new language.
  setDisplayLanguage(language);
  const value = useMemo<I18n>(() => ({ language, t: (key, vars) => translate(language, key, vars) }), [language]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}

export function useT(): Translate {
  return useContext(I18nContext).t;
}

export type { MessageKey } from './en';
