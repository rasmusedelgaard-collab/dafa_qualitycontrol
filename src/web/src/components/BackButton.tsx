import type { MouseEvent, ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useT } from '../i18n';
import { Icon } from './Icon';

/**
 * A clear "Back" button at the top of a page. It goes back in the app's history when the user
 * came here from another page of the app (so filters and scroll position are kept), and otherwise
 * (a link opened in a new tab, a reload, a bookmark) to `fallback`. Round 5: an outlined button
 * with a chevron (at least 44px high on a phone) instead of a ghost button that blended in.
 */
export function BackButton({ fallback, label }: { fallback: string; label?: string }) {
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();
  // React Router gives the first page of a visit the key 'default'; every page reached in the app has its own key.
  const hasHistory = location.key !== 'default';
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!hasHistory || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void navigate(-1);
  };
  return (
    <Link to={fallback} className="btn btn--secondary btn--md back-btn" onClick={onClick}>
      <Icon name="chevronLeft" size={18} stroke={2.4} />
      {label ?? t('common.back')}
    </Link>
  );
}

/**
 * Round 5: the row at the top of a detail page: Back on the left and, on the right, the page's
 * destructive action (delete, withdraw, cancel), away from the submit and approve buttons.
 */
export function PageTopBar({ fallback, label, children }: { fallback: string; label?: string; children?: ReactNode }) {
  return (
    <div className="page-topbar">
      <BackButton fallback={fallback} label={label} />
      {children ? <div className="page-topbar__end">{children}</div> : null}
    </div>
  );
}
