import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { permissions, qk, useApi, useMe, useSites } from '../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Icon, SkeletonRows } from '../components';
import { useT } from '../i18n';
import { InspectionCards } from './inspect/InspectionCards';

const OPEN_SHOWN = 5;

/**
 * My work: the start page for every user. Inspectors see their open inspections (in progress and
 * returned), QC managers how many inspections wait for their approval.
 */
export function Home() {
  const me = useMe();
  const api = useApi();
  const sites = useSites();
  const t = useT();
  const perms = permissions(me);
  const firstName = me.name.split(' ')[0] ?? me.name;
  const open = useQuery({
    queryKey: qk.inspections('home-open'),
    queryFn: () => api.getInspections({ mine: true, status: 'InProgress,Returned', pageSize: OPEN_SHOWN }),
    enabled: perms.canInspect,
  });
  // Same query as the Approvals badge in the navigation, so both share one request.
  const waiting = useQuery({
    queryKey: qk.inspections('approvals-count'),
    queryFn: () => api.getInspections({ status: 'Submitted', pageSize: 1 }),
    enabled: perms.canApprove,
    refetchInterval: 60_000,
  }).data?.total;

  return (
    <div className="page">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('home.greeting', { name: firstName })}</h1>
        <p className="secondary">{t('home.intro')}</p>
      </header>
      <div className="tiles">
        {perms.canInspect ? (
          <Link to="/inspect/new" className="tile-link">
            <Card pad>
              <span className="tile" aria-hidden="true">
                <Icon name="scan" />
              </span>
              <CardTitle>{t('nav.newInspection')}</CardTitle>
            </Card>
          </Link>
        ) : null}
        {perms.canApprove ? (
          <Link to="/approvals" className="tile-link">
            <Card pad>
              <span className="tile" aria-hidden="true">
                <Icon name="check" />
              </span>
              <span className="stack" style={{ gap: 4 }}>
                <CardTitle>{t('nav.approvals')}</CardTitle>
                <span className="caption">{waiting === undefined ? '…' : waiting > 0 ? t('home.waiting', { n: waiting }) : t('approvals.none')}</span>
              </span>
            </Card>
          </Link>
        ) : null}
        <Link to="/inspections" className="tile-link">
          <Card pad>
            <span className="tile" aria-hidden="true">
              <Icon name="clipboard" />
            </span>
            <CardTitle>{t('nav.inspections')}</CardTitle>
          </Card>
        </Link>
      </div>
      {perms.canInspect ? (
        <Card pad>
          <CardTitle
            action={
              (open.data?.total ?? 0) > OPEN_SHOWN ? (
                <Link to="/inspections" className="link-btn">
                  {t('home.showAll', { n: open.data!.total })}
                </Link>
              ) : null
            }
          >
            {t('home.open')}
          </CardTitle>
          {open.isLoading ? (
            <SkeletonRows rows={3} label={t('common.loading')} />
          ) : open.isError ? (
            <ErrorState onRetry={() => void open.refetch()} />
          ) : (open.data?.items.length ?? 0) === 0 ? (
            <EmptyState compact title={t('home.openNone')} />
          ) : (
            <InspectionCards caption={t('home.open')} rows={open.data!.items} />
          )}
        </Card>
      ) : null}
      <p className="caption">
        {t('common.sites')}: {sites.map((s) => s.name).join(', ') || t('common.none')}
      </p>
    </div>
  );
}
