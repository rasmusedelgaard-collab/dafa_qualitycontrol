// In-browser mock database. Plain arrays, mutated by mockApi; seeded by seed.ts.
import type { MockInspection } from './inspections';
import type { MockSpec } from './specifications';
import type { MockCapa } from './capas';
import type { MockFlow } from './flow';
import type { MockDocs } from './documents';
import type { MockComplaint } from './complaints';
import type { MockSelfInspection } from './selfInspections';
import type { Customer, SelfInspectionSettings, AppNotification, AuditChange, Item, LogoInfo, MasterDataEntity, MasterDataStatus, NotificationAdminSettings, NotificationType, PowerBiSettingsInput, SyncSource, DefectCategory, FxRate, Id, InspectionType, LanguageCode, Order, OutboxMessage, RetentionAction, RetentionSettings, Template, ProductType, Role, Site, Supplier, Text, ThemePreference } from '../types';

export interface MockUser {
  id: Id;
  name: string;
  email: string;
  initials: string;
  title: string;
  roles: Role[];
  siteIds: Id[];
  language: LanguageCode;
  isExternal: boolean;
  supplierId: Id | null;
  active: boolean;
  createdAt?: string;
  lastSignInAt?: string | null;
  /** Roles and sites set from Entra groups (never in the mock's own users). */
  rolesFromDirectory?: boolean;
  invitedAt?: string | null;
  invitationAcceptedAt?: string | null;
  /** Set when an admin anonymised the user ("Former user N"). */
  anonymisedAt?: string | null;
  theme?: ThemePreference;
  /** My settings › Notifications: the user's choice per type (both channels when not chosen). */
  notificationPrefs?: Partial<Record<NotificationType, { inApp: boolean; email: boolean }>>;
}

/** An uploaded logo; the mock keeps the file as a data URL. */
export interface MockLogo extends LogoInfo {
  dataUrl: string;
}

/** Settings › Data sync and Power BI (the mock has no ERP or Power BI to reach). */
export interface MockMasterData {
  sources: Record<MasterDataEntity, SyncSource>;
  scheduleHours: number;
  powerBi: PowerBiSettingsInput;
  status: Partial<Record<MasterDataEntity, Omit<MasterDataStatus, 'entity' | 'source' | 'notConfigured' | 'nextRunAt'>>>;
}

/** An audit event as stored (labels, existence and site codes are worked out when it is read). */
export interface MockAuditEvent {
  id: Id;
  at: string;
  userId: Id | null;
  userName: string;
  entityType: string;
  entityId: Id | null;
  siteId: Id | null;
  action: string;
  text: string;
  changes: AuditChange[];
}

/** Supplier invitation. The mock keeps the token itself; the server stores only its SHA-256 hash. */
export interface MockInvitation {
  id: Id;
  userId: Id;
  token: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
}

export interface MockNotification extends AppNotification {
  userId: Id;
  /** Idempotency key (reminder jobs): one notification per key. */
  dedupKey?: string;
  /** Kept only for its dedup key (in-app switched off); never shown. */
  hidden?: boolean;
}

/** A reporting API key. Like the server, the mock keeps only the prefix and a hash of the secret. */
export interface MockReportingKey {
  id: Id;
  name: string;
  prefix: string;
  keyHash: string;
  siteIds: Id[];
  createdAt: string;
  createdById: Id;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

export interface MockIntegration {
  ai: { enabled: boolean; defectSuggestions: boolean; rootCauseSuggestions: boolean };
  reportingKeys: MockReportingKey[];
}

/** An outbox row as the mock stores it; attempts, next attempt and status are worked out when read. */
export type MockOutboxMessage = Omit<OutboxMessage, 'attempts' | 'nextAttemptAt' | 'status'> & { attempts?: number; nextAttemptAt?: string | null };

export interface MockDb {
  users: MockUser[];
  sites: Site[];
  notifications: MockNotification[];
  /** Newest first. */
  audit: MockAuditEvent[];
  outbox: MockOutboxMessage[];
  inspectionTypes: InspectionType[];
  productTypes: ProductType[];
  suppliers: Supplier[];
  /** Categories with their defect types nested. */
  defectCategories: DefectCategory[];
  fxRates: FxRate[];
  orders: Order[];
  templates: Template[];
  inspections: MockInspection[];
  capas: MockCapa[];
  invitations: MockInvitation[];
  /** Admin-maintained supplier escalation text; null uses the built-in one. */
  capaEscalationText: Text | null;
  /** Data retention settings and the rule per inspection type (T20). */
  retention: RetentionSettings;
  retentionTypes: Record<Id, { years: number | null; action: RetentionAction }>;
  retentionLastRun: { at: string; result: string } | null;
  /** Running number of "Former user N". */
  formerUserSeq: number;
  /** Release 4: item master, general settings, system notification recipients, master data sync. */
  items: Item[];
  general: { maxUploadMb: number; logo: MockLogo | null; darkLogo: MockLogo | null };
  notificationAdmin: NotificationAdminSettings;
  masterData: MockMasterData;
  /** Release 4 (P05): specifications by product type id. */
  specs: Record<Id, MockSpec>;
  /** Release 4, batch F: switching states, approval records, concessions, NCRs and their settings. */
  flow: MockFlow;
  /** Release 4, batch G (D1): instruction documents, revisions, files, links and read acknowledgements. */
  docs: MockDocs;
  /** Release 4, batch H: customer complaints (P18), supplier self-inspections and their relief rule (P15). */
  complaints: MockComplaint[];
  /** Round 3, batch B: the customer list of each site (read only). */
  customers: Customer[];
  selfInspections: MockSelfInspection[];
  selfSettings: SelfInspectionSettings;
  /** Release 4, batch I: AI assistance switches and the reporting API keys (P11, P24). */
  integration: MockIntegration;
}

export const DEFAULT_MAX_UPLOAD_MB = 15;
export const MAX_UPLOAD_CEILING_MB = 25;

export const NOTIFICATION_ADMIN_DEFAULTS: NotificationAdminSettings = {
  failedToSiteManagers: true,
  failedExtraUserIds: [],
  overdueToSiteManagers: true,
  overdueExtraUserIds: [],
};

export const RETENTION_DEFAULTS: RetentionSettings = {
  deletionEnabled: false,
  inspectionYears: 10,
  capaYears: 10,
  notificationMonths: 12,
  outboxDays: 90,
  invitationDays: 7,
  auditYears: 10,
  complaintYears: 10,
  selfInspectionYears: 10,
};

/**
 * A new audit event (newest first). The site comes from the entity (inspections, CAPAs, sites)
 * when not given, like AppDbContext.Audit.cs.
 */
export function addAudit(
  db: MockDb,
  row: { at?: string; userId: Id | null; userName: string; entityType: string; entityId: Id | null; action: string; text: string; siteId?: Id | null; changes?: AuditChange[] },
  where: 'newest' | 'oldest' = 'newest',
): MockAuditEvent {
  const siteId =
    row.siteId ??
    (row.entityId
      ? row.entityType === 'Inspection'
        ? (db.inspections.find((i) => i.id === row.entityId)?.siteId ?? null)
        : row.entityType === 'Capa'
          ? (db.capas.find((c) => c.id === row.entityId)?.siteId ?? null)
          : row.entityType === 'Site'
            ? row.entityId
            : row.entityType === 'Complaint'
              ? (db.complaints.find((c) => c.id === row.entityId)?.siteId ?? null)
              : row.entityType === 'SupplierInspection'
                ? (db.selfInspections.find((c) => c.id === row.entityId)?.siteId ?? null)
                : null
      : null);
  const event: MockAuditEvent = {
    id: newId(),
    at: row.at ?? nowIso(),
    userId: row.userId,
    userName: row.userName,
    entityType: row.entityType,
    entityId: row.entityId,
    siteId,
    action: row.action,
    text: row.text.slice(0, 1000),
    changes: row.changes ?? [],
  };
  if (where === 'newest') db.audit.unshift(event);
  else db.audit.push(event);
  return event;
}

let counter = 0;
/** Stable-looking ids (uuid shape) without crypto, so tests are deterministic. */
export function newId(): Id {
  counter += 1;
  const hex = counter.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${(parts[0] ?? '')[0] ?? ''}${(parts[parts.length - 1] ?? '')[0] ?? ''}`.toUpperCase();
}

/** Largest page of every list (Paging.MaxPageSize on the server). */
export const MAX_PAGE_SIZE = 500;

export function seesAllSites(user: MockUser): boolean {
  return !user.isExternal && (user.roles.includes('Admin') || user.roles.includes('Management'));
}

export function canSeeSite(user: MockUser, siteId: Id): boolean {
  return seesAllSites(user) || user.siteIds.includes(siteId);
}
