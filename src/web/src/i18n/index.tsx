/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LanguageCode, Text } from '../api/types';
import { setDisplayLanguage } from '../lib/displayFormat';
import { isChunkLoadError, reloadOnce } from '../lib/lazyPage';
import { localStore } from '../lib/storage';
import { en, type MessageKey, type Messages } from './en';

// Release 4 (E1): only English, the fallback, is in the main bundle. The other dictionaries are
// separate chunks, loaded when a language is used (about 18 kB each, compressed). The provider
// below waits for the user's language, so nobody sees English text first.
const DICTIONARIES: Partial<Record<LanguageCode, Messages>> = { en };
const LOADERS: Record<Exclude<LanguageCode, 'en'>, () => Promise<Messages>> = {
  da: () => import('./da').then((m) => m.da),
  pl: () => import('./pl').then((m) => m.pl),
  it: () => import('./it').then((m) => m.it),
};
const pending = new Map<LanguageCode, Promise<void>>();
const LANGUAGE_KEY = 'dafa.language';

/** True when the language's texts are here (English always is). */
export function isLanguageLoaded(language: LanguageCode): boolean {
  return !!DICTIONARIES[language];
}

/**
 * Loads a language's texts. It never fails: a chunk missing after a deploy reloads the page once
 * (as the route chunks do); any other failure leaves English as the fallback for every text.
 */
export function loadLanguage(language: LanguageCode): Promise<void> {
  if (DICTIONARIES[language] || language === 'en' || !(language in LOADERS)) return Promise.resolve();
  let p = pending.get(language);
  if (!p) {
    p = LOADERS[language]()
      .then((messages) => {
        DICTIONARIES[language] = messages;
      })
      .catch((e: unknown) => {
        pending.delete(language);
        if (isChunkLoadError(e) && reloadOnce()) return new Promise<void>(() => undefined);
      });
    pending.set(language, p);
  }
  return p;
}

/** Every language (the mock API writes notifications in each recipient's language; tests). */
export function loadAllLanguages(): Promise<void> {
  return Promise.all((Object.keys(LOADERS) as LanguageCode[]).map(loadLanguage)).then(() => undefined);
}

/** The language this browser used last (a hint to start loading it before the user is known). */
export function rememberedLanguage(): LanguageCode | null {
  const v = localStore.get(LANGUAGE_KEY);
  return v === 'en' || v === 'da' || v === 'pl' || v === 'it' ? v : null;
}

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

/**
 * Gives the pages below the language. Until its texts are loaded the previous language stays on
 * screen; on the very first load `fallback` is shown instead (no English text flashes by).
 */
export function I18nProvider({ language, children, fallback = null, remember = false }: { language: LanguageCode; children: ReactNode; fallback?: ReactNode; remember?: boolean }) {
  const ready = isLanguageLoaded(language);
  // The language whose texts last arrived; used while a newly chosen one is still loading.
  const [arrived, setArrived] = useState<LanguageCode | null>(ready ? language : null);
  if (ready && arrived !== language) setArrived(language);
  useEffect(() => {
    if (ready) return;
    let live = true;
    void loadLanguage(language).then(() => {
      if (live) setArrived(language);
    });
    return () => {
      live = false;
    };
  }, [language, ready]);
  useEffect(() => {
    if (remember) localStore.set(LANGUAGE_KEY, language);
  }, [language, remember]);
  const shown = ready ? language : arrived;
  // Dates and numbers follow the language. Set while rendering (not in an effect) so the pages
  // below, which render after this line, already format in the new language.
  if (shown) setDisplayLanguage(shown);
  const value = useMemo<I18n | null>(() => (shown ? { language: shown, t: (key, vars) => translate(shown, key, vars) } : null), [shown]);
  if (!value) return <>{fallback}</>;
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}

export function useT(): Translate {
  return useContext(I18nContext).t;
}

export type { MessageKey } from './en';
