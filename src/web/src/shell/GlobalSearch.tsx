import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useApi, useMe } from '../app/context';
import type { SearchGroup, SearchHit, SearchKind } from '../api/types';
import { Icon } from '../components';
import { useT, type MessageKey } from '../i18n';
import { formatNumber } from '../lib/displayFormat';

const MIN = 2;
const DEBOUNCE_MS = 250;

const KIND_LABEL: Record<SearchKind, MessageKey> = {
  inspections: 'nav.inspections',
  capas: 'nav.capa',
  defects: 'nav.defects',
  orders: 'search.orders',
  suppliers: 'search.suppliers',
  checklists: 'nav.templates',
  complaints: 'nav.complaints',
  selfInspections: 'nav.selfInspections',
};

/** The register that lists every match of a group, when there is one. */
function allLink(kind: SearchKind, q: string, supplier: boolean): string | null {
  const enc = encodeURIComponent(q);
  if (kind === 'inspections') return `/inspections?q=${enc}`;
  if (kind === 'defects') return `/defects?q=${enc}`;
  if (kind === 'capas') return supplier ? null : `/capa?q=${enc}`;
  if (kind === 'complaints') return `/complaints?q=${enc}`;
  if (kind === 'selfInspections') return supplier ? null : `/self-inspections?q=${enc}`;
  return null;
}

/** One row of the list: a result, or "show all" of a group. */
interface Row {
  key: string;
  link: string;
  hit?: SearchHit;
  kind: SearchKind;
  more?: number;
}

/**
 * Global search (Release 4): a box in the top bar on a computer, a search button that opens the
 * same box on a phone. Ctrl+K or Cmd+K jumps to it from anywhere; arrows move through the
 * results, Enter opens one, Escape closes. One request per pause in typing; the API returns only
 * what the user may see.
 */
export function GlobalSearch() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const id = useId();
  const listId = `${id}-results`;
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  /** Phone: the box is shown over the top bar. */
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const q = text.trim();

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(q), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q]);

  const search = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => api.search(debounced),
    enabled: debounced.length >= MIN,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  // Ctrl/Cmd+K from anywhere.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPhoneOpen(true);
        setOpen(true);
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setPhoneOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (phoneOpen) inputRef.current?.focus();
  }, [phoneOpen]);

  const groups: SearchGroup[] = useMemo(() => (debounced.length >= MIN && search.data?.q === debounced ? search.data.groups : []), [debounced, search.data]);
  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    for (const g of groups) {
      for (const hit of g.items) out.push({ key: `${g.kind}-${hit.id}`, link: hit.link, hit, kind: g.kind });
      const all = allLink(g.kind, debounced, me.isExternal);
      if (all && g.total > g.items.length) out.push({ key: `${g.kind}-all`, link: all, kind: g.kind, more: g.total });
    }
    return out;
  }, [groups, debounced, me.isExternal]);

  const go = (row: Row) => {
    setOpen(false);
    setPhoneOpen(false);
    setText('');
    setDebounced('');
    inputRef.current?.blur();
    navigate(row.link);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      const row = rows[active];
      if (row) {
        e.preventDefault();
        go(row);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (text) setText('');
      else {
        setOpen(false);
        setPhoneOpen(false);
        inputRef.current?.blur();
      }
    }
  };

  useEffect(() => {
    document.getElementById(`${id}-r${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, id]);

  const status = (kind: SearchKind, code?: string | null): string | null => {
    if (!code) return null;
    if (kind === 'inspections') return t(`status.${code}` as MessageKey);
    if (kind === 'capas') return t(`capaStatus.${code}` as MessageKey);
    if (kind === 'defects') return t(`severity.${code}` as MessageKey);
    if (kind === 'orders') return t(code === 'Purchase' ? 'search.purchaseOrder' : 'search.productionOrder');
    if (kind === 'suppliers') return t('search.inactive');
    if (kind === 'complaints') return t(`complaint.status.${code}` as MessageKey);
    if (kind === 'selfInspections') return t(`self.status.${code}` as MessageKey);
    return code;
  };

  const showList = open && q.length >= MIN;
  const waiting = q !== debounced || (search.isFetching && groups.length === 0);

  return (
    <div className={`gsearch${phoneOpen ? ' gsearch--open' : ''}`} ref={boxRef}>
      <button
        type="button"
        className="gsearch__toggle"
        aria-label={t('search.open')}
        onClick={() => {
          setPhoneOpen(true);
          setOpen(true);
        }}
      >
        <Icon name="search" size={20} stroke={1.9} />
      </button>
      <div className="gsearch__box" role="search">
        <Icon name="search" size={16} />
        <input
          ref={inputRef}
          type="search"
          className="gsearch__input"
          role="combobox"
          aria-label={t('search.label')}
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && rows[active] ? `${id}-r${active}` : undefined}
          placeholder={t('search.placeholder')}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd className="kbd gsearch__kbd" aria-hidden="true">
          {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}
        </kbd>
        <button
          type="button"
          className="gsearch__close"
          aria-label={t('common.close')}
          onClick={() => {
            setPhoneOpen(false);
            setOpen(false);
            setText('');
          }}
        >
          <Icon name="x" size={18} />
        </button>
      </div>
      {showList ? (
        <div className="gsearch__pop">
          {waiting && groups.length === 0 ? (
            <p className="gsearch__note" role="status">
              {t('common.loading')}…
            </p>
          ) : search.isError ? (
            <p className="gsearch__note" role="alert">
              {t('search.failed')}
            </p>
          ) : groups.length === 0 ? (
            <p className="gsearch__note" role="status">
              {t('search.none', { q })}
            </p>
          ) : null}
          <ul id={listId} role="listbox" aria-label={t('search.results')} className="gsearch__list" hidden={groups.length === 0}>
            {groups.map((g) => (
              <li key={g.kind} role="group" aria-labelledby={`${id}-g-${g.kind}`} className="gsearch__group">
                <span className="gsearch__head" id={`${id}-g-${g.kind}`}>
                  {t(KIND_LABEL[g.kind])} <span className="gsearch__count">{formatNumber(g.total)}</span>
                </span>
                <ul role="presentation">
                  {rows
                    .filter((r) => r.kind === g.kind)
                    .map((r) => {
                      const i = rows.indexOf(r);
                      const label = status(g.kind, r.hit?.status);
                      return (
                        <li
                          key={r.key}
                          id={`${id}-r${i}`}
                          role="option"
                          aria-selected={i === active}
                          className={`gsearch__opt${i === active ? ' gsearch__opt--active' : ''}${r.more ? ' gsearch__opt--more' : ''}`}
                          onMouseMove={() => setActive(i)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => go(r)}
                        >
                          {r.hit ? (
                            <>
                              <span className="gsearch__main">
                                <span className="gsearch__title">{r.hit.title}</span>
                                {r.hit.subtitle ? <span className="gsearch__sub">{r.hit.subtitle}</span> : null}
                              </span>
                              <span className="gsearch__meta">
                                {label ? <span className="gsearch__status">{label}</span> : null}
                                {r.hit.siteCode ? <span className="gsearch__site">{r.hit.siteCode}</span> : null}
                              </span>
                            </>
                          ) : (
                            <span className="gsearch__title">{t('search.showAll', { n: formatNumber(r.more ?? 0) })}</span>
                          )}
                        </li>
                      );
                    })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
