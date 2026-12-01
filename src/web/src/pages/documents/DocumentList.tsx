import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { DocumentListItem, DocumentQuery, DocumentTarget } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, ClearFilters, FilterBar, EmptyState, ErrorState, Field, Pager, Pill, Select, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { saveBlob } from '../../lib/format';
import { filtersDiffer, filtersSet } from '../../lib/urlFilters';
import { StatTile } from '../dashboards/shared';
import { NewDocumentDialog } from './DocumentDialogs';
import { DOC_STATUS_FILTERS, DocStatusPill, FileBadge, ReadBar } from './labels';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

const TARGETS: DocumentTarget[] = ['ProductType', 'InspectionType', 'Item'];

/** Settings › Documents: the library of controlled instructions, with KPIs, filters, paging and CSV. */
export function DocumentList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const { users } = useLookups();
  const perms = permissions(me);
  const [params] = useSearchParams();
  const [filters, setFilters] = useState<DocumentQuery>(() => ({
    status: params.get('status') || 'NotRetired',
    linked: (params.get('linked') as DocumentTarget | null) || undefined,
    site: params.get('site') || undefined,
    ownerId: params.get('owner') || undefined,
    waitingForMe: params.get('waiting') === '1' || undefined,
  }));
  const [q, setQ] = useState(params.get('q') ?? '');
  // "Upload new" on a product type, inspection type or item opens this with the link to make.
  const [creating, setCreating] = useState(params.get('new') === '1');
  const newTarget = params.get('target') as DocumentTarget | null;
  const newTargetId = params.get('targetId');
  const search = useDebouncedValue(q.trim());
  const query: DocumentQuery = { ...filters, q: search || undefined };
  const paging = usePaging('documents', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.documents('list', query, paging.page, paging.pageSize),
    queryFn: () => api.getDocuments({ ...query, page: paging.page, pageSize: paging.pageSize }),
  });
  const summary = useQuery({ queryKey: qk.documents('summary'), queryFn: () => api.getDocumentSummary() });
  const exportCsv = useMutation({ mutationFn: () => api.exportDocuments(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const set = (patch: Partial<DocumentQuery>) => setFilters((f) => ({ ...f, ...patch }));
  // Round 3, batch A: the default view is every document that is not retired.
  const defaults: DocumentQuery = { status: 'NotRetired' };
  const clear = () => {
    setFilters(defaults);
    setQ('');
  };

  const s = summary.data;
  const owners = users.filter((u) => u.roles.includes('QcManager') || u.roles.includes('Admin') || u.id === filters.ownerId).sort((a, b) => a.name.localeCompare(b.name));
  const columns: Column<DocumentListItem>[] = [
    {
      key: 'doc',
      header: t('doc.document'),
      className: 'cell-wide doc-col-title',
      render: (d) => (
        <span className="doc-cell">
          <FileBadge type={d.fileType} />
          <span className="doc-cell__text">
            <strong>{d.title}</strong>
            <span className="caption">
              {d.number}
              {d.pageCount ? ` · ${t(d.fileType === 'png' || d.fileType === 'jpg' || d.fileType === 'heic' ? 'doc.images' : 'doc.pages', { n: d.pageCount })}` : ''}
              {d.shareWithSupplier ? ` · ${t('doc.sharedShort')}` : ''}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'rev',
      header: t('doc.rev'),
      className: 'nowrap',
      render: (d) => (
        <span className="doc-rev">
          <strong>{d.currentRevision ?? d.pendingRevision ?? '–'}</strong>
          {d.currentRevision && d.pendingRevision ? (
            <Pill small tone={d.pendingStatus === 'InReview' ? 'amber' : d.pendingStatus === 'Approved' ? 'green' : 'gray'}>
              {t(`doc.pending.${d.pendingStatus ?? 'Draft'}` as MessageKey, { rev: d.pendingRevision, date: formatDate(d.pendingEffectiveAt) })}
            </Pill>
          ) : null}
        </span>
      ),
    },
    { key: 'status', header: t('inspect.status'), render: (d) => <DocStatusPill small status={d.status} nextReviewDate={d.nextReviewDate} /> },
    {
      key: 'links',
      header: t('doc.linkedTo'),
      className: 'doc-col-links',
      render: (d) =>
        d.links.length ? (
          <span className="doc-chips">
            {d.links.map((l) => (
              <span key={`${l.target}-${l.targetId}`} className={`doc-chip${l.hidden ? ' doc-chip--hidden' : ''}`}>
                <span className="doc-chip__tag">{t(`doc.target.short.${l.target}` as MessageKey)}</span> {l.label}
              </span>
            ))}
          </span>
        ) : (
          <span className="muted">–</span>
        ),
    },
    { key: 'owner', header: t('doc.owner'), className: 'col-optional', render: (d) => d.ownerName },
    { key: 'site', header: t('common.site'), className: 'nowrap', render: (d) => (d.siteCode === 'Group' ? t('doc.group') : d.siteCode) },
    {
      key: 'effective',
      header: t('doc.effective'),
      className: 'nowrap',
      render: (d) => (d.effectiveAt ? formatDate(d.effectiveAt) : d.pendingStatus === 'InReview' ? <span className="caption">{t('doc.onApproval')}</span> : '–'),
    },
    {
      key: 'read',
      header: t('doc.read'),
      render: (d) =>
        !d.requiresRead ? (
          <span className="caption">{t('doc.readNotRequired')}</span>
        ) : d.readerCount ? (
          <ReadBar read={d.readCount} total={d.readerCount} label={`${t('doc.readOf', { n: d.readCount, total: d.readerCount })}${d.newRevision && d.readCount < d.readerCount ? ` · ${t('doc.newRev')}` : ''}`} />
        ) : (
          '–'
        ),
    },
  ];

  const statusOpts = DOC_STATUS_FILTERS.map((x) => ({ value: x, label: t(`doc.filter.${x}` as MessageKey) }));
  const siteOpts = [...sites.map((x) => ({ value: x.id, label: x.code })), { value: 'group', label: t('doc.group') }];

  return (
    <div className="doc-page">
      <header className="page-head">
        <div className="page-head__text">
          <h2 className="h1">{t('doc.title')}</h2>
          <p className="secondary">{t('doc.intro')}</p>
        </div>
        <div className="doc-head-actions">
          <Button variant="secondary" size="md" icon="download" loading={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
            {t('inspect.export')}
          </Button>
          {perms.canManageDocuments ? (
            <Button icon="plus" size="md" onClick={() => setCreating(true)}>
              {t('doc.new')}
            </Button>
          ) : null}
        </div>
      </header>

      <section className="kpis doc-kpis" aria-label={t('doc.title')} aria-busy={summary.isFetching || undefined}>
        <StatTile label={t('doc.kpi.approved')} value={s ? formatNumber(s.approved) : '–'} hint={s ? t('doc.kpi.inSites', { n: s.approvedSites }) : undefined} />
        <StatTile
          label={t('doc.kpi.waiting')}
          value={s ? formatNumber(s.waitingForApproval) : '–'}
          hint={s?.waitingForMe ? <span className="doc-kpi-mine">{t('doc.kpi.forYou', { n: s.waitingForMe })}</span> : t('doc.kpi.noneForYou')}
        />
        <StatTile label={t('doc.kpi.reviewDue')} value={s ? formatNumber(s.reviewDue) : '–'} hint={t('doc.kpi.within30')} />
        <StatTile label={t('doc.kpi.read')} value={s?.readPercent != null ? `${formatNumber(s.readPercent)} %` : '–'} hint={t('doc.kpi.ofCurrent')} />
      </section>

      <Card pad>
        <div className="doc-filters doc-filters--search">
          <Field label={t('common.search')} className="doc-filters__search">
            {(p) => <TextInput {...p} type="search" placeholder={t('doc.searchHint')} value={q} onChange={(e) => setQ(e.target.value)} />}
          </Field>
        </div>
        <FilterBar
          className="doc-filters"
          active={filtersSet({ ...filters, waitingForMe: undefined }, defaults)}
          aside={<ClearFilters active={q.trim() !== '' || filtersDiffer(filters, defaults)} onClear={clear} />}
        >
          <Field label={t('doc.linkedTo')}>
            {(p) => (
              <Select
                {...p}
                placeholder={t('inspect.all')}
                options={TARGETS.map((x) => ({ value: x, label: t(`doc.target.${x}` as MessageKey) }))}
                value={filters.linked ?? ''}
                onChange={(e) => set({ linked: (e.target.value as DocumentTarget) || undefined })}
              />
            )}
          </Field>
          <Field label={t('inspect.status')}>{(p) => <Select {...p} options={statusOpts} value={filters.status ?? 'NotRetired'} onChange={(e) => set({ status: e.target.value })} />}</Field>
          <Field label={t('doc.owner')}>
            {(p) => <Select {...p} placeholder={t('doc.anyone')} options={owners.map((u) => ({ value: u.id, label: u.name }))} value={filters.ownerId ?? ''} onChange={(e) => set({ ownerId: e.target.value || undefined })} />}
          </Field>
          <Field label={t('common.site')}>
            {(p) => <Select {...p} placeholder={t('doc.allSites')} options={siteOpts} value={filters.site ?? ''} onChange={(e) => set({ site: e.target.value || undefined })} />}
          </Field>
        </FilterBar>
        {s?.waitingForMe ? (
          <label className="check doc-waiting">
            <input type="checkbox" checked={!!filters.waitingForMe} onChange={(e) => set({ waitingForMe: e.target.checked || undefined })} />
            {t('doc.onlyWaiting', { n: s.waitingForMe })}
          </label>
        ) : null}
        {list.isLoading ? (
          <SkeletonRows rows={6} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="doc" title={t('doc.none')} text={t('doc.noneText')} />
        ) : (
          <>
            <Table caption={t('doc.title')} columns={columns} rows={list.data!.items} rowKey={(d) => d.id} onRowClick={(d) => navigate(`/settings/documents/${d.id}`)} />
            <div className="doc-foot">
              <span className="caption">{t('doc.count', { n: list.data!.total })}</span>
              <Pager total={list.data!.total} paging={paging} label={t('doc.title')} />
            </div>
          </>
        )}
      </Card>
      {creating ? <NewDocumentDialog links={newTarget && newTargetId ? [{ target: newTarget, targetId: newTargetId }] : undefined} onClose={() => setCreating(false)} onCreated={(d) => navigate(`/settings/documents/${d.id}?upload=1`)} /> : null}
    </div>
  );
}
