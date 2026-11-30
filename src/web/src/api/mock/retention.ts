// Data retention in the mock (Settings › Data retention), with the rules of RetentionService.cs:
// per inspection type, nothing removed while deletion is off, open records and inspections that a
// CAPA refers to are never removed, a stub per removed record and one summary event per run.
import type { Api } from '../api';
import type { Id, RetentionAction, RetentionCounts, RetentionInput, RetentionOverview, RetentionPreview, RetentionRun, RetentionSettings } from '../types';
import { RETENTION_ACTIONS } from '../types';
import { addAudit, nowIso, RETENTION_DEFAULTS, type MockDb } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import type { MockInspection } from './inspections';

export const RETENTION_JOB = 'Data retention';

const addYears = (iso: string, years: number) => {
  const d = new Date(iso);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString();
};
const addMonths = (iso: string, months: number) => {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
};
const addDaysIso = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();

function rule(db: MockDb, typeId: Id) {
  const r = db.retentionTypes[typeId];
  return { years: r?.years ?? null, action: r?.action ?? ('ReviewThenDelete' as RetentionAction) };
}

const completedAt = (i: MockInspection) => ((i.status === 'Approved' || i.status === 'Closed') && i.approvedAt ? i.approvedAt : null);

/** Approved or closed inspections past their period (types not kept), and how many a CAPA holds back. */
function dueInspections(db: MockDb, s: RetentionSettings, now: string) {
  const held = new Set(db.capas.map((c) => c.inspectionId).filter((x): x is Id => !!x));
  const due: { inspection: MockInspection; action: RetentionAction; years: number; completed: string }[] = [];
  let heldByCapa = 0;
  for (const i of db.inspections) {
    const completed = completedAt(i);
    if (!completed) continue;
    const r = rule(db, i.inspectionTypeId);
    if (r.action === 'Keep') continue;
    const years = r.years ?? s.inspectionYears;
    if (completed >= addYears(now, -years)) continue;
    if (held.has(i.id)) heldByCapa += 1;
    else due.push({ inspection: i, action: r.action, years, completed });
  }
  due.sort((a, b) => a.completed.localeCompare(b.completed));
  return { due, heldByCapa };
}

const emptyCounts = (): RetentionCounts => ({ inspections: 0, defects: 0, photos: 0, signatures: 0, files: 0, capas: 0, capaActions: 0, notifications: 0, outboxMessages: 0, invitations: 0, auditEvents: 0, documentRevisions: 0, complaints: 0, selfInspections: 0, total: 0 });

function total(c: RetentionCounts): RetentionCounts {
  c.total = c.inspections + c.defects + c.photos + c.signatures + c.capas + c.capaActions + c.notifications + c.outboxMessages + c.invitations + c.auditEvents + c.documentRevisions + c.complaints + c.selfInspections;
  return c;
}

function cutoffs(s: RetentionSettings, now: string) {
  return {
    capa: addYears(now, -s.capaYears),
    notification: addMonths(now, -s.notificationMonths),
    outbox: addDaysIso(now, -s.outboxDays),
    invitation: addDaysIso(now, -s.invitationDays),
    audit: addYears(now, -s.auditYears),
    complaint: addYears(now, -s.complaintYears),
    selfInspection: addYears(now, -s.selfInspectionYears),
  };
}

/** Release 4, batch I: closed customer complaints past their period. */
const dueComplaints = (db: MockDb, cutoff: string) => db.complaints.filter((x) => x.status === 'Closed' && !!x.closedAt && x.closedAt < cutoff);

/** Release 4, batch I: reviewed or cancelled self-inspections past their period that no remaining inspection used. */
const dueSelfInspections = (db: MockDb, cutoff: string) =>
  db.selfInspections.filter(
    (x) => (x.status === 'Accepted' || x.status === 'Rejected' || x.status === 'Cancelled') && (x.reviewedAt ?? x.updatedAt) < cutoff && !(x.usedByInspectionId && db.inspections.some((i) => i.id === x.usedByInspectionId)),
  );

/** Audit trails are kept while their record exists. */
const recordExists = (db: MockDb, type: string, id: Id | null) =>
  !!id &&
  (type === 'Inspection'
    ? db.inspections.some((i) => i.id === id)
    : type === 'Capa'
      ? db.capas.some((x) => x.id === id)
      : type === 'Complaint'
        ? db.complaints.some((x) => x.id === id)
        : type === 'SupplierInspection'
          ? db.selfInspections.some((x) => x.id === id)
          : false);

/** Release 4 (D1): superseded document revisions past 10 years that no inspection uses any more. */
const dueRevisions = (db: MockDb, now: string) => {
  const cutoff = addYears(now, -10);
  return db.docs.revisions.filter((r) => r.status === 'Superseded' && r.supersededAt && r.supersededAt < cutoff && !db.docs.inspectionDocs.some((x) => x.revisionId === r.id));
};

const files = (i: MockInspection) => i.photos.length + i.photos.filter((p) => p.annotated).length + i.signatures.length;

function preview(db: MockDb, now: string): RetentionPreview {
  const s = db.retention;
  const c = cutoffs(s, now);
  const { due, heldByCapa } = dueInspections(db, s, now);
  const automatic = due.filter((d) => d.action === 'DeleteAutomatically').map((d) => d.inspection);
  const capas = db.capas.filter((x) => x.status === 'Closed' && x.closedAt && x.closedAt < c.capa);
  const existing = (type: string, id: Id | null) => recordExists(db, type, id);
  const next = total({
    ...emptyCounts(),
    inspections: automatic.length,
    defects: automatic.reduce((n, i) => n + i.defects.length, 0),
    photos: automatic.reduce((n, i) => n + i.photos.length, 0),
    signatures: automatic.reduce((n, i) => n + i.signatures.length, 0),
    files: automatic.reduce((n, i) => n + files(i), 0),
    capas: capas.length,
    capaActions: capas.reduce((n, x) => n + x.actions.length, 0),
    notifications: db.notifications.filter((n) => n.createdAt < c.notification).length,
    // Test mode: e-mails are never sent, so every e-mail past the period counts.
    outboxMessages: db.outbox.filter((m) => m.createdAt < c.outbox).length,
    invitations: db.invitations.filter((x) => x.expiresAt < c.invitation || (!!x.usedAt && x.usedAt < c.invitation) || (!!x.revokedAt && x.revokedAt < c.invitation)).length,
    auditEvents: db.audit.filter((a) => a.at < c.audit && !existing(a.entityType, a.entityId)).length,
    documentRevisions: dueRevisions(db, now).length,
    complaints: dueComplaints(db, c.complaint).length,
    selfInspections: dueSelfInspections(db, c.selfInspection).length,
  });
  return { next, waitingForReview: due.filter((d) => d.action === 'ReviewThenDelete').length, heldByCapa, calculatedAt: now };
}

function plural(n: number, one: string, many: string) {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

export function describeCounts(c: RetentionCounts): string {
  const parts: string[] = [];
  if (c.inspections) {
    const inner = [c.defects && plural(c.defects, 'defect', 'defects'), c.photos && plural(c.photos, 'photo', 'photos'), c.signatures && plural(c.signatures, 'signature', 'signatures'), c.files && plural(c.files, 'file', 'files')].filter(Boolean);
    parts.push(plural(c.inspections, 'inspection', 'inspections') + (inner.length ? ` (${inner.join(', ')})` : ''));
  }
  if (c.capas) parts.push(plural(c.capas, 'CAPA', 'CAPAs') + (c.capaActions ? ` (${plural(c.capaActions, 'action', 'actions')})` : ''));
  if (c.notifications) parts.push(plural(c.notifications, 'notification', 'notifications'));
  if (c.outboxMessages) parts.push(plural(c.outboxMessages, 'e-mail', 'e-mails'));
  if (c.invitations) parts.push(plural(c.invitations, 'invitation', 'invitations'));
  if (c.auditEvents) parts.push(plural(c.auditEvents, 'audit event', 'audit events'));
  if (c.documentRevisions) parts.push(plural(c.documentRevisions, 'superseded document revision', 'superseded document revisions'));
  if (c.complaints) parts.push(plural(c.complaints, 'customer complaint', 'customer complaints'));
  if (c.selfInspections) parts.push(plural(c.selfInspections, 'supplier self-inspection', 'supplier self-inspections'));
  return parts.length ? parts.join(', ') : 'nothing';
}

const ACTION_LABEL: Record<RetentionAction, string> = { ReviewThenDelete: 'Review, then delete', DeleteAutomatically: 'Delete automatically', Keep: 'Keep' };

/** Removes the inspections (photos and signatures are kept in memory here); returns the counts. */
function removeInspections(db: MockDb, items: { inspection: MockInspection; years: number; completed: string }[], removed: RetentionCounts, actor: { id: Id | null; name: string }) {
  for (const { inspection: i, years, completed } of items) {
    db.inspections = db.inspections.filter((x) => x.id !== i.id);
    removed.inspections += 1;
    removed.defects += i.defects.length;
    removed.photos += i.photos.length;
    removed.signatures += i.signatures.length;
    removed.files += files(i);
    const type = db.inspectionTypes.find((t) => t.id === i.inspectionTypeId)?.name.en ?? 'Inspection';
    addAudit(db, {
      userId: actor.id,
      userName: actor.name,
      entityType: 'Inspection',
      entityId: i.id,
      siteId: i.siteId,
      action: 'Deleted by retention',
      text: `Inspection ${i.number} (${type}, completed ${completed.slice(0, 10)}) removed after ${years} years with ${i.defects.length} defect(s), ${i.photos.length} photo(s) and ${i.signatures.length} signature(s).`,
    });
  }
}

/** The run (daily job and "Run now"). Only reports while deletion is off. */
export function runRetention(db: MockDb, actor: { id: Id | null; name: string }, now = nowIso()): RetentionRun {
  const s = db.retention;
  if (!s.deletionEnabled) {
    const p = preview(db, now);
    const message = `Deletion is switched off; nothing was removed. The next run would remove ${describeCounts(p.next)}.`;
    db.retentionLastRun = { at: now, result: message };
    return { ran: false, message, removed: emptyCounts(), skipped: 0 };
  }
  const c = cutoffs(s, now);
  const removed = emptyCounts();
  // Records first, so the audit pass below sees what is left (the stubs written here are new).
  for (const complaint of dueComplaints(db, c.complaint)) {
    db.complaints = db.complaints.filter((x) => x.id !== complaint.id);
    removed.complaints += 1;
    removed.files += complaint.attachments.length;
    addAudit(db, { userId: actor.id, userName: actor.name, entityType: 'Complaint', entityId: complaint.id, siteId: complaint.siteId, action: 'Deleted by retention', text: `Customer complaint ${complaint.number} (closed ${complaint.closedAt?.slice(0, 10)}) removed after ${s.complaintYears} years with ${complaint.attachments.length} attached file(s).` });
  }
  for (const row of dueSelfInspections(db, c.selfInspection)) {
    db.selfInspections = db.selfInspections.filter((x) => x.id !== row.id);
    removed.selfInspections += 1;
    removed.files += row.photos.length;
    addAudit(db, { userId: actor.id, userName: actor.name, entityType: 'SupplierInspection', entityId: row.id, siteId: row.siteId, action: 'Deleted by retention', text: `Supplier self-inspection ${row.number} (${row.status}, ${(row.reviewedAt ?? row.updatedAt).slice(0, 10)}) removed after ${s.selfInspectionYears} years with ${row.photos.length} photo(s).` });
  }
  const existing = (type: string, id: Id | null) => recordExists(db, type, id);
  const before = db.audit.length;
  db.audit = db.audit.filter((a) => !(a.at < c.audit && !existing(a.entityType, a.entityId)));
  removed.auditEvents = before - db.audit.length;
  const revisions = dueRevisions(db, now);
  const gone = new Set(revisions.map((r) => r.id));
  db.docs.revisions = db.docs.revisions.filter((r) => !gone.has(r.id));
  db.docs.files = db.docs.files.filter((f) => !gone.has(f.revisionId));
  removed.documentRevisions = revisions.length;
  removeInspections(db, dueInspections(db, s, now).due.filter((d) => d.action === 'DeleteAutomatically'), removed, actor);
  for (const capa of db.capas.filter((x) => x.status === 'Closed' && x.closedAt && x.closedAt < c.capa)) {
    db.capas = db.capas.filter((x) => x.id !== capa.id);
    removed.capas += 1;
    removed.capaActions += capa.actions.length;
    addAudit(db, { userId: actor.id, userName: actor.name, entityType: 'Capa', entityId: capa.id, siteId: capa.siteId, action: 'Deleted by retention', text: `CAPA ${capa.number} (closed ${capa.closedAt?.slice(0, 10)}) removed after ${s.capaYears} years with ${capa.actions.length} action(s).` });
  }
  const n = db.notifications.length;
  db.notifications = db.notifications.filter((x) => x.createdAt >= c.notification);
  removed.notifications = n - db.notifications.length;
  const o = db.outbox.length;
  db.outbox = db.outbox.filter((m) => m.createdAt >= c.outbox);
  removed.outboxMessages = o - db.outbox.length;
  const inv = db.invitations.length;
  db.invitations = db.invitations.filter((x) => !(x.expiresAt < c.invitation || (!!x.usedAt && x.usedAt < c.invitation) || (!!x.revokedAt && x.revokedAt < c.invitation)));
  removed.invitations = inv - db.invitations.length;
  total(removed);
  const message = removed.total === 0 ? 'Nothing to remove.' : `Removed ${describeCounts(removed)}.`;
  if (removed.total > 0) addAudit(db, { userId: actor.id, userName: actor.name, entityType: 'Retention', entityId: null, action: 'Retention run', text: message });
  db.retentionLastRun = { at: now, result: message };
  return { ran: true, message, removed, skipped: 0 };
}

type RetentionApi = Pick<Api, 'getRetention' | 'saveRetention' | 'runRetention' | 'getRetentionReview' | 'confirmRetentionReview'>;

export function retentionApi(ctx: MockContext): RetentionApi {
  const { db } = ctx;
  const admin = () => {
    const u = ctx.user();
    if (u.isExternal || !u.roles.includes('Admin')) fail(403, 'Forbidden', 'Only administrators can change data retention.');
    return u;
  };
  const overview = (): RetentionOverview => ({
    settings: { ...db.retention },
    defaults: { ...RETENTION_DEFAULTS },
    types: [...db.inspectionTypes].sort((a, b) => a.sortOrder - b.sortOrder).map((t) => ({ id: t.id, name: t.name.en, isActive: t.isActive, ...rule(db, t.id) })),
    preview: preview(db, nowIso()),
    lastRunAt: db.retentionLastRun?.at ?? null,
    lastRunResult: db.retentionLastRun?.result ?? null,
  });
  const range = (value: number, field: string, min: number, max: number, message: string) => {
    if (!Number.isInteger(value) || value < min || value > max) invalid(field, message);
  };
  return {
    getRetention: async () => {
      admin();
      return overview();
    },
    saveRetention: async (input: RetentionInput) => {
      admin();
      range(input.inspectionYears, 'inspectionYears', 1, 50, 'Keep inspections between 1 and 50 years.');
      range(input.capaYears, 'capaYears', 1, 50, 'Keep CAPAs between 1 and 50 years.');
      range(input.notificationMonths, 'notificationMonths', 1, 120, 'Keep notifications between 1 and 120 months.');
      range(input.outboxDays, 'outboxDays', 7, 3650, 'Keep sent e-mails between 7 and 3,650 days.');
      range(input.invitationDays, 'invitationDays', 1, 365, 'Keep used or expired invitations between 1 and 365 days.');
      range(input.auditYears, 'auditYears', 1, 100, 'Keep the audit log between 1 and 100 years.');
      // Release 4, batch I: left out keeps the current value (older callers).
      const complaintYears = input.complaintYears ?? db.retention.complaintYears;
      const selfInspectionYears = input.selfInspectionYears ?? db.retention.selfInspectionYears;
      range(complaintYears, 'complaintYears', 1, 50, 'Keep customer complaints between 1 and 50 years.');
      range(selfInspectionYears, 'selfInspectionYears', 1, 50, 'Keep supplier self-inspections between 1 and 50 years.');
      const rules = { ...db.retentionTypes };
      for (const t of input.types ?? []) {
        if (!db.inspectionTypes.some((x) => x.id === t.id)) invalid('types', 'Unknown inspection type.');
        if (!RETENTION_ACTIONS.includes(t.action)) invalid('types', 'The action must be ReviewThenDelete, DeleteAutomatically or Keep.');
        if (t.years !== null && (!Number.isInteger(t.years) || t.years < 1 || t.years > 50)) invalid('types', 'Keep inspections of a type between 1 and 50 years.');
        rules[t.id] = { years: t.years, action: t.action };
      }
      const longest = Math.max(input.inspectionYears, input.capaYears, complaintYears, selfInspectionYears, ...Object.values(rules).filter((r) => r.action !== 'Keep' && r.years !== null).map((r) => r.years ?? 0));
      if (input.auditYears < longest) invalid('auditYears', `Keep the audit log at least as long as the records it describes (${longest} years).`);

      const old = db.retention;
      const next: RetentionSettings = {
        deletionEnabled: input.deletionEnabled,
        inspectionYears: input.inspectionYears,
        capaYears: input.capaYears,
        notificationMonths: input.notificationMonths,
        outboxDays: input.outboxDays,
        invitationDays: input.invitationDays,
        auditYears: input.auditYears,
        complaintYears,
        selfInspectionYears,
      };
      const changes: { field: string; before: string; after: string }[] = [];
      const compare = (field: string, b: number | boolean, a: number | boolean) => {
        const fb = typeof b === 'boolean' ? (b ? 'Yes' : 'No') : String(b);
        const fa = typeof a === 'boolean' ? (a ? 'Yes' : 'No') : String(a);
        if (fb !== fa) changes.push({ field, before: fb, after: fa });
      };
      compare('Deletion switched on', old.deletionEnabled, next.deletionEnabled);
      compare('Inspections (years)', old.inspectionYears, next.inspectionYears);
      compare('CAPAs (years)', old.capaYears, next.capaYears);
      compare('Notifications (months)', old.notificationMonths, next.notificationMonths);
      compare('Sent e-mails (days)', old.outboxDays, next.outboxDays);
      compare('Invitations (days)', old.invitationDays, next.invitationDays);
      compare('Audit log (years)', old.auditYears, next.auditYears);
      compare('Customer complaints (years)', old.complaintYears, next.complaintYears);
      compare('Supplier self-inspections (years)', old.selfInspectionYears, next.selfInspectionYears);
      for (const t of db.inspectionTypes) {
        const was = rule(db, t.id);
        const now = rules[t.id] ?? was;
        if (was.years !== now.years) changes.push({ field: `${t.name.en}: years`, before: was.years === null ? 'general setting' : String(was.years), after: now.years === null ? 'general setting' : String(now.years) });
        if (was.action !== now.action) changes.push({ field: `${t.name.en}: action`, before: ACTION_LABEL[was.action], after: ACTION_LABEL[now.action] });
      }
      db.retention = next;
      db.retentionTypes = rules;
      if (changes.length) {
        const action = old.deletionEnabled === next.deletionEnabled ? 'Settings changed' : next.deletionEnabled ? 'Deletion switched on' : 'Deletion switched off';
        const text = next.deletionEnabled
          ? `Data retention changed (${changes.length} change(s)). Deletion is on: the daily run removes what has passed its period.`
          : `Data retention changed (${changes.length} change(s)). Deletion is off: nothing is removed.`;
        ctx.audit('Retention', null, action, text, { changes });
      }
      return overview();
    },
    runRetention: async () => {
      const u = admin();
      if (!db.retention.deletionEnabled) fail(409, 'Conflict', 'Deletion is switched off. Switch it on under Data retention before you run it.');
      return runRetention(db, { id: u.id, name: u.name });
    },
    getRetentionReview: async () => {
      admin();
      const now = nowIso();
      const review = dueInspections(db, db.retention, now).due.filter((d) => d.action === 'ReviewThenDelete');
      return {
        total: review.length,
        items: review.slice(0, 200).map((d) => ({
          id: d.inspection.id,
          number: d.inspection.number,
          typeName: db.inspectionTypes.find((t) => t.id === d.inspection.inspectionTypeId)?.name.en ?? '',
          siteCode: db.sites.find((s) => s.id === d.inspection.siteId)?.code ?? '',
          itemName: d.inspection.itemName,
          status: d.inspection.status,
          completedAt: d.completed,
          dueAt: addYears(d.completed, d.years),
        })),
      };
    },
    confirmRetentionReview: async (ids) => {
      const u = admin();
      if (!db.retention.deletionEnabled) fail(409, 'Conflict', 'Deletion is switched off. Switch it on under Data retention before you delete anything.');
      const wanted = new Set(ids);
      const confirmed = dueInspections(db, db.retention, nowIso()).due.filter((d) => d.action === 'ReviewThenDelete' && wanted.has(d.inspection.id));
      const removed = emptyCounts();
      removeInspections(db, confirmed, removed, { id: u.id, name: u.name });
      total(removed);
      const message = removed.inspections === 0 ? 'Nothing removed: none of the chosen inspections is due any more.' : `Removed after review: ${describeCounts(removed)}.`;
      if (removed.inspections > 0) ctx.audit('Retention', null, 'Review confirmed', message);
      return { ran: true, message, removed, skipped: 0 };
    },
  };
}
