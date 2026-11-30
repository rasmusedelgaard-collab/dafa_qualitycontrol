import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { useClientPage, type Paging } from './Pager';
import { SearchSelect } from './SearchSelect';
import type { Column } from './Table';

/** How a column of an in-memory table sorts and filters. */
export interface ViewDef<T> {
  key: string;
  /** Sort value; null sorts last either way. */
  sort?: (row: T) => string | number | null;
  /** The filter value and label of a row; the heading filter lists each distinct one. */
  filter?: (row: T) => { value: string; label: string } | null;
}

/**
 * Sort, heading filters and paging for a table whose rows are all in memory (dashboard tables,
 * reference data): click a heading to sort, use the funnel in a heading to keep one value.
 */
export function useTableView<T>(rows: T[], defs: ViewDef<T>[], options: { tableId: string; initialSort?: string }) {
  const t = useT();
  const [sort, setSort] = useState(options.initialSort ?? '');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const byKey = useMemo(() => new Map(defs.map((d) => [d.key, d])), [defs]);

  const filtered = useMemo(() => {
    let out = rows.filter((r) => Object.entries(filters).every(([k, v]) => !v || byKey.get(k)?.filter?.(r)?.value === v));
    const desc = sort.startsWith('-');
    const get = byKey.get(desc ? sort.slice(1) : sort)?.sort;
    if (get) {
      out = [...out].sort((a, b) => {
        const x = get(a);
        const y = get(b);
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return desc ? -c : c;
      });
    }
    return out;
  }, [rows, filters, sort, byKey]);

  const page = useClientPage(filtered, options.tableId, JSON.stringify([filters, sort]));
  const active = Object.values(filters).filter(Boolean).length;

  /** The columns with their sort keys and heading filters. */
  const decorate = (columns: Column<T>[]): Column<T>[] =>
    columns.map((c) => {
      const def = byKey.get(c.key);
      if (!def) return c;
      let filter = c.filter;
      if (def.filter) {
        const seen = new Map<string, string>();
        for (const r of rows) {
          const f = def.filter(r);
          if (f && !seen.has(f.value)) seen.set(f.value, f.label);
        }
        const opts = [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
        const name = c.label ?? (typeof c.header === 'string' ? c.header : c.key);
        filter = (
          <SearchSelect variant="icon" label={name} allLabel={t('inspect.all')} options={opts} value={filters[c.key]} onChange={(v) => setFilters((f) => ({ ...f, [c.key]: v }))} alignEnd={c.className?.includes('num')} />
        );
      }
      return { ...c, sortKey: def.sort ? c.key : c.sortKey, filter };
    });

  return {
    rows: page.rows,
    total: page.total,
    paging: page.paging as Paging,
    sort,
    setSort,
    decorate,
    /** Number of heading filters in use, and a way to clear them. */
    activeFilters: active,
    clearFilters: () => setFilters({}),
  };
}
