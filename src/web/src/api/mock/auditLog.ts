// The audit log in the mock (Settings › Audit log), with the filters, labels and CSV of
// AuditLogService.cs. Read-only, like the API: nothing changes or deletes events except retention.
import type { Api } from '../api';
import type { AuditEvent, AuditQuery } from '../types';
import { addAudit, MAX_PAGE_SIZE, type MockAuditEvent, type MockDb } from './db';
import type { MockContext } from './mockApi';

export const MAX_EXPORT_ROWS = 10_000;
/** The screen lists the last 30 days (today and the 30 days before); the export takes any range. */
export const AUDIT_SCREEN_DAYS = 30;

/** The earliest date the audit screen shows (yyyy-mm-dd, UTC). */
export function auditScreenEarliest(now: Date = new Date()): string {
  return new Date(Date.parse(now.toISOString().slice(0, 10) + 'T00:00:00Z') - AUDIT_SCREEN_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** A CSV cell: formula-safe (leading = + - @ get a '), quoted when it holds ; " or a line break. */
export function csvCell(value: string | number | null | undefined): string {
  let v = value === null || value === undefined ? '' : String(value);
  if (v.length > 0 && '=+-@\t\r'.includes(v[0] ?? '')) v = `'${v}`;
  return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function entityLabel(db: MockDb, type: string, id: string | null): string | null {
  if (!id) return null;
  switch (type) {
    case 'Inspection':
      return db.inspections.find((x) => x.id === id)?.number ?? null;
    case 'Capa':
      return db.capas.find((x) => x.id === id)?.number ?? null;
    case 'Template': {
      const t = db.templates.find((x) => x.id === id);
      return t ? `${t.name} v${t.version}` : null;
    }
    case 'User':
      return db.users.find((x) => x.id === id)?.name ?? null;
    case 'Site':
      return db.sites.find((x) => x.id === id)?.code ?? null;
    case 'Supplier': {
      const s = db.suppliers.find((x) => x.id === id);
      return s ? `${s.number} ${s.name}` : null;
    }
    case 'InspectionType':
      return db.inspectionTypes.find((x) => x.id === id)?.name.en ?? null;
    case 'ProductType': {
      const p = db.productTypes.find((x) => x.id === id);
      return p ? `${p.code} ${p.name.en}` : null;
    }
    case 'DefectCategory':
      return db.defectCategories.find((x) => x.id === id)?.name.en ?? null;
    case 'DefectType': {
      const d = db.defectCategories.flatMap((c) => c.types).find((x) => x.id === id);
      return d ? `${d.code} ${d.name.en}` : null;
    }
    case 'Complaint':
      return db.complaints.find((x) => x.id === id)?.number ?? null;
    case 'SupplierInspection':
      return db.selfInspections.find((x) => x.id === id)?.number ?? null;
    case 'Document': {
      const d = db.docs.documents.find((x) => x.id === id);
      return d ? `${d.number} ${d.title}` : null;
    }
    default:
      return null;
  }
}

export function toAuditEvent(db: MockDb, a: MockAuditEvent): AuditEvent {
  const label = entityLabel(db, a.entityType, a.entityId);
  return {
    ...a,
    changes: a.changes.map((c) => ({ ...c })),
    entityLabel: label,
    entityExists: label !== null,
    siteCode: a.siteId ? (db.sites.find((s) => s.id === a.siteId)?.code ?? null) : null,
  };
}

/** The events matching the filters, newest first. */
export function filterAudit(db: MockDb, q: AuditQuery = {}): MockAuditEvent[] {
  const from = q.from ? `${q.from}T00:00:00` : null;
  const toExclusive = q.to ? new Date(Date.parse(`${q.to}T00:00:00Z`) + 86_400_000).toISOString() : null;
  const reference = q.reference?.trim().slice(0, 64) ?? '';
  const refIds = new Set<string>();
  if (reference) {
    const upper = reference.toUpperCase();
    for (const i of db.inspections) if (i.number.includes(upper)) refIds.add(i.id);
    for (const c of db.capas) if (c.number.includes(upper)) refIds.add(c.id);
  }
  const text = q.q?.trim().slice(0, 200) ?? '';
  return db.audit
    .filter((a) => (!from || a.at >= from) && (!toExclusive || a.at < toExclusive))
    .filter((a) => !q.userId || a.userId === q.userId)
    .filter((a) => !q.action || a.action === q.action)
    .filter((a) => !q.entityType || a.entityType === q.entityType)
    .filter((a) => !q.entityId || a.entityId === q.entityId)
    .filter((a) => !q.siteId || a.siteId === q.siteId)
    .filter((a) => !reference || (a.entityId !== null && (a.entityId === reference || refIds.has(a.entityId))) || a.text.includes(reference))
    .filter((a) => !text || a.text.includes(text) || a.userName.includes(text) || a.action.includes(text))
    .sort((a, b) => b.at.localeCompare(a.at));
}

type AuditApi = Pick<Api, 'getAudit' | 'getAuditOptions' | 'exportAudit'>;

/** The filters, for the export's audit entry (as the server words them). */
function describe(q: AuditQuery): string {
  const parts: string[] = [];
  const add = (label: string, v: string | undefined | null) => {
    if (v && v.trim()) parts.push(`${label} ${v.trim()}`);
  };
  add('from', q.from);
  add('to', q.to);
  add('user', q.userId);
  add('action', q.action);
  add('entity type', q.entityType);
  add('entity', q.entityId);
  add('reference', q.reference);
  add('site', q.siteId);
  add('text', q.q);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

export function auditApi(ctx: MockContext): AuditApi {
  const { db } = ctx;
  const admin = () => ctx.requireRole('Admin');
  return {
    getAudit: async (query = {}) => {
      admin();
      const earliest = auditScreenEarliest();
      const rows = filterAudit(db, { ...query, from: !query.from || query.from < earliest ? earliest : query.from });
      const page = Math.max(1, query.page ?? 1);
      const size = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? 50));
      return { items: rows.slice((page - 1) * size, page * size).map((a) => toAuditEvent(db, a)), total: rows.length, page, pageSize: size };
    },
    getAuditOptions: async () => {
      admin();
      const uniq = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
      return {
        actions: uniq(db.audit.map((a) => a.action)),
        entityTypes: uniq(db.audit.map((a) => a.entityType)),
        users: [...db.users]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((u) => ({ value: u.id, label: `${u.name}${u.isExternal ? ' (supplier)' : ''}${u.active ? '' : ' (inactive)'}` })),
      };
    },
    exportAudit: async (query = {}) => {
      const me = admin();
      const all = filterAudit(db, query);
      const rows = all.slice(0, MAX_EXPORT_ROWS).map((a) => toAuditEvent(db, a));
      const head = ['Time (UTC)', 'User', 'Site', 'Entity type', 'Entity', 'Entity id', 'Action', 'Details', 'Changes'];
      const lines = rows.map((a) =>
        [
          a.at.slice(0, 19).replace('T', ' '),
          csvCell(a.userName),
          csvCell(a.siteCode),
          csvCell(a.entityType),
          csvCell(a.entityLabel),
          a.entityId ?? '',
          csvCell(a.action),
          csvCell(a.text),
          csvCell(a.changes.map((c) => `${c.field}: ${c.before ?? '–'} → ${c.after ?? '–'}`).join(' | ')),
        ].join(';'),
      );
      addAudit(db, { userId: me.id, userName: me.name, entityType: 'AuditLog', entityId: null, action: 'Exported', text: `Audit log exported: ${rows.length} of ${all.length} events${describe(query)}.` });
      const csv = '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
      return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName: `audit-log-${new Date().toISOString().slice(0, 10)}.csv` };
    },
  };
}
