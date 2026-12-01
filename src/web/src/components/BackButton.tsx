import type { MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from './Icon';

/**
 * A clear "Back" button at the top of a page. It goes back in the app's history when the user
 * came here from another page of the app (so filters and scroll position are kept), and otherwise
 * (a link opened in a new tab, a reload, a bookmark) to `fallback`.
 */
export function BackButton({ fallback, label }: { fallback: string; label: string }) {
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
    <Link to={fallback} className="btn btn--ghost back-btn" onClick={onClick}>
      <Icon name="arrowLeft" size={18} stroke={2.2} />
      {label}
    </Link>
  );
}
