/* eslint-disable react-refresh/only-export-components */
import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { apiMode } from '../api';
import { useQuery } from '@tanstack/react-query';
import { permissions, primaryRole, qk, useApi, useMe } from '../app/context';
import { Avatar, Icon, RouteErrorBoundary, Skeleton, type IconName } from '../components';
import { useT, type MessageKey } from '../i18n';
import { useAppUpdate } from '../lib/appUpdate';
import { localStore } from '../lib/storage';
import { GlobalSearch } from './GlobalSearch';
import { NotificationBell } from './NotificationBell';
import { UserSwitcher } from './UserSwitcher';
import { BrandMark, TopbarMark } from './Brand';
import type { Api } from '../api/api';

/**
 * The count behind the CAPA badge and the My work tile: for verifiers (QC managers, admins) the
 * CAPAs waiting for verification at their sites, for everyone else their own open CAPAs and actions.
 */
export function capaCountQuery(api: Api, verifier: boolean) {
  return verifier
    ? { queryKey: qk.capas('count', 'verification'), queryFn: () => api.getCapas({ status: 'Verification', pageSize: 1 }) }
    : { queryKey: qk.capas('count', 'mine'), queryFn: () => api.getCapas({ mine: true, status: 'Open,InProgress', pageSize: 1 }) };
}

export interface NavItem {
  to: string;
  label: MessageKey;
  icon: IconName;
  badge?: number;
  end?: boolean;
}

/** Navigation for the signed-in user: the mobile-first Inspect area and the desktop Manage area. */
const SELF_TO_DO = 'Assigned,InProgress';

export function useNavigation(): { inspect: NavItem[]; manage: NavItem[]; tabs: NavItem[] } {
  const me = useMe();
  const api = useApi();
  const perms = permissions(me);
  // What waits for this user's decision (first and second approvals, concessions, NCR reviews),
  // shown as badges; refreshed every minute and after each decision.
  const summary = useQuery({
    queryKey: qk.approvalSummary,
    queryFn: () => api.getApprovalSummary(),
    enabled: perms.canSeeNcr,
    refetchInterval: 60_000,
  }).data;
  const waiting = summary?.total;
  // CAPA badge: what waits for this user. QC managers and admins: CAPAs waiting for verification;
  // everyone else: their open CAPAs and CAPAs with an open action of theirs. Shared with My work.
  const capaBadge = useQuery({
    ...capaCountQuery(api, perms.canRaiseCapa),
    enabled: perms.canSeeCapa,
    refetchInterval: 60_000,
  }).data?.total;
  // Supplier users: CAPAs waiting for their answer (same query as their My work).
  const supplierSummary = useQuery({
    queryKey: qk.supplier('summary'),
    queryFn: () => api.getSupplierSummary(),
    enabled: perms.isSupplier,
    refetchInterval: 60_000,
  }).data;
  const supplierBadge = supplierSummary?.capasToAnswer;
  // Release 4 (P15): self-inspections the supplier still has to do (assigned, in progress).
  const selfBadge = useQuery({
    queryKey: qk.supplier('self', SELF_TO_DO, 'count'),
    queryFn: () => api.getSupplierSelfInspections({ status: SELF_TO_DO, pageSize: 1 }),
    enabled: perms.isSupplier,
    refetchInterval: 60_000,
  }).data?.total;
  if (perms.isSupplier) {
    // Reduced navigation (R3): My work, their shared inspections, defects and escalated CAPAs.
    const items: NavItem[] = [
      { to: '/', label: 'nav.home', icon: 'home', end: true },
      { to: '/inspections', label: 'nav.inspections', icon: 'clipboard' },
      { to: '/defects', label: 'nav.defects', icon: 'flag' },
      { to: '/capa', label: 'nav.capa', icon: 'wrench', badge: supplierBadge || undefined },
      { to: '/ncr', label: 'nav.ncr', icon: 'alert' },
      { to: '/self-inspections', label: 'nav.selfInspections', icon: 'check', badge: selfBadge || undefined },
      { to: '/documents', label: 'nav.documents', icon: 'doc' },
    ];
    // Four tabs fit a phone; shared NCRs are reached from My work there.
    return { inspect: items, manage: [], tabs: items.filter((x) => x.to !== '/ncr' && x.to !== '/documents' && x.to !== '/self-inspections') };
  }
  const capa: NavItem = { to: '/capa', label: 'nav.capa', icon: 'wrench', badge: capaBadge || undefined };
  const approvals: NavItem = { to: '/approvals', label: 'nav.approvals', icon: 'check', badge: waiting || undefined };
  // Second approvers by rule and concession approvers need not be QC managers (Release 4, P22).
  const showApprovals = perms.canApprove || (waiting ?? 0) > 0;
  const inspect: NavItem[] = [
    { to: '/', label: 'nav.home', icon: 'home', end: true },
    ...(perms.canInspect ? [{ to: '/inspect/new', label: 'nav.newInspection' as const, icon: 'scan' as const }] : []),
    { to: '/inspections', label: 'nav.inspections', icon: 'clipboard' },
  ];
  const manage: NavItem[] = [
    ...(showApprovals ? [approvals] : []),
    // Round 3, batch A: the orders, with what happened to each (also where the search opens an item or a customer).
    { to: '/orders', label: 'nav.orders', icon: 'archive' },
    { to: '/defects', label: 'nav.defects', icon: 'flag' },
    ...(perms.canSeeNcr ? [{ to: '/ncr', label: 'nav.ncr' as const, icon: 'alert' as const, badge: summary?.ncrReviews || undefined }] : []),
    ...(perms.canSeeNcr ? [{ to: '/concessions', label: 'nav.concessions' as const, icon: 'tag' as const }] : []),
    ...(perms.canSeeCapa ? [capa] : []),
    ...(perms.canSeeComplaints ? [{ to: '/complaints', label: 'nav.complaints' as const, icon: 'chat' as const }] : []),
    ...(perms.canSeeSelfInspections ? [{ to: '/self-inspections', label: 'nav.selfInspections' as const, icon: 'check' as const }] : []),
    ...(perms.canSeeDashboards ? [{ to: '/suppliers', label: 'nav.suppliers' as const, icon: 'building' as const }] : []),
    ...(perms.canSeeDashboards ? [{ to: '/dashboards', label: 'nav.dashboards' as const, icon: 'chart' as const }] : []),
    ...(perms.canManageTemplates ? [{ to: '/templates', label: 'nav.templates' as const, icon: 'list' as const }] : []),
    ...(perms.canSeeSettings ? [{ to: '/settings', label: 'nav.settings' as const, icon: 'gear' as const }] : []),
    // Release 4 (D1): QC managers and management reach Settings › Documents only.
    ...(!perms.canSeeSettings && perms.canSeeDocuments ? [{ to: '/settings/documents', label: 'nav.documents' as const, icon: 'doc' as const }] : []),
  ];
  const tabs: NavItem[] = [
    inspect[0]!,
    ...(perms.canInspect ? [{ to: '/inspect/new', label: 'nav.newInspection' as const, icon: 'scan' as const }] : []),
    { to: '/inspections', label: 'nav.inspections', icon: 'clipboard' },
    ...(showApprovals ? [approvals] : [{ to: '/defects', label: 'nav.defects' as const, icon: 'flag' as const }]),
    // No fifth tab for CAPA: the labels no longer fit at 360-390 px in Danish and Polish. On a
    // phone, CAPA is reached from My work (tile with the count, and the list of my CAPAs).
  ];
  return { inspect, manage, tabs };
}

function NavLinkItem({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const t = useT();
  const label = t(item.label);
  return (
    // Collapsed (round 3, batch A): icon only; the label stays for screen readers and as a tooltip.
    <NavLink to={item.to} end={item.end} className="nav-link" title={collapsed ? (item.badge ? `${label} (${item.badge})` : label) : undefined}>
      <Icon name={item.icon} />
      <span className={collapsed ? 'sr-only' : 'nav-link__label'}>{label}</span>
      {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
    </NavLink>
  );
}

/** Round 3, batch A: the desktop sidebar can be collapsed to icons; remembered in this browser. */
const COLLAPSED_KEY = 'dafa.sidebar.collapsed';

export function useSidebarCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => localStore.get(COLLAPSED_KEY) === '1');
  const toggle = () =>
    setCollapsed((c) => {
      if (c) localStore.remove(COLLAPSED_KEY);
      else localStore.set(COLLAPSED_KEY, '1');
      return !c;
    });
  return [collapsed, toggle];
}

function Sidebar({ inspect, manage, onUser }: { inspect: NavItem[]; manage: NavItem[]; onUser: () => void }) {
  const me = useMe();
  const t = useT();
  const role = primaryRole(me);
  const [collapsed, toggle] = useSidebarCollapsed();
  const groupLabel = me.isExternal ? (me.supplierName ?? t('role.Supplier')) : t('nav.inspect');
  return (
    <nav id="sidebar" className={collapsed ? 'sidebar sidebar--collapsed' : 'sidebar'} aria-label="Main">
      <div className="sidebar__top">
        <Link to="/" className="brand" aria-label={`${t('app.name')} ${t('app.subtitle')}, ${t('nav.home')}`} title={collapsed ? t('app.name') : undefined}>
          <BrandMark />
        </Link>
        <button
          type="button"
          className="sidebar__toggle"
          aria-label={t('nav.sidebar')}
          aria-expanded={!collapsed}
          aria-controls="sidebar"
          title={collapsed ? t('nav.sidebar.expand') : t('nav.sidebar.collapse')}
          onClick={toggle}
        >
          <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={16} stroke={2.2} />
        </button>
      </div>
      <span className={collapsed ? 'sr-only' : 'nav-group'}>{groupLabel}</span>
      {inspect.map((item) => (
        <NavLinkItem key={item.to} item={item} collapsed={collapsed} />
      ))}
      {manage.length > 0 ? <span className={collapsed ? 'nav-group nav-group--rule' : 'nav-group'}>{collapsed ? <span className="sr-only">{t('nav.manage')}</span> : t('nav.manage')}</span> : null}
      {manage.map((item) => (
        <NavLinkItem key={item.to} item={item} collapsed={collapsed} />
      ))}
      <div style={{ flex: '1 1 auto', minHeight: 24 }} />
      <button
        type="button"
        className="user-card"
        onClick={onUser}
        aria-haspopup="dialog"
        title={collapsed ? me.name : undefined}
        aria-label={`${me.initials} ${me.name}${role ? ` ${t(`role.${role}`)}` : ''}. ${me.authMode === 'Dev' ? t('signin.switchUser') : t('nav.profile')}`}
      >
        <Avatar initials={me.initials} solid />
        <span className="stack" style={{ minWidth: 0 }}>
          <span className="user-card__name truncate">{me.name}</span>
          <span className="caption truncate">{role ? t(`role.${role}`) : ''}</span>
        </span>
        <span className="user-card__chev" aria-hidden="true">
          <Icon name="chevronDown" size={14} stroke={2.4} />
        </span>
      </button>
      {me.authMode === 'Dev' ? <span className="mode-note">{apiMode === 'mock' ? t('shell.devMock') : t('shell.devTest')}</span> : null}
    </nav>
  );
}

function TopBar({ onUser }: { onUser: () => void }) {
  const me = useMe();
  const t = useT();
  return (
    <header className="topbar">
      <Link to="/" className="topbar__brand" aria-label={t('app.name')}>
        <TopbarMark />
      </Link>
      <GlobalSearch />
      <div className="spacer" />
      <NotificationBell />
      <div id="topbar-actions" className="topbar__actions" />
      <button type="button" className="topbar__avatar" onClick={onUser} aria-haspopup="dialog" aria-label={`${me.initials} ${me.name}. ${me.authMode === 'Dev' ? t('signin.switchUser') : t('nav.profile')}`}>
        <Avatar initials={me.initials} solid size="lg" />
      </button>
    </header>
  );
}

function TabBar({ items }: { items: NavItem[] }) {
  const t = useT();
  // Round 3, batch B: the bar's real height (a label can wrap to two lines) for the sticky page
  // buttons above it (--tabbar-h).
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = ref.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      const h = nav.offsetHeight;
      if (h > 0) root.style.setProperty('--tabbar-h', `${h}px`);
      else root.style.removeProperty('--tabbar-h');
    });
    observer.observe(nav);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--tabbar-h');
    };
  }, []);
  return (
    <nav ref={ref} className="tabbar" aria-label="Main, phone">
      {items.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className="tabbar__link">
          <Icon name={item.icon} size={22} stroke={1.9} />
          {t(item.label)}
          {item.badge ? <span className="tabbar__badge">{item.badge}</span> : null}
        </NavLink>
      ))}
    </nav>
  );
}

/** Sidebar + top bar + routed page; the sidebar becomes a bottom tab bar under 720px. */
export function AppShell() {
  const nav = useNavigation();
  const t = useT();
  const [switching, setSwitching] = useState(false);
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  // Move focus to the page on navigation so keyboard and screen-reader users land on new content.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div className="shell">
      <a
        href="#main-content"
        className="skip-link"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>
      <Sidebar inspect={nav.inspect} manage={nav.manage} onUser={() => setSwitching(true)} />
      <div className="main">
        <TopBar onUser={() => setSwitching(true)} />
        <main ref={mainRef} id="main-content" tabIndex={-1} style={{ outline: 'none' }}>
          <Suspense
            fallback={
              <div className="page" style={{ paddingTop: 10 }} role="status" aria-label={t('common.loading')}>
                <Skeleton width={220} height={30} />
                <Skeleton height={180} radius={18} />
              </div>
            }
          >
            <RouteErrorBoundary key={location.pathname}>
              <Outlet />
            </RouteErrorBoundary>
          </Suspense>
        </main>
      </div>
      <TabBar items={nav.tabs} />
      {switching ? <UserSwitcher onClose={() => setSwitching(false)} /> : null}
      <UpdateNotice pathname={location.pathname} />
    </div>
  );
}

/**
 * A newer version is deployed but reloading now could lose input (lib/appUpdate.ts). It stays until
 * the user updates or the app reloads by itself at the next page change or resume.
 */
function UpdateNotice({ pathname }: { pathname: string }) {
  const t = useT();
  const { available, updateNow } = useAppUpdate(pathname);
  if (!available) return null;
  return (
    <div className="update-notice toast" role="status">
      <span className="toast__text">{t('update.available')}</span>
      <button type="button" className="update-notice__action" onClick={updateNow}>
        {t('update.now')}
      </button>
    </div>
  );
}
