import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { qk, useApi } from '../app/context';
import { Icon } from '../components';
import { useT } from '../i18n';

/** The theme now on <html data-theme> (it follows the device when the user chose "system"). */
function useResolvedTheme(): 'light' | 'dark' {
  const read = () => (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  const [theme, setTheme] = useState<'light' | 'dark'>(read);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/**
 * The company logo from Settings › General (Release 4), for the theme now shown: the dark-mode logo
 * falls back to the normal one. Null when there is none (or it could not be loaded).
 */
function useLogo(): string | null {
  const api = useApi();
  const theme = useResolvedTheme();
  const branding = useQuery({ queryKey: qk.branding, queryFn: () => api.getBranding(), staleTime: 5 * 60_000, retry: false });
  const b = branding.data;
  const has = !!b && (theme === 'dark' ? b.hasDarkLogo || b.hasLogo : b.hasLogo);
  const src = has && b ? api.logoUrl(theme === 'dark' && b.hasDarkLogo ? 'dark' : 'light', b.logoVersion) : '';
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!src) return;
    const img = new Image();
    img.onerror = () => setFailed(src);
    img.src = src;
  }, [src]);
  return src && failed !== src ? src : null;
}

// Width and height attributes: the largest size the CSS allows for each place (`.brand__logo`
// 176 x 40, `.topbar__logo` 120 x 28). The CSS sets width/height to auto, so these only give the
// browser an aspect-ratio hint until the file has loaded; the real proportions take over after.
const BRAND_LOGO_SIZE = { width: 176, height: 40 };
const TOPBAR_LOGO_SIZE = { width: 120, height: 28 };

/** App mark (or the company logo) at the top of the menu and on the sign-in screen. */
export function BrandMark() {
  const t = useT();
  const logo = useLogo();
  if (logo) {
    return (
      <span className="stack brand__with-logo">
        <img className="brand__logo" src={logo} alt={t('app.name')} {...BRAND_LOGO_SIZE} />
        <span className="caption">{t('app.subtitle')}</span>
      </span>
    );
  }
  return (
    <>
      <span className="brand__mark" aria-hidden="true">
        <Icon name="check" size={18} />
      </span>
      <span className="stack">
        <span className="brand__name">{t('app.name')}</span>
        <span className="caption">{t('app.subtitle')}</span>
      </span>
    </>
  );
}

/** The small mark in the phone's top bar: the logo when there is one. */
export function TopbarMark() {
  const t = useT();
  const logo = useLogo();
  if (logo) return <img className="topbar__logo" src={logo} alt={t('app.name')} {...TOPBAR_LOGO_SIZE} />;
  return (
    <span className="brand__mark" aria-hidden="true">
      <Icon name="check" size={16} />
    </span>
  );
}
