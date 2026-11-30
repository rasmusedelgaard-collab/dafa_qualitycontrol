/* eslint-disable react-refresh/only-export-components */
import { useState } from 'react';
import { useT } from '../i18n';
import { formatNumber } from '../lib/displayFormat';
import { localStore } from '../lib/storage';
import { Icon } from './Icon';

/** Rows per page offered by every table and list (Release 4); the first is the default. */
export const PAGE_SIZES = [50, 100, 250, 500] as const;
const KEY = 'dafa.pageSize.';

function readSize(tableId: string): number {
  // localStore never throws (blocked storage falls back to memory).
  const n = Number(localStore.get(KEY + tableId));
  return (PAGE_SIZES as readonly number[]).includes(n) ? n : PAGE_SIZES[0];
}

export interface Paging {
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
}

/**
 * Page and page size of one table. The size is remembered per table in this browser; the page
 * goes back to 1 whenever `resetKey` (the filters, as text) changes.
 */
export function usePaging(tableId: string, resetKey = ''): Paging {
  const [size, setSize] = useState(() => readSize(tableId));
  const [state, setState] = useState({ key: resetKey, page: 1 });
  const page = state.key === resetKey ? state.page : 1;
  return {
    page,
    pageSize: size,
    setPage: (p) => setState({ key: resetKey, page: Math.max(1, p) }),
    setPageSize: (n) => {
      localStore.set(KEY + tableId, String(n));
      setSize(n);
      setState({ key: resetKey, page: 1 });
    },
  };
}

/** A page of rows already in memory (reference data, dashboard tables), with the same pager. */
export function useClientPage<T>(rows: T[], tableId: string, resetKey = ''): { rows: T[]; paging: Paging; total: number } {
  const paging = usePaging(tableId, resetKey);
  const pages = Math.max(1, Math.ceil(rows.length / paging.pageSize));
  const page = Math.min(paging.page, pages);
  return { rows: rows.slice((page - 1) * paging.pageSize, page * paging.pageSize), paging: { ...paging, page }, total: rows.length };
}

/**
 * "1–50 of 312", previous/next and the rows-per-page choice. Shown only when there is more than
 * the smallest page (50 rows), so short tables stay quiet.
 */
export function Pager({ total, paging, label }: { total: number; paging: Paging; label?: string }) {
  const t = useT();
  if (total <= PAGE_SIZES[0]) return null;
  const { page, pageSize } = paging;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const first = (current - 1) * pageSize + 1;
  const last = Math.min(total, current * pageSize);
  return (
    <nav className="pager" aria-label={label ? `${t('pager.label')}: ${label}` : t('pager.label')}>
      <span className="pager__range" aria-live="polite">
        {t('pager.range', { first: formatNumber(first), last: formatNumber(last), total: formatNumber(total) })}
      </span>
      <label className="pager__size">
        <span>{t('pager.rows')}</span>
        <select className="select select--sm" value={pageSize} onChange={(e) => paging.setPageSize(Number(e.target.value))}>
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <span className="pager__nav">
        <button type="button" className="pager__btn" disabled={current <= 1} onClick={() => paging.setPage(current - 1)} aria-label={t('pager.previous')}>
          <Icon name="chevronLeft" size={16} stroke={2.2} />
        </button>
        <span className="pager__page">{t('pager.page', { page: formatNumber(current), pages: formatNumber(pages) })}</span>
        <button type="button" className="pager__btn" disabled={current >= pages} onClick={() => paging.setPage(current + 1)} aria-label={t('pager.next')}>
          <Icon name="chevronRight" size={16} stroke={2.2} />
        </button>
      </span>
    </nav>
  );
}
