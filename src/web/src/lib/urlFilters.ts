import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Filters of a register kept in the address (Release 4), so dashboard drill-downs, global search
 * and shared links open the same view. Changes replace the history entry instead of adding one.
 */
export function useUrlFilters() {
  const [params, setParams] = useSearchParams();
  const get = (key: string): string | undefined => params.get(key) || undefined;
  const set = (patch: Record<string, string | undefined>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  return { params, get, set };
}

/**
 * The search box of a register: typed text stays local (no address change per key), and a new
 * `?q=` (e.g. "Show all" in global search) replaces it.
 */
export function useUrlSearchText(urlQ: string | undefined): [string, (v: string) => void] {
  const [text, setText] = useState(urlQ ?? '');
  const [seen, setSeen] = useState(urlQ);
  if (seen !== urlQ) {
    setSeen(urlQ);
    setText(urlQ ?? '');
  }
  return [text, setText];
}

/**
 * Round 3, batch A: whether any filter differs from its default, for "Clear filters". Empty text,
 * null and false count as "not set", so `{ status: undefined }` equals `{}`.
 */
export function filtersDiffer(values: object, defaults: object = {}): boolean {
  return filtersSet(values, defaults) > 0;
}

/** Round 5: how many filters differ from their default, for the count on "Show all filters". */
export function filtersSet(values: object, defaults: object = {}): number {
  const norm = (v: unknown) => (v === '' || v === null || v === false ? undefined : v);
  const a = values as Record<string, unknown>;
  const b = defaults as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => norm(a[k]) !== norm(b[k])).length;
}
