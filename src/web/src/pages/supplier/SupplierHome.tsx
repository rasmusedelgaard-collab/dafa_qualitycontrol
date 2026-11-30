import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { qk, useApi, useMe } from '../../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Icon, SkeletonRows } from '../../components';
import { useT } from '../../i18n';
import { SupplierCapaCards, SupplierInspectionCards } from './SupplierCards';

const SHOWN = 5;

/**
 * My work for a supplier user (R3): what waits for their answer, their open actions and the latest
 * inspection results DAFA shared with them. Nothing else of DAFA is reachable from here.
 */
export function SupplierHome() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const firstName = me.name.split(' ')[0] ?? me.name;
  const summary = useQuery({
    queryKey: qk.supplier('summary'),
    queryFn: () => api.getSupplierSummary(),
    refetchInterval: 60_000,
  });
  const capas = useQuery({
    queryKey: qk.supplier('capas', 'open'),
    queryFn: () =>
      api.getSupplierCapas({
        status: 'Open,InProgress,Verification',
        pageSize: SHOWN,
      }),
  });
  const latest = useQuery({
    queryKey: qk.supplier('inspections', 'latest'),
    queryFn: () => api.getSupplierInspections({ pageSize: SHOWN }),
  });
  // Release 4 (P15): self-inspections DAFA asked for and not submitted yet (same query as the menu badge).
  const selfToDo = useQuery({
    queryKey: qk.supplier('self', 'Assigned,InProgress', 'count'),
    queryFn: () => api.getSupplierSelfInspections({ status: 'Assigned,InProgress', pageSize: 1 }),
    refetchInterval: 60_000,
  }).data?.total;
  const s = summary.data;
  const supplier = me.supplierName ?? s?.supplierName ?? '';

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('home.greeting', { name: firstName })}</h1>
        <p className="secondary">{t('portal.homeIntro', { supplier })}</p>
      </header>
      {/* Same order as My work for DAFA users: what to work on next first, then the registers. */}
      <section className="home-section" aria-labelledby="home-next">
        <h2 className="h2 home-section__title" id="home-next">
          {t('home.next')}
        </h2>
        <div className="home-attn">
          <Link to="/capa" className="home-attn__item">
            <span className={`tile${s && s.capasToAnswer > 0 ? ' tone-amber' : ''}`} aria-hidden="true">
              <Icon name="wrench" />
            </span>
            <span className="home-attn__text">
              <strong>{t('portal.toAnswer')}</strong>
              <span className="caption">{!s ? '…' : s.capasToAnswer > 0 ? t('portal.toAnswerN', { n: s.capasToAnswer }) : t('portal.toAnswerNone')}</span>
              {s && s.openActions > 0 ? <span className="caption">{t('portal.openActionsN', { n: s.openActions })}</span> : null}
            </span>
            <Icon name="chevronRight" size={18} />
          </Link>
          <Link to="/self-inspections" className="home-attn__item">
            <span className={`tile${selfToDo ? ' tone-amber' : ''}`} aria-hidden="true">
              <Icon name="check" />
            </span>
            <span className="home-attn__text">
              <strong>{t('nav.selfInspections')}</strong>
              <span className="caption">{selfToDo === undefined ? '…' : selfToDo > 0 ? t('self.toDoN', { n: selfToDo }) : t('self.supplierNone')}</span>
            </span>
            <Icon name="chevronRight" size={18} />
          </Link>
        </div>
        <Card pad>
          <CardTitle
            action={
              (capas.data?.total ?? 0) > SHOWN ? (
                <Link to="/capa" className="link-btn">
                  {t('home.showAll', { n: capas.data!.total })}
                </Link>
              ) : null
            }
          >
            {t('portal.capasTitle')}
          </CardTitle>
          {capas.isLoading ? (
            <SkeletonRows rows={2} label={t('common.loading')} />
          ) : capas.isError ? (
            <ErrorState onRetry={() => void capas.refetch()} />
          ) : (capas.data?.items.length ?? 0) === 0 ? (
            <EmptyState compact title={t('portal.capasNone')} />
          ) : (
            <SupplierCapaCards caption={t('portal.capasTitle')} rows={capas.data!.items} />
          )}
        </Card>

        <Card pad>
          <CardTitle
            action={
              (latest.data?.total ?? 0) > SHOWN ? (
                <Link to="/inspections" className="link-btn">
                  {t('home.showAll', { n: latest.data!.total })}
                </Link>
              ) : null
            }
          >
            {t('portal.latest')}
          </CardTitle>
          {latest.isLoading ? (
            <SkeletonRows rows={3} label={t('common.loading')} />
          ) : latest.isError ? (
            <ErrorState onRetry={() => void latest.refetch()} />
          ) : (latest.data?.items.length ?? 0) === 0 ? (
            <EmptyState compact title={t('portal.inspectionsNone')} />
          ) : (
            <SupplierInspectionCards caption={t('portal.latest')} rows={latest.data!.items} />
          )}
        </Card>
      </section>
      <section className="home-section" aria-labelledby="home-more">
        <h2 className="h2 home-section__title" id="home-more">
          {t('home.more')}
        </h2>
        <div className="tiles tiles--small">
          <Link to="/inspections" className="home-tile">
            <span className="tile" aria-hidden="true">
              <Icon name="clipboard" />
            </span>
            <span className="home-attn__text">
              <strong>{t('nav.inspections')}</strong>
              <span className="caption">
                {!s
                  ? '…'
                  : t('portal.sharedN', {
                      n: s.inspectionsShared,
                      failed: s.inspectionsFailed,
                    })}
              </span>
            </span>
          </Link>
          <Link to="/defects" className="home-tile">
            <span className="tile" aria-hidden="true">
              <Icon name="flag" />
            </span>
            <span className="home-attn__text">
              <strong>{t('nav.defects')}</strong>
            </span>
          </Link>
          {/* Release 4 (P14): NCRs DAFA shared with the supplier. */}
          <Link to="/ncr" className="home-tile">
            <span className="tile" aria-hidden="true">
              <Icon name="alert" />
            </span>
            <span className="home-attn__text">
              <strong>{t('nav.ncr')}</strong>
            </span>
          </Link>
        </div>
      </section>
    </div>
  );
}
