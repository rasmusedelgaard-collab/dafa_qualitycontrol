// Round 3, batch A: the orders the search opens. An item or a customer opens its orders; an order
// shows what happened to it: its inspections, their defects and photos, NCRs and complaints.
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { Order, OrderDefect, OrderHistory, OrderKindFilter, OrderQuery } from '../../api/types';
import { permissions, qk, useApi, useMe, useSites } from '../../app/context';
import { ButtonLink, Card, CardTitle, ChipSelect, ClearFilters, FilterBar, EmptyState, ErrorState, PageTopBar, Pager, Pill, SkeletonRows, Table, TextInput, usePaging, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { NCR_STATUS_TONE } from '../flow/labels';
import { InspectionCards } from '../inspect/InspectionCards';
import { SEVERITY_TONE } from '../inspect/labels';
import { NotFound } from '../NotFound';
import { CustomerName } from '../records/CustomerName';
import { COMPLAINT_TONE } from '../records/labels';

const KINDS: OrderKindFilter[] = ['Production', 'Purchase'];

function useKindLabel() {
  const t = useT();
  return (kind: string) => t(kind === 'Purchase' ? 'search.purchaseOrder' : 'search.productionOrder');
}

const item = (o: Pick<Order, 'itemNo' | 'itemName'>) => [o.itemNo, o.itemName].filter(Boolean).join(' ');
/** "Type: description", or one of them when the other is empty or the same text (as in the search). */
const defectTitle = (d: OrderDefect) =>
  d.defectTypeName && d.defectTypeName.trim().toLowerCase() === d.description.trim().toLowerCase() ? d.defectTypeName : [d.defectTypeName, d.description].filter(Boolean).join(': ');
const planned = (o: Order) => [o.plannedStart, o.plannedEnd].filter((d): d is string => !!d).map((d) => formatDate(d)).join(' – ');

/** Manage › Orders: every order the user can see; ?item= or ?customer= (from the search) narrows it to one item or customer. */
export function OrderList() {
  const api = useApi();
  const t = useT();
  const navigate = useNavigate();
  const sites = useSites();
  const kindLabel = useKindLabel();
  const [params, setParams] = useSearchParams();
  const itemNo = params.get('item') ?? '';
  const customer = params.get('customer') ?? '';
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<OrderKindFilter | undefined>();
  // Round 3, batch B: a customer from the search opens its orders at its own site (?site=).
  const urlSite = params.get('site') || undefined;
  const [siteId, setSiteId] = useState<string | undefined>(urlSite);
  const [seenSite, setSeenSite] = useState(urlSite);
  if (seenSite !== urlSite) {
    setSeenSite(urlSite);
    setSiteId(urlSite);
  }
  const search = useDebouncedValue(q.trim());
  const query: OrderQuery = { q: search || undefined, kind, siteId, itemNo: itemNo || undefined, customer: customer || undefined };
  const paging = usePaging('orders', JSON.stringify(query));
  const list = useQuery({
    queryKey: qk.orders('list', query, paging.page, paging.pageSize),
    queryFn: () => api.searchOrders({ ...query, page: paging.page, pageSize: paging.pageSize }),
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.items ?? [];
  const clear = () => {
    setQ('');
    setKind(undefined);
    setSiteId(undefined);
    setParams(new URLSearchParams());
  };
  const all = t('inspect.all');
  const title = itemNo ? t('orders.ofItem', { item: itemNo }) : customer ? t('orders.ofCustomer', { customer }) : t('nav.orders');
  const itemName = itemNo ? rows.find((o) => o.itemNo === itemNo)?.itemName : undefined;
  const columns: Column<Order>[] = [
    { key: 'no', header: t('inspect.order'), className: 'nowrap', render: (o) => <strong>{o.orderNo}</strong> },
    { key: 'kind', header: t('orders.kind'), className: 'nowrap', render: (o) => kindLabel(o.kind) },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (o) => item(o) },
    { key: 'party', header: `${t('inspect.customer')} / ${t('defect.supplier')}`, render: (o) => o.customerName ?? o.supplierName ?? '–' },
    { key: 'qty', header: t('orders.quantity'), className: 'num nowrap', render: (o) => `${formatNumber(o.quantity)} ${o.unit}` },
    { key: 'planned', header: t('orders.planned'), className: 'nowrap', render: (o) => planned(o) || '–' },
    { key: 'site', header: t('common.site'), render: (o) => o.siteCode },
    { key: 'status', header: t('orders.erpStatus'), className: 'col-optional', render: (o) => o.status ?? '–' },
  ];
  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__text">
          <h1 className="h1">{title}</h1>
          <p className="secondary">{itemName ?? t('orders.intro')}</p>
        </div>
      </header>
      <Card pad>
        <div className="toolbar">
          <TextInput type="search" className="toolbar__search" aria-label={t('common.search')} placeholder={t('orders.searchHint')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <FilterBar
          active={[kind, siteId].filter(Boolean).length}
          aside={
            <ClearFilters active={q.trim() !== '' || !!kind || !!siteId || !!itemNo || !!customer} onClear={clear} />
          }
        >
          <ChipSelect allLabel={all} label={t('orders.kind')} options={KINDS.map((k) => ({ value: k, label: kindLabel(k) }))} value={kind} onChange={(v) => setKind((v || undefined) as OrderKindFilter | undefined)} />
          {sites.length > 1 ? <ChipSelect allLabel={all} label={t('common.site')} options={sites.map((s) => ({ value: s.id, label: s.code }))} value={siteId} onChange={(v) => setSiteId(v || undefined)} /> : null}
        </FilterBar>
        {list.isLoading ? (
          <SkeletonRows rows={5} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon="clipboard" title={t('orders.none')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={title} columns={columns} rows={rows} rowKey={(o) => o.id} onRowClick={(o) => navigate(`/orders/${o.id}`)} />
            </div>
            <ul className="inspection-cards show-phone" aria-label={title}>
              {rows.map((o) => (
                <li key={o.id}>
                  <Link to={`/orders/${o.id}`} className="inspection-card">
                    <span className="inspection-card__top">
                      <strong>{o.orderNo}</strong>
                      <Pill small>{kindLabel(o.kind)}</Pill>
                    </span>
                    <span>{item(o)}</span>
                    <span className="caption">{[o.siteCode, o.customerName ?? o.supplierName, planned(o)].filter(Boolean).join(' · ')}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <Pager total={list.data!.total} paging={paging} label={title} />
          </>
        )}
      </Card>
    </div>
  );
}

/** One order: what it is, and its inspections, defects, NCRs, complaints and photos. */
export function OrderDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const perms = permissions(useMe());
  const kindLabel = useKindLabel();
  const history = useQuery({ queryKey: qk.orders('history', id), queryFn: () => api.getOrderHistory(id), retry: false });
  if (history.error instanceof ApiError && history.error.status === 404) return <NotFound />;
  if (history.isError) {
    return (
      <div className="page">
        <ErrorState onRetry={() => void history.refetch()} />
      </div>
    );
  }
  if (!history.data) {
    return (
      <div className="page">
        <SkeletonRows rows={6} label={t('common.loading')} />
      </div>
    );
  }
  const h = history.data;
  const o = h.order;
  return (
    <div className="page">
      <PageTopBar fallback="/orders" />
      <header className="page-head">
        <div className="page-head__text">
          <h1 className="h1">{o.orderNo}</h1>
          <p className="secondary">
            {kindLabel(o.kind)} · {item(o)}
          </p>
        </div>
        {perms.canInspect ? (
          <ButtonLink to={`/inspect/new?order=${o.id}`} icon="scan" size="md">
            {t('orders.startInspection')}
          </ButtonLink>
        ) : null}
      </header>
      <Card pad>
        <dl className="facts">
          <div>
            <dt>{t('inspect.item')}</dt>
            <dd>
              <Link to={`/orders?item=${encodeURIComponent(o.itemNo)}`}>{item(o)}</Link>
            </dd>
          </div>
          {o.customerName ? (
            <div>
              <dt>{t('inspect.customer')}</dt>
              <dd>
                <Link to={`/orders?customer=${encodeURIComponent(o.customerName)}`}>{o.customerName}</Link>
              </dd>
            </div>
          ) : null}
          {o.supplierName ? (
            <div>
              <dt>{t('defect.supplier')}</dt>
              <dd>{[o.supplierNumber, o.supplierName].filter(Boolean).join(' ')}</dd>
            </div>
          ) : null}
          <div>
            <dt>{t('orders.quantity')}</dt>
            <dd>
              {formatNumber(o.quantity)} {o.unit}
            </dd>
          </div>
          <div>
            <dt>{t('orders.planned')}</dt>
            <dd>{planned(o) || '–'}</dd>
          </div>
          <div>
            <dt>{t('common.site')}</dt>
            <dd>{o.siteCode}</dd>
          </div>
          <div>
            <dt>{t('orders.erpStatus')}</dt>
            <dd>{o.status ?? '–'}</dd>
          </div>
        </dl>
      </Card>
      <OrderSections history={h} />
    </div>
  );
}

function Section({ id, title, count, empty, children }: { id: string; title: string; count: number; empty: string; children: ReactNode }) {
  return (
    <Card pad aria-labelledby={id}>
      <CardTitle id={id}>
        {title} <span className="search-count">{formatNumber(count)}</span>
      </CardTitle>
      {count === 0 ? <p className="muted">{empty}</p> : children}
    </Card>
  );
}

function OrderSections({ history: h }: { history: OrderHistory }) {
  const api = useApi();
  const t = useT();
  return (
    <>
      <Section id="order-inspections" title={t('orders.inspections')} count={h.inspections.length} empty={t('orders.noInspections')}>
        <InspectionCards rows={h.inspections} caption={t('orders.inspections')} />
      </Section>
      <Section id="order-defects" title={t('orders.defects')} count={h.defects.length} empty={t('orders.noDefects')}>
        <ul className="inspection-cards" aria-label={t('orders.defects')}>
          {h.defects.map((d) => (
            <li key={d.id}>
              <Link to={`/inspections/${d.inspectionId}`} className="inspection-card">
                <span className="inspection-card__top">
                  <strong className="capa-card__title">{defectTitle(d)}</strong>
                  <Pill small tone={SEVERITY_TONE[d.severity]}>
                    {t(`severity.${d.severity}` as MessageKey)}
                  </Pill>
                </span>
                <span className="caption">
                  {[d.inspectionNumber, `${formatNumber(d.quantity)}`, t(`disposition.${d.disposition}` as MessageKey), formatDate(d.createdAt)].join(' · ')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
      <Section id="order-ncrs" title={t('orders.ncrs')} count={h.ncrs.length} empty={t('orders.noNcrs')}>
        <ul className="inspection-cards" aria-label={t('orders.ncrs')}>
          {h.ncrs.map((n) => (
            <li key={n.id}>
              <Link to={`/ncr/${n.id}`} className="inspection-card">
                <span className="inspection-card__top">
                  <strong>{n.number}</strong>
                  <Pill small tone={NCR_STATUS_TONE[n.status]}>
                    {t(`ncr.status.${n.status}` as MessageKey)}
                  </Pill>
                </span>
                <span className="capa-card__title">{n.description}</span>
                <span className="caption">{[`${formatNumber(n.quantity)} ${n.unit}`, n.location, formatDate(n.createdAt)].filter(Boolean).join(' · ')}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
      <Section id="order-complaints" title={t('orders.complaints')} count={h.complaints.length} empty={t('orders.noComplaints')}>
        <ul className="inspection-cards" aria-label={t('orders.complaints')}>
          {h.complaints.map((c) => (
            <li key={c.id}>
              <Link to={`/complaints/${c.id}`} className="inspection-card">
                <span className="inspection-card__top">
                  <strong>{c.number}</strong>
                  <Pill small tone={COMPLAINT_TONE[c.status]}>
                    {t(`complaint.status.${c.status}` as MessageKey)}
                  </Pill>
                </span>
                <span className="capa-card__title">{c.description}</span>
                {/* Round 3, batch B: the customer as number and name from the customer list. */}
                <span className="caption order-complaint__meta">
                  <CustomerName c={c} />
                  <span>{formatDate(c.receivedOn)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
      <Section id="order-photos" title={t('orders.photos')} count={h.photos.length} empty={t('orders.noPhotos')}>
        <ul className="photo-grid" aria-label={t('orders.photos')}>
          {h.photos.map((p) => (
            <li key={p.id}>
              <Link to={`/inspections/${p.inspectionId}`} className="photo-tile">
                <img src={api.photoUrl(p.inspectionId, p.id, p.annotated)} alt={p.caption || t('orders.photoFrom', { number: p.inspectionNumber })} loading="lazy" />
                <span className="photo-tile__text">
                  <strong>{p.inspectionNumber}</strong>
                  {p.caption ? <span className="caption">{p.caption}</span> : null}
                  <span className="caption">{formatDate(p.uploadedAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
