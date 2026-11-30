// User administration and supplier invitations in the mock, with the rules of UserAdminService.cs
// and SupplierAccountService.cs.
import type { Api } from '../api';
import type { AdminUser, Id, InvitationInfo, InvitationState, LanguageCode, Role } from '../types';
import { initials, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { invitationEmail } from './supplierNotify';

const INTERNAL_ROLES: Role[] = ['Inspector', 'ProductionUser', 'QcManager', 'Admin', 'Management'];
const LANGS: LanguageCode[] = ['en', 'da', 'pl', 'it'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const INVITATION_DAYS = 7;

/** 32 random bytes as base64url (43 characters), like InvitationTokens.NewToken. */
export function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

const looksValid = (token: string | null | undefined): token is string => !!token && /^[A-Za-z0-9_-]{43}$/.test(token);

/** The open invitation and its user for a token, or null (unknown, used, revoked, expired, inactive). */
export function findValidInvitation(db: MockDb, token: string | null | undefined) {
  if (!looksValid(token)) return null;
  const invitation = db.invitations.find((x) => x.token === token);
  if (!invitation || invitation.usedAt || invitation.revokedAt || invitation.expiresAt <= nowIso()) return null;
  const user = db.users.find((u) => u.id === invitation.userId);
  if (!user || !user.active || !user.isExternal || !user.supplierId) return null;
  return { invitation, user };
}

export function invitationInfo(db: MockDb, token: string): InvitationInfo {
  const found = findValidInvitation(db, token);
  if (!found) return { valid: false, name: null, email: null, supplierName: null, language: null };
  const { user } = found;
  return { valid: true, name: user.name, email: user.email, supplierName: db.suppliers.find((s) => s.id === user.supplierId)?.name ?? '', language: user.language };
}

function revokeOpen(db: MockDb, userId: Id): void {
  for (const x of db.invitations) if (x.userId === userId && !x.usedAt && !x.revokedAt) x.revokedAt = nowIso();
}

/** Revokes open invitations, makes a new one and queues the e-mail. Returns the token. */
export function invite(db: MockDb, user: MockUser, inviter: MockUser): string {
  revokeOpen(db, user.id);
  const token = newToken();
  const expiresAt = new Date(Date.now() + INVITATION_DAYS * 86_400_000).toISOString();
  db.invitations.push({ id: newId(), userId: user.id, token, createdAt: nowIso(), expiresAt, usedAt: null, revokedAt: null });
  user.invitedAt = nowIso();
  invitationEmail(db, user, inviter, token, expiresAt);
  return token;
}

function invitationState(db: MockDb, u: MockUser): { state: InvitationState; expiresAt: string | null } {
  if (!u.isExternal) return { state: 'None', expiresAt: null };
  if (u.invitationAcceptedAt) return { state: 'Accepted', expiresAt: null };
  const latest = db.invitations.filter((x) => x.userId === u.id && !x.revokedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!latest) return { state: 'None', expiresAt: null };
  if (latest.usedAt) return { state: 'Accepted', expiresAt: null };
  return { state: latest.expiresAt > nowIso() ? 'Pending' : 'Expired', expiresAt: latest.expiresAt };
}

/**
 * Replaces the user's name and e-mail by "Former user N" in the user, the audit log, the
 * notifications and e-mails of others and the user's signatures, like UserAdminService.AnonymiseAsync.
 */
export function anonymise(db: MockDb, user: MockUser): void {
  db.formerUserSeq += 1;
  const pseudonym = `Former user ${db.formerUserSeq}`;
  const names = [user.name, ...db.audit.filter((a) => a.entityType === 'User' && a.entityId === user.id).flatMap((a) => a.changes.filter((c) => c.field === 'Name').flatMap((c) => [c.before ?? '', c.after ?? '']))]
    .map((n) => n.trim())
    .filter((n) => n.length >= 3);
  const needles = [...new Set([...names, ...(user.email ? [user.email] : [])])].sort((a, b) => b.length - a.length);
  const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const replace = (text: string) => needles.reduce((t, n) => t.replace(new RegExp(escape(n), 'gi'), pseudonym), text);
  const email = user.email.toLowerCase();
  for (const a of db.audit) {
    if (a.userId === user.id) a.userName = pseudonym;
    else a.userName = replace(a.userName);
    a.text = replace(a.text).slice(0, 1000);
    a.changes = a.changes.map((c) => ({ field: c.field, before: c.before === null ? null : replace(c.before), after: c.after === null ? null : replace(c.after) }));
  }
  db.notifications = db.notifications.filter((n) => n.userId !== user.id);
  for (const n of db.notifications) {
    n.title = replace(n.title);
    n.text = replace(n.text);
  }
  db.outbox = db.outbox.filter((m) => !email || m.to.toLowerCase() !== email);
  for (const m of db.outbox) {
    m.subject = replace(m.subject);
    m.body = replace(m.body);
    if (m.htmlBody) m.htmlBody = replace(m.htmlBody);
  }
  db.invitations = db.invitations.filter((x) => x.userId !== user.id);
  for (const i of db.inspections) for (const s of i.signatures) if (names.some((n) => n.toLowerCase() === s.name.trim().toLowerCase())) s.name = pseudonym;
  user.name = pseudonym;
  user.email = '';
  user.initials = 'FU';
  user.title = '';
  user.anonymisedAt = nowIso();
}

export function toAdminUser(db: MockDb, u: MockUser): AdminUser {
  const inv = invitationState(db, u);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    initials: u.initials,
    jobTitle: u.title || null,
    roles: [...u.roles],
    siteIds: [...u.siteIds],
    isActive: u.active,
    isExternal: u.isExternal,
    supplierId: u.supplierId,
    supplierName: db.suppliers.find((s) => s.id === u.supplierId)?.name ?? null,
    language: u.language,
    lastSignInAt: u.lastSignInAt ?? null,
    createdAt: u.createdAt ?? '2025-01-01T00:00:00Z',
    rolesFromDirectory: !!u.rolesFromDirectory,
    invitation: inv.state,
    invitedAt: u.invitedAt ?? null,
    invitationExpiresAt: inv.expiresAt,
    anonymised: !!u.anonymisedAt,
    anonymisedAt: u.anonymisedAt ?? null,
  };
}

type UsersApi = Pick<Api, 'getUsers' | 'createInternalUser' | 'inviteSupplierUser' | 'updateUser' | 'resendInvitation' | 'setUserActive' | 'anonymiseUser'>;

export function usersApi(ctx: MockContext): UsersApi {
  const { db } = ctx;
  const admin = () => {
    const u = ctx.user();
    if (u.isExternal || !u.roles.includes('Admin')) fail(403, 'Forbidden', 'Only administrators can manage users.');
    return u;
  };
  const find = (id: Id) => db.users.find((u) => u.id === id) ?? fail(404, 'Not found', 'The user was not found.');
  const conflict = (detail: string): never => fail(409, 'Conflict', detail);
  const email = (value: string | null | undefined) => {
    const e = (value ?? '').trim().toLowerCase();
    if (!EMAIL.test(e) || e.length > 320) invalid('email', 'Enter a valid e-mail address.');
    return e;
  };
  const name = (value: string | null | undefined) => {
    const n = (value ?? '').trim();
    if (!n) invalid('name', 'Name is required.');
    if (n.length > 200) invalid('name', 'Name can be at most 200 characters.');
    return n;
  };
  const language = (value: LanguageCode | null | undefined): LanguageCode => {
    if (!value) return 'en';
    if (!LANGS.includes(value)) invalid('language', 'Language must be one of en, da, pl, it.');
    return value;
  };
  const roles = (value: Role[] | null | undefined): Role[] => {
    const list = [...new Set(value ?? [])];
    if (list.some((r) => !INTERNAL_ROLES.includes(r))) invalid('roles', 'Internal users cannot have the Supplier role.');
    return INTERNAL_ROLES.filter((r) => list.includes(r));
  };
  const sites = (value: Id[] | null | undefined): Id[] => {
    const list = [...new Set(value ?? [])];
    if (list.some((id) => !db.sites.some((s) => s.id === id))) invalid('siteIds', 'Unknown site.');
    return list;
  };
  const unused = (e: string, exceptId: Id | null) => {
    if (db.users.some((u) => u.email.toLowerCase() === e && u.id !== exceptId)) conflict('A user with this e-mail address already exists.');
  };
  const anotherAdmin = (exceptId: Id) => {
    if (!db.users.some((u) => u.active && !u.isExternal && u.id !== exceptId && u.roles.includes('Admin'))) conflict('This is the last active administrator. Make someone else an administrator first.');
  };
  const siteText = (ids: Id[]) => db.sites.filter((s) => ids.includes(s.id)).map((s) => s.code).join(', ') || 'none';
  const roleText = (list: Role[]) => list.join(', ') || 'none';
  const notAnonymised = (user: MockUser) => {
    if (user.anonymisedAt) conflict('This user was anonymised and can no longer be changed or reactivated.');
  };
  const sorted = () =>
    [...db.users].sort((a, b) => Number(a.isExternal) - Number(b.isExternal) || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));

  return {
    getUsers: async () => {
      admin();
      return sorted().map((u) => toAdminUser(db, u));
    },
    createInternalUser: async (input) => {
      admin();
      const n = name(input.name);
      const e = email(input.email);
      const r = roles(input.roles);
      const s = sites(input.siteIds);
      const lang = language(input.language);
      if ((input.jobTitle ?? '').length > 200) invalid('jobTitle', 'Job title can be at most 200 characters.');
      unused(e, null);
      const user: MockUser = { id: newId(), name: n, email: e, initials: initials(n), title: input.jobTitle?.trim() ?? '', roles: r, siteIds: s, language: lang, isExternal: false, supplierId: null, active: true, createdAt: nowIso() };
      db.users.push(user);
      ctx.audit('User', user.id, 'Created', `Internal user ${n} (${e}) created with roles ${roleText(r)} and sites ${siteText(s)}.`);
      return toAdminUser(db, user);
    },
    inviteSupplierUser: async (input) => {
      const me = admin();
      const n = name(input.name);
      const e = email(input.email);
      const lang = language(input.language);
      const supplier = db.suppliers.find((s) => s.id === input.supplierId);
      if (!supplier) invalid('supplierId', 'Choose the supplier.');
      if (!supplier.isActive) invalid('supplierId', 'The supplier is not active.');
      unused(e, null);
      const user: MockUser = { id: newId(), name: n, email: e, initials: initials(n), title: '', roles: ['Supplier'], siteIds: [], language: lang, isExternal: true, supplierId: supplier.id, active: true, createdAt: nowIso() };
      db.users.push(user);
      invite(db, user, me);
      ctx.audit('User', user.id, 'Invited', `Supplier user ${n} (${e}) of ${supplier.name} invited; the invitation expires in ${INVITATION_DAYS} days.`);
      return toAdminUser(db, user);
    },
    updateUser: async (id, input) => {
      const me = admin();
      const user = find(id);
      notAnonymised(user);
      const changes: string[] = [];
      if (input.name !== undefined && input.name !== null) {
        const n = name(input.name);
        if (n !== user.name) {
          changes.push(`name ${user.name} → ${n}`);
          user.name = n;
          user.initials = initials(n);
        }
      }
      if (input.jobTitle !== undefined && input.jobTitle !== null) {
        if (input.jobTitle.length > 200) invalid('jobTitle', 'Job title can be at most 200 characters.');
        const t = input.jobTitle.trim();
        if (t !== user.title) {
          changes.push('job title');
          user.title = t;
        }
      }
      if (input.language) {
        const lang = language(input.language);
        if (lang !== user.language) {
          changes.push(`language ${user.language} → ${lang}`);
          user.language = lang;
        }
      }
      if (user.isExternal) {
        if (input.roles && input.roles.some((r) => r !== 'Supplier')) invalid('roles', 'Supplier users have the Supplier role only.');
        if (input.siteIds && input.siteIds.length > 0) invalid('siteIds', 'Supplier users do not work at a site.');
        if (input.supplierId && input.supplierId !== user.supplierId) {
          const supplier = db.suppliers.find((s) => s.id === input.supplierId) ?? invalid('supplierId', 'The supplier was not found.');
          changes.push(`supplier → ${supplier.name}`);
          user.supplierId = supplier.id;
        }
      } else {
        if (input.supplierId) invalid('supplierId', 'Internal users do not belong to a supplier.');
        const r = input.roles ? roles(input.roles) : null;
        const s = input.siteIds ? sites(input.siteIds) : null;
        const rolesChange = !!r && (r.length !== user.roles.length || r.some((x) => !user.roles.includes(x)));
        const sitesChange = !!s && (s.length !== user.siteIds.length || s.some((x) => !user.siteIds.includes(x)));
        if ((rolesChange || sitesChange) && user.rolesFromDirectory) conflict('The roles and sites of this user come from their Entra groups. Change the group membership in Entra; it applies at the next sign-in.');
        if (rolesChange && r) {
          const losesAdmin = user.roles.includes('Admin') && !r.includes('Admin');
          if (losesAdmin && user.id === me.id) conflict('You cannot remove your own administrator role. Ask another administrator.');
          if (losesAdmin && user.active) anotherAdmin(user.id);
          changes.push(`roles ${roleText(user.roles)} → ${roleText(r)}`);
          user.roles = r;
        }
        if (sitesChange && s) {
          changes.push(`sites ${siteText(user.siteIds)} → ${siteText(s)}`);
          user.siteIds = s;
        }
      }
      if (changes.length) ctx.audit('User', user.id, 'Changed', `User ${user.name}: ${changes.join(', ')}.`);
      return toAdminUser(db, user);
    },
    resendInvitation: async (id) => {
      const me = admin();
      const user = find(id);
      if (!user.isExternal) conflict('Internal users sign in with their DAFA account and get no invitation.');
      if (!user.active) conflict('Reactivate the user before sending a new invitation.');
      invite(db, user, me);
      ctx.audit('User', user.id, 'Invited', `New invitation sent to ${user.name} (${user.email}); earlier links no longer work.`);
      return toAdminUser(db, user);
    },
    setUserActive: async (id, active) => {
      const me = admin();
      const user = find(id);
      if (user.active === active) return toAdminUser(db, user);
      notAnonymised(user);
      if (!active) {
        if (user.id === me.id) conflict('You cannot deactivate yourself. Ask another administrator.');
        if (!user.isExternal && user.roles.includes('Admin')) anotherAdmin(user.id);
        revokeOpen(db, user.id);
      }
      user.active = active;
      ctx.audit('User', user.id, active ? 'Reactivated' : 'Deactivated', active ? `User ${user.name} (${user.email}) reactivated.` : `User ${user.name} (${user.email}) deactivated; they can no longer sign in.`);
      return toAdminUser(db, user);
    },
    anonymiseUser: async (id) => {
      const me = admin();
      const user = find(id);
      if (user.anonymisedAt) return toAdminUser(db, user);
      if (user.id === me.id) conflict('You cannot anonymise yourself.');
      if (user.active) conflict('Deactivate the user before you anonymise them.');
      anonymise(db, user);
      ctx.audit('User', user.id, 'Anonymised', `${user.name}: name, e-mail and job title removed at an administrator's request. Their inspections, defects, CAPAs and the audit trail are kept under this name.`);
      return toAdminUser(db, user);
    },
  };
}
