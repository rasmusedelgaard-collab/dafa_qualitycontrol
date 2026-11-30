/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Api } from '../api/api';
import type { Lookups, Me, Role, Site } from '../api/types';

// ----- API -----
const ApiContext = createContext<Api | null>(null);

export function ApiProvider({ api, children }: { api: Api; children: ReactNode }) {
  return <ApiContext.Provider value={api}>{children}</ApiContext.Provider>;
}

export function useApi(): Api {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi must be used inside ApiProvider');
  return api;
}

// ----- Query keys (one place, so invalidation stays consistent) -----
export const qk = {
  me: ['me'] as const,
  devConfig: ['dev-config'] as const,
  devUsers: ['dev-users'] as const,
  /** Logo and upload limit (anonymous). */
  branding: ['branding'] as const,
  sites: ['sites'] as const,
  lookups: ['lookups'] as const,
  notifications: ['notifications'] as const,
  orders: (...rest: unknown[]) => ['orders', ...rest] as const,
  templates: (...rest: unknown[]) => ['templates', ...rest] as const,
  inspections: (...rest: unknown[]) => ['inspections', ...rest] as const,
  capas: (...rest: unknown[]) => ['capas', ...rest] as const,
  supplier: (...rest: unknown[]) => ['supplier', ...rest] as const,
  ncrs: (...rest: unknown[]) => ['ncrs', ...rest] as const,
  concessions: (...rest: unknown[]) => ['concessions', ...rest] as const,
  /** What waits for the user (approvals, second approvals, concessions, NCR reviews). */
  approvalSummary: ['approval-summary'] as const,
  /** Release 4 (D1): instruction documents. */
  documents: (...rest: unknown[]) => ['documents', ...rest] as const,
  sampling: (...rest: unknown[]) => ['sampling', ...rest] as const,
  /** Release 4, batch H: customer complaints, supplier self-inspections and the defect photo gallery. */
  complaints: (...rest: unknown[]) => ['complaints', ...rest] as const,
  selfInspections: (...rest: unknown[]) => ['self-inspections', ...rest] as const,
  gallery: (...rest: unknown[]) => ['gallery', ...rest] as const,
  /** Round 3, batch B: the customer list (synced master data). */
  customers: (...rest: unknown[]) => ['customers', ...rest] as const,
  admin: (resource: string, ...rest: unknown[]) => ['admin', resource, ...rest] as const,
};

/** Query keys that are not tied to the signed-in user. */
const isSessionFree = (key: readonly unknown[]) => key[0] === qk.devConfig[0] || key[0] === qk.branding[0];

/**
 * Sign-in, user switch and sign-out, in one place. `signedIn(me)` drops every cached answer of
 * the previous user and sets `me`; `App` keys the shell on the user id so it is rebuilt.
 */
export function useSessionActions() {
  const client = useQueryClient();
  return useMemo(
    () => ({
      signedIn(me: Me): void {
        client.removeQueries({ predicate: (q) => !isSessionFree(q.queryKey) && q.queryKey[0] !== qk.me[0] });
        client.setQueryData(qk.me, me);
      },
      async signedOut(): Promise<void> {
        client.removeQueries({ predicate: (q) => !isSessionFree(q.queryKey) && q.queryKey[0] !== qk.me[0] });
        await client.resetQueries({ queryKey: qk.me });
      },
    }),
    [client],
  );
}

// ----- Session -----
interface Session {
  me: Me;
  lookups: Lookups;
}
const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ me, lookups, children }: Session & { children: ReactNode }) {
  const value = useMemo(() => ({ me, lookups }), [me, lookups]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('Session is not loaded');
  return s;
}

export const useMe = (): Me => useSession().me;
/** Sites the signed-in user can see. */
export const useSites = (): Site[] => useSession().lookups.sites;
/** Reference data (inspection types, product types, suppliers, defect catalogue, users). */
export const useLookups = (): Lookups => useSession().lookups;

export function useMeQuery() {
  const api = useApi();
  return useQuery({ queryKey: qk.me, queryFn: () => api.getMe(), retry: false, staleTime: Infinity, networkMode: 'always' });
}

export function useLookupsQuery(enabled: boolean) {
  const api = useApi();
  return useQuery({ queryKey: qk.lookups, queryFn: () => api.getLookups(), enabled, staleTime: 5 * 60_000 });
}

/** What the signed-in user may do, derived from `me`. The API enforces the same rules. */
export function permissions(me: Me) {
  const has = (role: Role) => !me.isExternal && me.roles.includes(role);
  const isAdmin = has('Admin');
  return {
    isAdmin,
    canInspect: has('Inspector') || has('ProductionUser') || has('QcManager'),
    canApprove: has('QcManager') || isAdmin,
    canSeeDashboards: has('QcManager') || has('Management') || isAdmin,
    canManageTemplates: isAdmin,
    /** Every internal user reads the CAPAs of their sites; suppliers get no access (R3). */
    canSeeCapa: !me.isExternal && !has('Supplier'),
    /** Raise CAPAs, change owner and due date, verify (QC managers of the site and admins; the API checks the site). */
    canRaiseCapa: !me.isExternal && (has('QcManager') || isAdmin),
    canSeeSettings: isAdmin,
    /** Release 4 (D1): Settings › Documents for QC managers, management and admins (the API checks the site). */
    canSeeDocuments: has('QcManager') || has('Management') || isAdmin,
    canManageDocuments: has('QcManager') || isAdmin,
    /** Release 4: NCRs and concessions are read by every internal user of the site; inspectors and production raise them. */
    canSeeNcr: !me.isExternal && !has('Supplier'),
    canRaiseNcr: has('Inspector') || has('ProductionUser') || has('QcManager') || isAdmin,
    /** Release 4 (P18): every internal user reads the complaints of their sites; those who inspect log them. */
    canSeeComplaints: !me.isExternal,
    canLogComplaint: has('Inspector') || has('ProductionUser') || has('QcManager') || isAdmin,
    /** Release 4 (P15): everyone internal reads self-inspections of their sites; QC managers and admins assign and review. */
    canSeeSelfInspections: !me.isExternal,
    canAssignSelfInspection: has('QcManager') || isAdmin,
    /** Release 4 (P12): the defect photo gallery (internal users by site, supplier users their own lots). */
    canSeeGallery: true,
    /** Supplier users (R3): the supplier portal only. */
    isSupplier: me.isExternal && me.roles.includes('Supplier'),
  };
}

/** Short label of the user's main role, for the sidebar user card. */
export function primaryRole(me: Me): Role | null {
  const order: Role[] = ['Admin', 'Management', 'QcManager', 'Inspector', 'ProductionUser', 'Supplier'];
  return order.find((r) => me.roles.includes(r)) ?? null;
}
