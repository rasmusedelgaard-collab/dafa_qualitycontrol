// Light / dark / system theme (Release 4, as in dafa-contracts). The preference is stored with the
// user (`me/theme`) and copied to localStorage, so `public/theme-init.js` can apply it before the
// first paint (no flash), the sign-in screen included. "system" follows the device and changes
// with it. PDF reports and e-mails are not affected: they are made on the server.
import type { ThemePreference } from '../api/types';
import { localStore } from './storage';

export const THEME_KEY = 'dafa.theme';
let media: MediaQueryList | null = null;
let listener: (() => void) | null = null;

export function readStoredTheme(): ThemePreference {
  const v = localStore.get(THEME_KEY);
  return v === 'dark' || v === 'light' ? v : 'system';
}

export function resolveTheme(pref: ThemePreference, prefersDark: boolean): 'light' | 'dark' {
  return pref === 'dark' || (pref === 'system' && prefersDark) ? 'dark' : 'light';
}

/** Applies the preference to <html data-theme> and remembers it in this browser. */
export function applyTheme(pref: ThemePreference): void {
  localStore.set(THEME_KEY, pref);
  if (typeof document === 'undefined') return;
  if (media && listener) media.removeEventListener?.('change', listener);
  media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const set = () => {
    const theme = resolveTheme(pref, !!media?.matches);
    document.documentElement.setAttribute('data-theme', theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0f1620' : '#00456c');
  };
  set();
  if (pref === 'system' && media) {
    listener = set;
    media.addEventListener?.('change', listener);
  } else listener = null;
}
