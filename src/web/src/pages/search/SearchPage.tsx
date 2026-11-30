// Round 3, batch A: the full search results, like dafa-contracts: every group with its count, and
// one group with all of its results, page by page. The API scopes every group like its register.
import { useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import type { SearchGroup, SearchKind } from '../../api/types';
import { useApi } from '../../app/context';
import { Button, Card, CardTitle, EmptyState, ErrorState, Icon, Pill, Segmented, SkeletonRows, TextInput } from '../../components';
import { useT } from '../../i18n';
import { formatNumber } from '../../lib/displayFormat';
import { KIND_LABEL, SEARCH_MIN, useHitMeta } from '../../shell/searchKinds';

/** Results per page of one group. */
const SEARCH_PAGE_SIZE = 25;
const ALL = 'all';
type Tab = SearchKind | typeof ALL;

const isKind = (v: string | null): v is SearchKind => !!v && v in KIND_LABEL;

/** The search box at the top of the page; a new search starts on the "All" tab. */
function SearchForm({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const t = useT();
  const [text, setText] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(text.trim());
  };
  return (
    <form role="search" className="search-form" onSubmit={submit}>
      <TextInput type="search" className="search-form__input" aria-label={t('search.label')} placeholder={t('search.placeholder')} value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" size="md" icon="search">
        {t('search.title')}
      </Button>
    </form>
  );
}

/** One group's hits as linked rows (phone and desktop). */
function Hits({ group, label }: { group: SearchGroup; label: string }) {
  const t = useT();
  const meta = useHitMeta();
  return (
    <ul className="inspection-cards search-hits" aria-label={label}>
      {group.items.map((hit) => {
        const m = meta(group.kind, hit);
        return (
          <li key={hit.id}>
            <Link to={hit.link} className="inspection-card">
              <span className="inspection-card__top">
                <strong className="search-hits__title">{hit.title}</strong>
                {m ? <Pill small>{m}</Pill> : null}
                {hit.siteCode ? <span className="caption">{hit.siteCode}</span> : null}
              </span>
              {hit.subtitle ? <span className="caption">{hit.subtitle}</span> : null}
            </Link>
            {hit.complaintsLink && (hit.complaints ?? 0) > 0 ? (
              // Round 3, batch B: a customer opens its orders; its complaints are one more link.
              <Link to={hit.complaintsLink} className="search-hits__extra">
                {t('search.showComplaints', { n: formatNumber(hit.complaints ?? 0) })}
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function SearchPage() {
  const api = useApi();
  const t = useT();
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const kindParam = params.get('kind');
  const kind = isKind(kindParam) ? kindParam : undefined;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const enabled = q.length >= SEARCH_MIN;
  const result = useQuery({
    queryKey: ['search', 'page', q, kind ?? ALL, page],
    queryFn: () => api.search(q, kind ? { kind, page, pageSize: SEARCH_PAGE_SIZE } : undefined),
    enabled,
    placeholderData: keepPreviousData,
  });
  const go = (next: { q?: string; kind?: SearchKind; page?: number }) => {
    const p = new URLSearchParams();
    p.set('q', next.q ?? q);
    if (next.kind) p.set('kind', next.kind);
    if (next.page && next.page > 1) p.set('page', String(next.page));
    setParams(p);
  };
  const groups = result.data && result.data.q === q ? result.data.groups : [];
  const selected = kind ? groups.find((g) => g.kind === kind) : undefined;
  const tab: Tab = selected ? selected.kind : ALL;
  const total = groups.reduce((n, g) => n + g.total, 0);
  const label = (g: SearchGroup) => t(KIND_LABEL[g.kind]);

  let body;
  if (!enabled) {
    body = (
      <Card pad>
        <EmptyState icon="search" title={t('search.title')} text={t('search.typeMore')} />
      </Card>
    );
  } else if (result.isError) {
    body = (
      <Card pad>
        <ErrorState text={t('search.failed')} onRetry={() => void result.refetch()} />
      </Card>
    );
  } else if (result.isLoading || (result.isFetching && groups.length === 0)) {
    body = (
      <Card pad>
        <SkeletonRows rows={5} label={t('common.loading')} />
      </Card>
    );
  } else if (groups.length === 0) {
    body = (
      <Card pad>
        <EmptyState icon="search" title={t('search.none', { q })} />
      </Card>
    );
  } else {
    body = (
      <>
        <div className="search-tabs">
          <Segmented<Tab>
            mode="tabs"
            idBase="search"
            ariaLabel={t('search.groups')}
            value={tab}
            onChange={(v) => go({ kind: v === ALL ? undefined : v })}
            options={[{ value: ALL, label: `${t('search.all')} ${formatNumber(total)}` }, ...groups.map((g) => ({ value: g.kind, label: `${label(g)} ${formatNumber(g.total)}` }))]}
          />
        </div>
        <div role="tabpanel" id={`search-panel-${tab}`} aria-labelledby={`search-tab-${tab}`} className="stack search-panel">
          {selected ? (
            <Card pad>
              <CardTitle>{label(selected)}</CardTitle>
              <Hits group={selected} label={label(selected)} />
              <SearchPager group={selected} onPage={(p) => go({ kind: selected.kind, page: p })} />
            </Card>
          ) : (
            groups.map((g) => (
              <Card pad key={g.kind}>
                <CardTitle
                  action={
                    g.total > g.items.length ? (
                      <button type="button" className="link-btn" onClick={() => go({ kind: g.kind })}>
                        {t('search.showAllIn', { n: formatNumber(g.total), group: label(g) })}
                        <Icon name="chevronRight" size={14} />
                      </button>
                    ) : null
                  }
                >
                  {label(g)} <span className="search-count">{formatNumber(g.total)}</span>
                </CardTitle>
                <Hits group={g} label={label(g)} />
              </Card>
            ))
          )}
        </div>
      </>
    );
  }

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('search.title')}</h1>
        <p className="secondary">{t('search.intro')}</p>
      </header>
      <SearchForm key={q} initial={q} onSearch={(next) => go({ q: next })} />
      {body}
    </div>
  );
}

/** "1–25 of 312" with previous and next, for one group of the full results. */
function SearchPager({ group, onPage }: { group: SearchGroup; onPage: (page: number) => void }) {
  const t = useT();
  const size = group.pageSize ?? SEARCH_PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(group.total / size));
  if (pages <= 1) return null;
  const page = Math.min(group.page ?? 1, pages);
  const first = (page - 1) * size + 1;
  const last = Math.min(group.total, page * size);
  return (
    <nav className="pager" aria-label={`${t('pager.label')}: ${t(KIND_LABEL[group.kind])}`}>
      <span className="pager__range" aria-live="polite">
        {t('pager.range', { first: formatNumber(first), last: formatNumber(last), total: formatNumber(group.total) })}
      </span>
      <span className="pager__nav">
        <button type="button" className="pager__btn" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('pager.previous')}>
          <Icon name="chevronLeft" size={16} stroke={2.2} />
        </button>
        <span className="pager__page">{t('pager.page', { page: formatNumber(page), pages: formatNumber(pages) })}</span>
        <button type="button" className="pager__btn" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('pager.next')}>
          <Icon name="chevronRight" size={16} stroke={2.2} />
        </button>
      </span>
    </nav>
  );
}
