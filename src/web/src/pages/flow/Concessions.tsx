import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { Approval, Concession, ConcessionListItem, ConcessionQuery } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { Button, Card, CardTitle, ChipSelect, ClearFilters, FilterBar, EmptyState, ErrorState, PageTopBar, Pager, Pill, SearchSelect, SkeletonRows, Table, TextInput, usePaging, useToast, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { isConflict } from '../../lib/errors';
import { saveBlob } from '../../lib/format';
import { filtersDiffer, filtersSet } from '../../lib/urlFilters';
import { NotFound } from '../NotFound';
import { ConcessionDecisionDialog, NewConcessionDialog } from './FlowDialogs';
import { CONCESSION_STATUS_TONE, CONCESSION_STATUSES, CONCESSION_WAITING } from './labels';
import { FlowHistory } from './NcrDetail';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

const MINE = 'mine';

export function ConcessionPills({ concession: c, small }: { concession: Pick<ConcessionListItem, 'status' | 'expired' | 'customerApprovalNeeded'>; small?: boolean }) {
  const t = useT();
  return (
    <>
      <Pill small={small} tone={CONCESSION_STATUS_TONE[c.status]}>
        {t(`concession.status.${c.status}` as MessageKey)}
      </Pill>
      {c.expired ? (
        <Pill small={small} tone="red">
          {t('concession.expired')}
        </Pill>
      ) : null}
      {c.customerApprovalNeeded ? (
        <Pill small={small} tone="gray">
          {t('concession.customerShort')}
        </Pill>
      ) : null}
    </>
  );
}

export function ConcessionCards({ rows, caption, className }: { rows: ConcessionListItem[]; caption: string; className?: string }) {
  return (
    <ul className={['inspection-cards', className].filter(Boolean).join(' ')} aria-label={caption}>
      {rows.map((x) => (
        <li key={x.id}>
          <Link to={`/concessions/${x.id}`} className="inspection-card">
            <span className="inspection-card__top">
              <strong>{x.number}</strong>
              <ConcessionPills small concession={x} />
            </span>
            <span className="capa-card__title">{x.deviation}</span>
            <span className="caption">{[x.siteCode, [x.itemNo, x.itemName].filter(Boolean).join(' '), `${formatNumber(x.quantity, 2)} ${x.unit}`, x.validUntil ? formatDate(x.validUntil) : null].filter(Boolean).join(' · ')}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Manage › Concessions: permission to use material outside specification, with two approvals. */
export function ConcessionList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const { suppliers } = useLookups();
  const perms = permissions(me);
  const [params] = useSearchParams();
  const [filters, setFilters] = useState<ConcessionQuery>(() => ({
    status: params.get('status') || undefined,
    siteId: params.get('site') || undefined,
    waitingForMe: params.get('waiting') === '1' || undefined,
  }));
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const search = useDebouncedValue(q.trim());
  const query: ConcessionQuery = { ...filters, q: search || undefined };
  const paging = usePaging('concessions', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.concessions('list', query, paging.page, paging.pageSize),
    queryFn: () => api.getConcessions({ ...query, page: paging.page, pageSize: paging.pageSize }),
    enabled: perms.canSeeNcr,
  });
  const exportCsv = useMutation({ mutationFn: () => api.exportConcessions(query), onSuccess: (f) => saveBlob(f.blob, f.fileName), onError: (e) => toast.error(e) });
  const set = (patch: Partial<ConcessionQuery>) => setFilters((f) => ({ ...f, ...patch }));
  // Round 3, batch A: the default view is every concession.
  const defaults: ConcessionQuery = {};
  const clear = () => {
    setFilters(defaults);
    setQ('');
  };
  const all = t('inspect.all');
  const statusOpts = [{ value: CONCESSION_WAITING, label: t('concession.waiting') }, ...CONCESSION_STATUSES.map((s) => ({ value: s, label: t(`concession.status.${s}` as MessageKey) }))];
  const siteOpts = sites.map((s) => ({ value: s.id, label: s.code }));
  const supplierOpts = suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.number }));
  if (!perms.canSeeNcr) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="flag" title={t('nav.concessions')} text={t('ncr.noAccess')} />
        </Card>
      </div>
    );
  }
  const heading = (label: string, options: { value: string; label: string; hint?: string }[], value: string | undefined, onChange: (v: string) => void) => (
    <SearchSelect variant="icon" label={label} allLabel={all} options={options} value={value} onChange={onChange} />
  );
  const columns: Column<ConcessionListItem>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    { key: 'deviation', header: t('concession.deviation'), className: 'cell-wide', render: (x) => x.deviation },
    { key: 'status', header: t('inspect.status'), filter: heading(t('inspect.status'), statusOpts, filters.status, (v) => set({ status: v || undefined })), render: (x) => <ConcessionPills small concession={x} /> },
    { key: 'item', header: t('inspect.item'), render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') },
    { key: 'qty', header: t('concession.quantity'), className: 'num nowrap', render: (x) => `${formatNumber(x.quantity, 2)} ${x.unit}` },
    { key: 'valid', header: t('concession.validUntil'), className: 'nowrap', render: (x) => formatDate(x.validUntil) },
    { key: 'site', header: t('common.site'), filter: sites.length > 1 ? heading(t('common.site'), siteOpts, filters.siteId, (v) => set({ siteId: v || undefined })) : undefined, render: (x) => x.siteCode },
    { key: 'supplier', header: t('defect.supplier'), className: 'col-optional', render: (x) => x.supplierName ?? '–' },
    { key: 'by', header: t('concession.requestedBy'), className: 'col-optional', render: (x) => x.requestedByName },
  ];
  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__text">
          <h1 className="h1">{t('nav.concessions')}</h1>
          <p className="secondary">{t('concession.intro')}</p>
        </div>
        {perms.canRaiseNcr ? (
          <Button icon="plus" size="md" onClick={() => setCreating(true)}>
            {t('concession.new')}
          </Button>
        ) : null}
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('concession.searchHint')} value={q} onChange={(e) => setQ(e.target.value)} />
          <Button variant="secondary" size="md" icon="download" loading={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
            {t('inspect.export')}
          </Button>
        </div>
        <FilterBar
          active={filtersSet(filters, defaults)}
          aside={
            <ClearFilters active={q.trim() !== '' || filtersDiffer(filters, defaults)} onClear={clear} />
          }
        >
          {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={siteOpts} value={filters.siteId} onChange={(v) => set({ siteId: v || undefined })} /> : null}
          <ChipSelect allLabel={all} label={t('inspect.status')} options={statusOpts} value={filters.status} onChange={(v) => set({ status: v || undefined })} />
          <ChipSelect allLabel={all} label={t('approvals.mine')} options={[{ value: MINE, label: t('concession.waitingForMe') }]} value={filters.waitingForMe ? MINE : undefined} onChange={(v) => set({ waitingForMe: v === MINE || undefined })} />
          <ChipSelect allLabel={all} label={t('defect.supplier')} options={supplierOpts} value={filters.supplierId} onChange={(v) => set({ supplierId: v || undefined })} />
        </FilterBar>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="check" title={t('concession.none')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.concessions')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/concessions/${x.id}`)} />
            </div>
            <ConcessionCards className="show-phone" caption={t('nav.concessions')} rows={list.data!.items} />
            <Pager total={list.data!.total} paging={paging} label={t('nav.concessions')} />
          </>
        )}
      </Card>
      {creating ? <NewConcessionDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

/** The approval steps of an inspection or a concession: who, when, the result and the comment. */
export function ApprovalSteps({ approvals }: { approvals: Approval[] }) {
  const t = useT();
  if (approvals.length === 0) return null;
  return (
    <ol className="flow-approvals">
      {approvals.map((a, n) => (
        <li key={`${a.level}-${n}`}>
          <span className="flow-approvals__head">
            <Pill small tone={a.decision === 'Approved' ? 'green' : a.decision === 'Rejected' ? 'red' : 'amber'}>
              {a.level === 2 ? t('approval2.second') : t('approval2.first')}
            </Pill>
            <strong>{a.userName}</strong>
            <span className="caption">{formatDateTime(a.at)}</span>
          </span>
          <span className="secondary">
            {t(`approval2.decision.${a.decision}` as MessageKey)}
            {a.result && a.result !== 'None' ? ` · ${t(`result.${a.result}` as MessageKey)}` : ''}
          </span>
          {a.comment ? <span className="flow-approvals__comment">“{a.comment}”</span> : null}
        </li>
      ))}
    </ol>
  );
}

/** One concession: the deviation, validity, links and both approvals. */
export function ConcessionDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const key = qk.concessions(id);
  const query = useQuery({ queryKey: key, queryFn: () => api.getConcession(id) });
  const [deciding, setDeciding] = useState(false);
  const put = (next: Concession) => {
    client.setQueryData(key, next);
    void client.invalidateQueries({ queryKey: qk.concessions(), predicate: (q) => q.queryKey[1] !== id });
    void client.invalidateQueries({ queryKey: qk.approvalSummary });
    void client.invalidateQueries({ queryKey: qk.ncrs() });
    void client.invalidateQueries({ queryKey: qk.notifications });
  };
  const onConflict = () => {
    toast.show(t('concession.stale'));
    void query.refetch();
    setDeciding(false);
  };
  const withdraw = useMutation({ mutationFn: (c: Concession) => api.withdrawConcession(c.id, c.version), onSuccess: put, onError: (e) => (isConflict(e) ? onConflict() : toast.error(e)) });

  if (query.isLoading) {
    return (
      <div className="page capa-page">
        <SkeletonRows rows={8} label={t('common.loading')} />
      </div>
    );
  }
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (query.isError || !query.data) {
    return (
      <div className="page capa-page">
        <ErrorState onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const c = query.data;
  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <PageTopBar fallback="/concessions">
          {c.can.canWithdraw ? (
            <Button variant="danger" size="md" icon="x" loading={withdraw.isPending} onClick={() => withdraw.mutate(c)}>
              {t('concession.withdraw')}
            </Button>
          ) : null}
        </PageTopBar>
        <div className="run-head">
          <h1 className="h1">{c.number}</h1>
          <ConcessionPills concession={c} />
        </div>
        <p className="capa-title">{[c.itemNo, c.itemName].filter(Boolean).join(' ')}</p>
        <p className="caption">
          {c.siteCode} · {t('capa.raisedBy', { name: c.requestedByName, time: formatDateTime(c.createdAt) })}
        </p>
      </header>
      {c.status === 'SecondApproval' ? (
        <Card pad tone="tint" className="run-banner run-banner--amber">
          <CardTitle>{t('status.SecondApproval')}</CardTitle>
          <p>{c.can.canSecondApprove ? t('concession.secondYou') : t('concession.secondOther')}</p>
        </Card>
      ) : null}
      <div className="capa-layout">
        <div className="capa-main">
          <Card pad>
            <CardTitle>{t('concession.deviation')}</CardTitle>
            <p className="capa-text">{c.deviation}</p>
            <h3 className="capa-subhead">{t('concession.reason')}</h3>
            <p className="capa-text">{c.reason}</p>
            <dl className="capa-facts">
              <div>
                <dt>{t('concession.quantity')}</dt>
                <dd>
                  {formatNumber(c.quantity, 2)} {c.unit}
                </dd>
              </div>
              {c.lotNo ? (
                <div>
                  <dt>{t('concession.lot')}</dt>
                  <dd>{c.lotNo}</dd>
                </div>
              ) : null}
              <div>
                <dt>{t('concession.validity')}</dt>
                <dd>
                  {[c.validUntil ? t('concession.untilDate', { date: formatDate(c.validUntil) }) : null, c.validQuantity !== null ? t('concession.upToQty', { qty: formatNumber(c.validQuantity, 2), unit: c.unit }) : null].filter(Boolean).join(' · ') || '–'}
                </dd>
              </div>
              <div>
                <dt>{t('concession.customer')}</dt>
                <dd>{c.customerApprovalNeeded ? (c.customerReference ? t('concession.customerYesRef', { ref: c.customerReference }) : t('concession.customerYes')) : t('concession.customerNo')}</dd>
              </div>
            </dl>
          </Card>
          <Card pad>
            <CardTitle>{t('approval2.title')}</CardTitle>
            {c.approvals.length === 0 ? <p className="muted">{t('concession.noDecision')}</p> : <ApprovalSteps approvals={c.approvals} />}
            {c.secondApprovalNeeded && c.status === 'Requested' ? <p className="caption">{t('concession.secondNote')}</p> : null}
          </Card>
        </div>
        <div className="capa-side">
          <Card pad>
            <CardTitle>{t('ncr.links')}</CardTitle>
            <ul className="flow-links">
              {c.inspectionId ? (
                <li>
                  <span className="caption">{t('nav.inspections')}</span>
                  <Link to={`/inspections/${c.inspectionId}`}>{c.inspectionNumber}</Link>
                  {c.defectDescription ? <span className="secondary"> · {c.defectDescription}</span> : null}
                </li>
              ) : null}
              {c.ncrId ? (
                <li>
                  <span className="caption">{t('nav.ncr')}</span>
                  <Link to={`/ncr/${c.ncrId}`}>{c.ncrNumber}</Link>
                </li>
              ) : null}
              <li>
                <span className="caption">{t('defect.supplier')}</span>
                {c.supplierName ?? '–'}
              </li>
            </ul>
          </Card>
          <FlowHistory rows={c.history} />
        </div>
      </div>
      {c.can.canApprove || c.can.canSecondApprove ? (
        <div className="sticky-actions capa-actions-bar">
          {c.can.canApprove || c.can.canSecondApprove ? (
            <Button block icon="check" onClick={() => setDeciding(true)}>
              {c.can.canSecondApprove ? t('approval2.give') : t('concession.decide')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {deciding ? <ConcessionDecisionDialog concession={c} onDone={put} onConflict={onConflict} onClose={() => setDeciding(false)} /> : null}
    </div>
  );
}
