import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { SupplierNcr } from '../../api/types';
import { qk, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Icon, Pager, SkeletonRows, Table, usePaging, type Column } from '../../components';
import { useT, type MessageKey } from '../../i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { NotFound } from '../NotFound';
import { NcrPills } from '../flow/NcrCards';

/** NCRs DAFA shared with the supplier (Release 4, P14): material held, and what was decided. */
export function SupplierNcrList() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const paging = usePaging('supplier-ncrs');
  const query = { page: paging.page, pageSize: paging.pageSize };
  const list = useQuery({ queryKey: qk.supplier('ncrs', query), queryFn: () => api.getSupplierNcrs(query) });
  const columns: Column<SupplierNcr>[] = [
    { key: 'number', header: t('inspect.number'), className: 'nowrap', render: (x) => <strong>{x.number}</strong> },
    {
      key: 'status',
      header: t('inspect.status'),
      render: (x) => (
        <span className="pill-row">
          <NcrPills small ncr={x} />
        </span>
      ),
    },
    { key: 'item', header: t('inspect.item'), className: 'cell-wide', render: (x) => [x.itemNo, x.itemName].filter(Boolean).join(' ') },
    { key: 'qty', header: t('ncr.quantityHeld'), className: 'num nowrap', render: (x) => `${formatNumber(x.quantity, 2)} ${x.unit}` },
    { key: 'order', header: t('inspect.order'), className: 'nowrap', render: (x) => x.orderNo || '–' },
    { key: 'held', header: t('ncr.heldSince'), className: 'nowrap', render: (x) => formatDate(x.heldSince) },
  ];
  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('nav.ncr')}</h1>
        <p className="secondary">{t('portal.ncrIntro', { supplier: me.supplierName ?? '' })}</p>
      </header>
      <Card pad>
        {list.isLoading ? (
          <SkeletonRows rows={4} label={t('common.loading')} />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="alert" title={t('portal.ncrNone')} />
        ) : (
          <>
            <div className="hide-phone">
              <Table caption={t('nav.ncr')} columns={columns} rows={list.data!.items} rowKey={(x) => x.id} onRowClick={(x) => navigate(`/ncr/${x.id}`)} />
            </div>
            <ul className="inspection-cards show-phone" aria-label={t('nav.ncr')}>
              {list.data!.items.map((x) => (
                <li key={x.id}>
                  <Link to={`/ncr/${x.id}`} className="inspection-card">
                    <span className="inspection-card__top">
                      <strong>{x.number}</strong>
                      <NcrPills small ncr={x} />
                    </span>
                    <span className="capa-card__title">{[x.itemNo, x.itemName].filter(Boolean).join(' ')}</span>
                    <span className="caption">{[`${formatNumber(x.quantity, 2)} ${x.unit}`, x.orderNo, formatDate(x.heldSince)].filter(Boolean).join(' · ')}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <Pager total={list.data!.total} paging={paging} label={t('nav.ncr')} />
          </>
        )}
      </Card>
    </div>
  );
}

/** One shared NCR, read-only for the supplier. */
export function SupplierNcrDetail() {
  const { id = '' } = useParams();
  const api = useApi();
  const t = useT();
  const query = useQuery({ queryKey: qk.supplier('ncr', id), queryFn: () => api.getSupplierNcr(id) });
  if (query.isLoading) {
    return (
      <div className="page capa-page">
        <SkeletonRows rows={6} label={t('common.loading')} />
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
  const n = query.data;
  return (
    <div className="page capa-page">
      <header className="page-head page-head--stack">
        <Link to="/ncr" className="link-btn capa-back">
          <Icon name="chevronLeft" size={14} stroke={2.4} /> {t('nav.ncr')}
        </Link>
        <div className="run-head">
          <h1 className="h1">{n.number}</h1>
          <NcrPills ncr={n} />
        </div>
        <p className="capa-title">{[n.itemNo, n.itemName].filter(Boolean).join(' ')}</p>
        <p className="caption">{[n.siteCode, n.inspectionNumber, t('portal.sharedOn', { date: formatDateTime(n.sharedAt) })].filter(Boolean).join(' · ')}</p>
      </header>
      <Card pad>
        <CardTitle>{t('ncr.description')}</CardTitle>
        <p className="capa-text">{n.description}</p>
        <dl className="capa-facts">
          <div>
            <dt>{t('ncr.quantityHeld')}</dt>
            <dd>
              {formatNumber(n.quantity, 2)} {n.unit}
            </dd>
          </div>
          <div>
            <dt>{t('inspect.order')}</dt>
            <dd>{n.orderNo || '–'}</dd>
          </div>
          <div>
            <dt>{t('ncr.heldSince')}</dt>
            <dd>{formatDate(n.heldSince)}</dd>
          </div>
        </dl>
      </Card>
      <Card pad>
        <CardTitle>{t('ncr.decision')}</CardTitle>
        {n.disposition ? (
          <p className="flow-decision">
            <strong>{t(`disposition.${n.disposition}` as MessageKey)}</strong>
            {n.decidedAt ? <span className="caption">{formatDateTime(n.decidedAt)}</span> : null}
          </p>
        ) : (
          <p className="secondary">{t('ncr.notDecided')}</p>
        )}
      </Card>
    </div>
  );
}
