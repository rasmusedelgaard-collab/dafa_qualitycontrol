// In-browser implementation of the API, with the same rules as the .NET API where the UI depends
// on them (access by site, admin-only pages, validation messages).
import { ApiError, type Api } from '../api';
import type { Id, Me, Paged, ProblemDetails } from '../types';
import { canSeeSite, seesAllSites, type MockDb, type MockUser } from './db';
import { seedDb } from './seed';
import { referenceApi } from './reference';
import { ordersApi } from './orders';
import { templatesApi } from './templates';
import { inspectionsApi } from './inspections';
import { mediaApi } from './media';
import { defectsApi } from './defects';
import { dashboardsApi } from './dashboards';
import { capasApi, linkDemoCapa, runCapaReminders } from './capas';
import { seedHistory } from './seedHistory';
import { seedSupplierDemo, sharedInspections, supplierApi, visiblePhotos } from './supplierPortal';
import { findValidInvitation, invitationInfo, usersApi } from './users';

export interface MockOptions {
  latencyMs?: number;
  /** Keep the signed-in demo user in sessionStorage across reloads. */
  rememberUser?: boolean;
  accessCode?: string;
  db?: MockDb;
  /** Add six months of finished demo inspections (demo build; tests start without inspections). */
  demoHistory?: boolean;
}

const USER_KEY = 'dafa.quality.mock.user';

export function fail(status: number, title: string, detail?: string, errors?: Record<string, string[]>): never {
  const problem: ProblemDetails = { status, title, detail, errors };
  throw new ApiError(problem);
}

export function invalid(field: string, message: string): never {
  return fail(400, 'Validation failed', 'Some fields are missing or invalid.', { [field]: [message] });
}

export interface MockContext {
  db: MockDb;
  /** The signed-in user, or a 401. */
  user(): MockUser;
  /** A 403 unless the user has one of the roles. */
  requireRole(...roles: MockUser['roles']): MockUser;
  audit(entityType: string, entityId: Id | null, action: string, text: string): void;
}

let supplierNameOf: (user: MockUser) => string | null = () => null;

function toMe(user: MockUser): Me {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    initials: user.initials,
    roles: [...user.roles],
    siteIds: [...user.siteIds],
    seesAllSites: seesAllSites(user),
    isExternal: user.isExternal,
    supplierId: user.isExternal ? user.supplierId : null,
    supplierName: supplierNameOf(user),
    language: user.language,
    authMode: 'Dev',
  };
}

function page<T>(items: T[], pageNo = 1, pageSize = 50): Paged<T> {
  const p = Math.max(1, pageNo);
  const size = Math.min(200, Math.max(1, pageSize));
  return { items: items.slice((p - 1) * size, p * size), total: items.length, page: p, pageSize: size };
}

export function createMockApi(options: MockOptions = {}): Api & { ctx: MockContext } {
  const db = options.db ?? seedDb();
  if (!options.db && options.demoHistory) {
    seedHistory(db);
    linkDemoCapa(db);
    seedSupplierDemo(db);
  }
  supplierNameOf = (user) => (user.isExternal ? (db.suppliers.find((s) => s.id === user.supplierId)?.name ?? null) : null);
  const latency = options.latencyMs ?? 0;
  let currentId: Id | null = null;
  if (options.rememberUser) {
    try {
      currentId = sessionStorage.getItem(USER_KEY);
    } catch {
      currentId = null;
    }
  }

  const setUser = (id: Id | null) => {
    currentId = id;
    if (!options.rememberUser) return;
    try {
      if (id) sessionStorage.setItem(USER_KEY, id);
      else sessionStorage.removeItem(USER_KEY);
    } catch {
      /* storage refused: keep it in memory */
    }
  };

  const ctx: MockContext = {
    db,
    user() {
      const u = db.users.find((x) => x.id === currentId && x.active);
      if (!u) return fail(401, 'Unauthorized', 'Sign in to continue.');
      return u;
    },
    requireRole(...roles) {
      const u = ctx.user();
      if (!roles.some((r) => u.roles.includes(r))) fail(403, 'Forbidden', 'You do not have access to this.');
      return u;
    },
    audit(entityType, entityId, action, text) {
      const u = db.users.find((x) => x.id === currentId);
      db.audit.unshift({ at: new Date().toISOString(), userName: u?.name ?? 'System', entityType, entityId, action, text });
    },
  };

  const delay = <T>(fn: () => T | Promise<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      const run = () => {
        Promise.resolve()
          .then(fn)
          // Deep copy so the UI can never mutate the mock's state by accident (Blobs and downloads pass through).
          .then((value) => resolve(value === undefined || value instanceof Blob || (value as { blob?: unknown }).blob instanceof Blob ? value : (JSON.parse(JSON.stringify(value)) as T)), reject);
      };
      if (latency > 0) setTimeout(run, latency);
      else queueMicrotask(run);
    });

  /**
   * Feature modules return plain (async) functions; each call gets the latency and the copy.
   * `internal` is the supplier boundary (SupplierBoundaryMiddleware): a supplier user gets 403
   * from every internal endpoint except the ones listed in `allow`.
   */
  function wrap<T extends object>(feature: T, internal?: { allow?: string[] }): T {
    const out = {} as Record<string, unknown>;
    for (const [key, fn] of Object.entries(feature)) {
      out[key] = (...args: unknown[]) =>
        delay(() => {
          if (internal && !internal.allow?.includes(key) && db.users.find((x) => x.id === currentId)?.isExternal) {
            fail(403, 'Forbidden', 'This part of DAFA Quality is for DAFA users only.');
          }
          return (fn as (...a: unknown[]) => unknown)(...args);
        });
    }
    return out as T;
  }

  const checkCode = (code?: string) => {
    if (options.accessCode && code !== options.accessCode && !db.users.some((u) => u.id === currentId)) {
      fail(401, 'Access code required', 'The access code is missing or wrong.');
    }
  };

  return {
    ctx,
    ...wrap(referenceApi(ctx), { allow: ['getLookups'] }),
    ...wrap(ordersApi(ctx), {}),
    ...wrap(templatesApi(ctx), {}),
    ...wrap(inspectionsApi(ctx), {}),
    ...wrap(mediaApi(ctx), {}),
    ...wrap(defectsApi(ctx), {}),
    ...wrap(dashboardsApi(ctx), {}),
    ...wrap(capasApi(ctx), {}),
    ...wrap(usersApi(ctx), {}),
    ...wrap(supplierApi(ctx), { allow: ['getSupplierSummary', 'getSupplierInspections', 'getSupplierInspection', 'getSupplierDefects', 'getSupplierCapas', 'getSupplierCapa', 'respondSupplierCapa', 'addSupplierCapaAction', 'updateSupplierCapaAction', 'completeSupplierCapaAction', 'deleteSupplierCapaAction'] }),
    // Synchronous: the data URL itself is the address (empty when the photo is unknown or hidden).
    photoUrl: (id, photoId, annotated) => {
      if (db.users.find((x) => x.id === currentId)?.isExternal) return '';
      const i = db.inspections.find((x) => x.id === id);
      const p = i?.photos.find((x) => x.id === photoId);
      return (annotated && p?.annotatedDataUrl) || p?.dataUrl || '';
    },
    supplierPhotoUrl: (id, photoId, annotated) => {
      const u = db.users.find((x) => x.id === currentId && x.active);
      if (!u?.isExternal || !u.supplierId) return '';
      const i = sharedInspections(db, u.supplierId).find((x) => x.id === id);
      const p = i ? visiblePhotos(i, u.supplierId).find((x) => x.id === photoId) : undefined;
      return (annotated && p?.annotatedDataUrl) || p?.dataUrl || '';
    },
    signatureUrl: (id, signatureId) => db.inspections.find((x) => x.id === id)?.signatures.find((x) => x.id === signatureId)?.dataUrl ?? '',
    getDevConfig: () => delay(() => ({ authMode: 'Dev' as const, accessCodeRequired: !!options.accessCode, httpsRequired: false })),
    getDevUsers: (accessCode) =>
      delay(() => {
        checkCode(accessCode);
        return db.users
          .filter((u) => u.active)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            initials: u.initials,
            title: u.title,
            roles: [...u.roles],
            access: u.isExternal
              ? (db.suppliers.find((s) => s.id === u.supplierId)?.name ?? 'No supplier')
              : seesAllSites(u)
                ? 'All sites'
                : db.sites.filter((s) => u.siteIds.includes(s.id)).map((s) => s.code).join(', ') || 'No site',
          }));
      }),
    devLogin: (userId, accessCode) =>
      delay(() => {
        checkCode(accessCode);
        const u = db.users.find((x) => x.id === userId && x.active);
        if (!u) return fail(404, 'Not found', 'Unknown user.');
        setUser(u.id);
        u.lastSignInAt = new Date().toISOString();
        db.audit.unshift({ at: u.lastSignInAt, userName: u.name, entityType: 'User', entityId: u.id, action: 'Signed in', text: `${u.name} signed in (demo user picker).` });
        return toMe(u);
      }),
    checkInvitation: (token) => delay(() => invitationInfo(db, token)),
    acceptInvitation: (token, accessCode) =>
      delay(() => {
        checkCode(accessCode);
        const found = findValidInvitation(db, token);
        if (!found) return fail(400, 'Invitation not valid', 'This invitation link cannot be used any more. Ask your contact at DAFA for a new invitation.');
        const { invitation, user } = found;
        const at = new Date().toISOString();
        invitation.usedAt = at;
        user.invitationAcceptedAt = at;
        user.lastSignInAt = at;
        db.audit.unshift({ at, userName: user.name, entityType: 'User', entityId: user.id, action: 'Invitation accepted', text: `${user.name} accepted the invitation.` });
        setUser(user.id);
        return toMe(user);
      }),
    logout: () =>
      delay(() => {
        setUser(null);
      }),
    getMe: () => delay(() => toMe(ctx.user())),
    setLanguage: (language) =>
      delay(() => {
        if (!['en', 'da', 'pl', 'it'].includes(language)) invalid('language', 'Language must be one of en, da, pl, it.');
        ctx.user().language = language;
      }),

    getSites: () =>
      delay(() => {
        const u = ctx.user();
        return db.sites.filter((s) => canSeeSite(u, s.id));
      }),

    getNotifications: () =>
      delay(() => {
        const u = ctx.user();
        const mine = db.notifications.filter((n) => n.userId === u.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          unread: mine.filter((n) => !n.read).length,
          items: mine.slice(0, 50).map((n) => ({ id: n.id, createdAt: n.createdAt, kind: n.kind, title: n.title, text: n.text, link: n.link, read: n.read })),
        };
      }),
    markNotificationRead: (id) =>
      delay(() => {
        const u = ctx.user();
        const n = db.notifications.find((x) => x.id === id && x.userId === u.id);
        if (n) n.read = true;
      }),
    markAllNotificationsRead: () =>
      delay(() => {
        const u = ctx.user();
        for (const n of db.notifications) if (n.userId === u.id) n.read = true;
      }),

    getAudit: (query) =>
      delay(() => {
        ctx.requireRole('Admin');
        const rows = db.audit.filter((a) => (!query?.entityType || a.entityType === query.entityType) && (!query?.entityId || a.entityId === query.entityId));
        return page(rows, query?.page, query?.pageSize);
      }),
    getOutbox: () =>
      delay(() => {
        ctx.requireRole('Admin');
        return db.outbox;
      }),
    runJobs: () =>
      delay(() => {
        ctx.requireRole('Admin');
        return [
          { name: 'Send e-mails', result: 'Test mode: e-mails stay in the outbox.' },
          { name: 'CAPA reminders', result: runCapaReminders(db) },
        ];
      }),
  };
}
