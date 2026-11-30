// In-browser mock database. Plain arrays, mutated by mockApi; seeded by seed.ts.
import type { MockInspection } from './inspections';
import type { MockCapa } from './capas';
import type { AppNotification, AuditEvent, DefectCategory, FxRate, Id, InspectionType, LanguageCode, Order, OutboxMessage, Template, ProductType, Role, Site, Supplier, Text } from '../types';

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
}

export interface MockDb {
  users: MockUser[];
  sites: Site[];
  notifications: MockNotification[];
  audit: AuditEvent[];
  outbox: OutboxMessage[];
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

export function seesAllSites(user: MockUser): boolean {
  return !user.isExternal && (user.roles.includes('Admin') || user.roles.includes('Management'));
}

export function canSeeSite(user: MockUser, siteId: Id): boolean {
  return seesAllSites(user) || user.siteIds.includes(siteId);
}
