// In-browser implementation of the API, with the same rules as the .NET API where the UI depends
// on them (access by site, admin-only pages, validation messages).
import { ApiError, type Api } from '../api';
import type { AuditChange, Id, Me, ProblemDetails } from '../types';
import { addAudit, canSeeSite, seesAllSites, type MockDb, type MockUser } from './db';
import { seedDb } from './seed';
import { referenceApi } from './reference';
import { specificationsApi } from './specifications';
import { orderHistoryApi, ordersApi } from './orders';
import { templatesApi } from './templates';
import { inspectionsApi } from './inspections';
import { mediaApi } from './media';
import { defectsApi } from './defects';
import { dashboardsApi } from './dashboards';
import { capasApi, linkDemoCapa, runCapaReminders } from './capas';
import { seedHistory } from './seedHistory';
import { seedSupplierDemo, sharedInspections, supplierApi, visiblePhotos } from './supplierPortal';
import { findValidInvitation, invitationInfo, usersApi } from './users';
import { auditApi } from './auditLog';
import { RETENTION_JOB, retentionApi, runRetention } from './retention';
import { searchApi } from './search';
import { mockLogoUrl, settingsApi } from './settings';
import { flowApi, seedFlowDemo } from './flow';
import { eightDApi } from './eightD';
import { complaintAttachmentUrl, complaintsApi } from './complaints';
import { customersApi } from './customers';
import { selfInspectionPhotoUrl, selfInspectionsApi } from './selfInspections';
import { seedRecordsDemo } from './seedRecords';
import { aiApi, emailApi, outboxDto, reportingApi, seedIntegrationDemo } from './integrations';
import { documentFileUrl, documentsApi, runDocumentReviews, seedDocumentsDemo, supplierDocumentUrl } from './documents';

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
  /** Records an audit event of the signed-in user (or "System"); the site comes from the entity when not given. */
  audit(entityType: string, entityId: Id | null, action: string, text: string, extra?: { siteId?: Id | null; changes?: AuditChange[] }): void;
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
    theme: user.theme ?? 'system',
    authMode: 'Dev',
  };
}

export function createMockApi(options: MockOptions = {}): Api & { ctx: MockContext } {
  const db = options.db ?? seedDb();
  if (!options.db && options.demoHistory) {
    seedHistory(db);
    linkDemoCapa(db);
    seedSupplierDemo(db);
    seedFlowDemo(db);
    seedDocumentsDemo(db);
    seedRecordsDemo(db);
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
    audit(entityType, entityId, action, text, extra) {
      const u = db.users.find((x) => x.id === currentId);
      addAudit(db, { userId: u?.id ?? null, userName: u?.name ?? 'System', entityType, entityId, action, text, siteId: extra?.siteId, changes: extra?.changes });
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

  const orders = ordersApi(ctx);
  const templates = templatesApi(ctx);
  const inspections = inspectionsApi(ctx);
  const defects = defectsApi(ctx);
  const capas = capasApi(ctx);
  const supplier = supplierApi(ctx);
  const complaints = complaintsApi(ctx);
  const selfInspections = selfInspectionsApi(ctx);
  const flow = flowApi(ctx);
  if (!options.db && options.demoHistory) seedIntegrationDemo(db);
  return {
    ctx,
    ...wrap(referenceApi(ctx), { allow: ['getLookups'] }),
    ...wrap(specificationsApi(ctx), {}),
    ...wrap(orders, {}),
    ...wrap(orderHistoryApi(ctx, { ...orders, ...inspections, ...flow, ...complaints }), {}),
    ...wrap(templates, {}),
    ...wrap(inspections, {}),
    ...wrap(mediaApi(ctx), {}),
    ...wrap(defects, {}),
    ...wrap(dashboardsApi(ctx), {}),
    ...wrap(capas, {}),
    ...wrap(eightDApi(ctx), {}),
    ...wrap(complaints, {}),
    // The data URL is the address; the browser shows or downloads it by its type.
    complaintAttachmentUrl: (id, attachmentId) => complaintAttachmentUrl(db, db.users.find((x) => x.id === currentId && x.active), id, attachmentId),
    ...wrap(customersApi(ctx), {}),
    ...wrap(selfInspections, { allow: ['getSupplierSelfInspections', 'getSupplierSelfInspection', 'answerSelfInspection', 'addSelfInspectionPhoto', 'deleteSelfInspectionPhoto', 'submitSelfInspection'] }),
    selfInspectionPhotoUrl: (id, photoId) => {
      const u = db.users.find((x) => x.id === currentId && x.active);
      return u?.isExternal ? '' : selfInspectionPhotoUrl(db, u, id, photoId);
    },
    supplierSelfInspectionPhotoUrl: (id, photoId) => {
      const u = db.users.find((x) => x.id === currentId && x.active);
      return u?.isExternal ? selfInspectionPhotoUrl(db, u, id, photoId) : '';
    },
    ...wrap(flow, { allow: ['getSupplierNcrs', 'getSupplierNcr'] }),
    ...wrap(documentsApi(ctx), { allow: ['getSupplierDocuments'] }),
    documentFileUrl: (id, revisionId, language) => documentFileUrl(db, db.users.find((x) => x.id === currentId && x.active), id, revisionId, language),
    supplierDocumentUrl: (id, language) => supplierDocumentUrl(db, db.users.find((x) => x.id === currentId && x.active), id, language),
    ...wrap(usersApi(ctx), {}),
    ...wrap(auditApi(ctx), {}),
    ...wrap(retentionApi(ctx), {}),
    // Branding is anonymous; every user chooses their own notifications (supplier users too).
    ...wrap(settingsApi(ctx), { allow: ['getBranding', 'getNotificationPreferences', 'saveNotificationPreferences'] }),
    logoUrl: (theme) => mockLogoUrl(ctx, theme),
    // Supplier users search too: the search itself picks the supplier portal's queries for them.
    ...wrap(searchApi(ctx, { ...orders, ...templates, ...inspections, ...defects, ...capas, ...supplier, ...complaints, ...selfInspections, ...flow })),
    // Release 4, batch I: e-mail, reporting API and AI assistance (admin screens; AI suggestions for DAFA users).
    ...wrap(emailApi(ctx), {}),
    ...wrap(reportingApi(ctx), {}),
    ...wrap(aiApi(ctx), {}),
    ...wrap(supplier, { allow: ['getSupplierSummary', 'getSupplierInspections', 'getSupplierInspection', 'getSupplierDefects', 'getSupplierCapas', 'getSupplierCapa', 'respondSupplierCapa', 'addSupplierCapaAction', 'updateSupplierCapaAction', 'completeSupplierCapaAction', 'deleteSupplierCapaAction'] }),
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
        addAudit(db, { at: u.lastSignInAt, userId: u.id, userName: u.name, entityType: 'User', entityId: u.id, action: 'Signed in', text: `${u.name} signed in (demo user picker).` });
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
        addAudit(db, { at, userId: user.id, userName: user.name, entityType: 'User', entityId: user.id, action: 'Invitation accepted', text: `${user.name} accepted the invitation.` });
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
    setTheme: (theme) =>
      delay(() => {
        if (!['light', 'dark', 'system'].includes(theme)) invalid('theme', 'Theme must be one of light, dark, system.');
        ctx.user().theme = theme;
      }),

    getSites: () =>
      delay(() => {
        const u = ctx.user();
        return db.sites.filter((s) => canSeeSite(u, s.id));
      }),

    getNotifications: () =>
      delay(() => {
        const u = ctx.user();
        const mine = db.notifications.filter((n) => n.userId === u.id && !n.hidden).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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

    getOutbox: () =>
      delay(() => {
        ctx.requireRole('Admin');
        return db.outbox.map(outboxDto);
      }),
    runJobs: () =>
      delay(() => {
        ctx.requireRole('Admin');
        const u = ctx.user();
        const synced = (['Items', 'ProductTypes', 'Suppliers', 'Customers'] as const).filter((e) => db.masterData.sources[e] !== 'None');
        const results = [
          { name: 'Send e-mails', result: 'Test mode: e-mails stay in the outbox.' },
          { name: 'Sync master data', result: synced.length === 0 ? 'No sync source is chosen.' : 'The demo has no ERP or Power BI to reach.' },
          { name: 'CAPA reminders', result: runCapaReminders(db) },
          { name: 'Document reviews', result: runDocumentReviews(db) },
          { name: RETENTION_JOB, result: runRetention(db, { id: u.id, name: u.name }).message },
        ];
        ctx.audit('System', null, 'Jobs run', `Background jobs run by hand: ${results.map((r) => `${r.name}: ${r.result}`).join(' ')}`);
        return results;
      }),
  };
}
