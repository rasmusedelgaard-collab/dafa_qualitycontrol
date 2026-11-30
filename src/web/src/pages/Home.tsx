import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { permissions, qk, useApi, useMe, useSites } from '../app/context';
import { Card, CardTitle, EmptyState, ErrorState, Icon, SkeletonRows, type IconName } from '../components';
import { useT } from '../i18n';
import { InspectionCards } from './inspect/InspectionCards';
import { CapaCards } from './capa/CapaCards';
import { capaCountQuery } from '../shell/AppShell';
import { NcrCards } from './flow/NcrCards';

const OPEN_SHOWN = 5;

/**
 * My work: the start page for every user, in the same order for every role (Release 4): first
 * "New inspection" as the one big action, then what to work on next, then the way to registers
 * and dashboards. Inspectors see their open inspections (in progress and
 * returned), QC managers how many inspections wait for their approval and how many CAPAs wait for
 * their verification; everyone sees the CAPAs they are responsible for or have an open action in.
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
    queryFn: () =>
      api.getInspections({
        mine: true,
        status: 'InProgress,Returned',
        pageSize: OPEN_SHOWN,
      }),
    enabled: perms.canInspect,
  });
  // Same query as the Approvals and NCR badges in the navigation, so they share one request:
  // first and second approvals, concessions and NCR reviews waiting for this user (Release 4).
  const summary = useQuery({
    queryKey: qk.approvalSummary,
    queryFn: () => api.getApprovalSummary(),
    enabled: perms.canSeeNcr,
    refetchInterval: 60_000,
  }).data;
  const waiting = summary?.total;
  const reviews = useQuery({
    queryKey: qk.ncrs('home-review'),
    queryFn: () => api.getNcrs({ reviewByMe: true, status: 'InReview', pageSize: OPEN_SHOWN }),
    enabled: perms.canSeeNcr && (summary?.ncrReviews ?? 0) > 0,
  });
  // Same query as the CAPA badge in the navigation.
  const capaCount = useQuery({
    ...capaCountQuery(api, perms.canRaiseCapa),
    enabled: perms.canSeeCapa,
    refetchInterval: 60_000,
  }).data?.total;
  const myCapas = useQuery({
    queryKey: qk.capas('home-mine'),
    queryFn: () =>
      api.getCapas({
        mine: true,
        status: 'Open,InProgress',
        pageSize: OPEN_SHOWN,
      }),
    enabled: perms.canSeeCapa,
  });
  const capaCaption =
    capaCount === undefined ? '…' : perms.canRaiseCapa ? (capaCount > 0 ? t('home.verify', { n: capaCount }) : t('home.verifyNone')) : capaCount > 0 ? t('home.capaOpen', { n: capaCount }) : t('home.capasNone');
  const showMyCapas = perms.canSeeCapa && (perms.canRaiseCapa || (myCapas.data?.total ?? 0) > 0);

  const showApprovals = perms.canApprove || (waiting ?? 0) > 0;
  const attention = showApprovals || perms.canSeeCapa;

  return (
    <div className="page home">
      <header className="page-head page-head--stack">
        <h1 className="h1">{t('home.greeting', { name: firstName })}</h1>
        <p className="secondary">{t('home.intro')}</p>
      </header>

      {/* 1. Start: the one big action, first for everyone who inspects. */}
      {perms.canInspect ? (
        <Link to="/inspect/new" className="home-cta">
          <span className="tile tile--xl" aria-hidden="true">
            <Icon name="scan" size={26} />
          </span>
          <span className="home-cta__text">
            <strong>{t('nav.newInspection')}</strong>
            <span>{t('home.ctaHint')}</span>
          </span>
          <Icon name="chevronRight" size={22} stroke={2.2} />
        </Link>
      ) : null}

      {/* 2. What to work on next: approvals, CAPAs, open and returned inspections. */}
      <section className="home-section" aria-labelledby="home-next">
        <h2 className="h2 home-section__title" id="home-next">
          {t('home.next')}
        </h2>
        {attention ? (
          <div className="home-attn">
            {showApprovals ? (
              <Link to="/approvals" className="home-attn__item">
                <span className={`tile${waiting ? ' tone-amber' : ''}`} aria-hidden="true">
                  <Icon name="check" />
                </span>
                <span className="home-attn__text">
                  <strong>{t('nav.approvals')}</strong>
                  <span className="caption">{waiting === undefined ? '…' : waiting > 0 ? t('home.waiting', { n: waiting }) : t('home.approvalsNone')}</span>
                </span>
                <Icon name="chevronRight" size={18} />
              </Link>
            ) : null}
            {perms.canSeeCapa ? (
              <Link to={perms.canRaiseCapa ? '/capa?status=Verification' : '/capa?mine=1'} className="home-attn__item">
                <span className={`tile${capaCount ? ' tone-amber' : ''}`} aria-hidden="true">
                  <Icon name="wrench" />
                </span>
                <span className="home-attn__text">
                  <strong>{t('nav.capa')}</strong>
                  <span className="caption">{capaCaption}</span>
                </span>
                <Icon name="chevronRight" size={18} />
              </Link>
            ) : null}
          </div>
        ) : null}
        {(reviews.data?.items.length ?? 0) > 0 ? (
          <Card pad>
            <CardTitle
              action={
                reviews.data!.total > OPEN_SHOWN ? (
                  <Link to="/ncr?review=1" className="link-btn">
                    {t('home.showAll', { n: reviews.data!.total })}
                  </Link>
                ) : null
              }
            >
              {t('home.ncrReviews')}
            </CardTitle>
            <NcrCards caption={t('home.ncrReviews')} rows={reviews.data!.items} />
          </Card>
        ) : null}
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
        {showMyCapas ? (
          <Card pad>
            <CardTitle
              action={
                (myCapas.data?.total ?? 0) > OPEN_SHOWN ? (
                  <Link to="/capa?mine=1" className="link-btn">
                    {t('home.showAll', { n: myCapas.data!.total })}
                  </Link>
                ) : null
              }
            >
              {t('home.capas')}
            </CardTitle>
            {myCapas.isLoading ? (
              <SkeletonRows rows={2} label={t('common.loading')} />
            ) : myCapas.isError ? (
              <ErrorState onRetry={() => void myCapas.refetch()} />
            ) : (myCapas.data?.items.length ?? 0) === 0 ? (
              <EmptyState compact title={t('home.capasNone')} />
            ) : (
              <CapaCards caption={t('home.capas')} rows={myCapas.data!.items} />
            )}
          </Card>
        ) : null}
      </section>

      {/* 3. Everything else: registers and dashboards. */}
      <section className="home-section" aria-labelledby="home-more">
        <h2 className="h2 home-section__title" id="home-more">
          {t('home.more')}
        </h2>
        <div className="tiles tiles--small">
          <HomeTile to="/inspections" icon="clipboard" label={t('nav.inspections')} />
          <HomeTile to="/defects" icon="flag" label={t('nav.defects')} />
          {perms.canSeeNcr ? <HomeTile to="/ncr" icon="alert" label={t('nav.ncr')} /> : null}
          {perms.canSeeNcr ? <HomeTile to="/concessions" icon="tag" label={t('nav.concessions')} /> : null}
          {perms.canSeeDashboards ? (
            // The phone tab bar has no Dashboards tab; this tile is the way in for QC managers and management.
            <HomeTile to="/dashboards" icon="chart" label={t('nav.dashboards')} />
          ) : null}
          {perms.canSeeDashboards ? <HomeTile to="/suppliers" icon="building" label={t('nav.suppliers')} /> : null}
        </div>
      </section>
      <p className="caption">
        {t('common.sites')}: {sites.map((s) => s.name).join(', ') || t('common.none')}
      </p>
    </div>
  );
}

/** A small "go to" tile of My work. */
function HomeTile({ to, icon, label, caption }: { to: string; icon: IconName; label: string; caption?: string }) {
  return (
    <Link to={to} className="home-tile">
      <span className="tile" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <span className="home-attn__text">
        <strong>{label}</strong>
        {caption ? <span className="caption">{caption}</span> : null}
      </span>
    </Link>
  );
}
