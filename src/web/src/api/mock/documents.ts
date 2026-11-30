// Release 4, batch G (D1) in the mock: instruction documents with version control, with the same
// rules as Core/Documents (DocumentService, DocumentRules, DocumentResolver, DocumentReviewJob).
import type { Api } from '../api';
import type {
  DocumentApprover,
  DocumentFileType,
  DocumentKind,
  DocumentLanguage,
  DocumentLinkInput,
  DocumentListItem,
  DocumentQuery,
  DocumentReader,
  DocumentStatus,
  DocumentTarget,
  Id,
  InspectionInstruction,
  InstructionDocument,
  LinkedDocument,
  RevisionChangeKind,
  RevisionInput,
  RevisionStatus,
  SupplierDocument,
} from '../types';
import { translate } from '../../i18n';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, seesAllSites, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import type { MockInspection } from './inspections';
import { notifyFlow } from './flow';
import { TYPE_IDS, PRODUCT_TYPE_IDS } from './seedReference';
import { demoPdf, demoPng } from './documentFiles';

export const REVIEW_MONTHS = 24;
export const REVIEW_REMINDER_DAYS = 30;
export const ACCEPTED_FILES = 'Upload a PDF, Word (.docx), Excel (.xlsx), JPEG, PNG or HEIC file.';
const LANGUAGES: DocumentLanguage[] = ['en', 'da', 'pl', 'it', 'zh'];

export interface MockDocument {
  id: Id;
  number: string;
  title: string;
  kind: DocumentKind;
  siteId: Id | null;
  usedAtSiteIds: Id[];
  ownerId: Id;
  shareWithSupplier: boolean;
  reviewMonths: number;
  nextReviewDate: string | null;
  retiredAt: string | null;
  retiredReason: string | null;
  createdAt: string;
  createdById: Id;
  version: Id;
  /** Review reminders already sent (one per due date). */
  reminded?: string[];
}

export interface MockRevision {
  id: Id;
  documentId: Id;
  revision: string;
  sequence: number;
  status: RevisionStatus;
  changeKind: RevisionChangeKind;
  changeNote: string;
  plannedEffective: string | null;
  effectiveAt: string | null;
  inForce: boolean;
  supersededAt: string | null;
  pageCount: number | null;
  createdAt: string;
  createdById: Id;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedById: Id | null;
  returnComment: string | null;
}

export interface MockDocFile {
  id: Id;
  revisionId: Id;
  language: DocumentLanguage;
  fileName: string;
  contentType: string;
  fileType: DocumentFileType;
  size: number;
  uploadedAt: string;
  dataUrl: string;
}

export interface MockDocLink {
  id: Id;
  documentId: Id;
  target: DocumentTarget;
  targetId: Id;
  inspectionTypeIds: Id[];
  hidden: boolean;
}

export interface MockDocRead {
  id: Id;
  documentId: Id;
  revisionId: Id;
  userId: Id;
  readAt: string;
  inspectionId: Id | null;
}

export interface MockInspectionDoc {
  inspectionId: Id;
  documentId: Id;
  revisionId: Id;
  number: string;
  title: string;
  revision: string;
  requiresRead: boolean;
}

export interface MockDocApproval {
  revisionId: Id;
  userId: Id;
  decision: 'Approved' | 'Returned';
  at: string;
  comment: string | null;
  superseded: boolean;
}

export interface MockDocs {
  documents: MockDocument[];
  revisions: MockRevision[];
  files: MockDocFile[];
  links: MockDocLink[];
  reads: MockDocRead[];
  inspectionDocs: MockInspectionDoc[];
  approvals: MockDocApproval[];
  sequences: Record<string, number>;
}

export function emptyDocs(): MockDocs {
  return { documents: [], revisions: [], files: [], links: [], reads: [], inspectionDocs: [], approvals: [], sequences: {} };
}

// ----- Rules (DocumentRules) -----

export const requiresRead = (kind: DocumentKind) => kind === 'WorkInstruction';
const time = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
const todayStr = () => nowIso().slice(0, 10);
const addDays = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
export function addMonths(date: string, months: number): string {
  const d = new Date(date + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/** The revision inspectors see now: the latest approved one whose effective time has come. */
export function currentOf(revisions: MockRevision[], now = Date.now()): MockRevision | null {
  return (
    revisions
      .filter((r) => (r.status === 'Approved' || r.status === 'Superseded') && r.effectiveAt && time(r.effectiveAt) <= now)
      .sort((a, b) => b.sequence - a.sequence)[0] ?? null
  );
}

/** A draft, one in review, or one approved for a later date. */
export function pendingOf(revisions: MockRevision[], now = Date.now()): MockRevision | null {
  return (
    revisions
      .filter((r) => r.status === 'Draft' || r.status === 'InReview' || (r.status === 'Approved' && r.effectiveAt && time(r.effectiveAt) > now))
      .sort((a, b) => b.sequence - a.sequence)[0] ?? null
  );
}

/** The read that counts for a revision: of it, or of an earlier one when every later approved revision was a correction. */
export function readFor(revision: MockRevision, revisions: MockRevision[], reads: MockDocRead[]): MockDocRead | null {
  const seq = new Map(revisions.map((r) => [r.id, r.sequence]));
  const mine = reads.filter((r) => seq.has(r.revisionId)).sort((a, b) => seq.get(b.revisionId)! - seq.get(a.revisionId)! || b.readAt.localeCompare(a.readAt));
  for (const read of mine) {
    const s = seq.get(read.revisionId)!;
    if (s > revision.sequence) continue;
    const later = revisions.filter((r) => r.sequence > s && r.sequence <= revision.sequence && r.status !== 'Draft' && r.status !== 'InReview');
    return later.every((r) => r.changeKind === 'Correction') ? read : null;
  }
  return null;
}

/** A → B, Z → AA; null when the previous one is not letters. */
export function nextLetter(previous: string | null | undefined): string | null {
  if (!previous || !previous.trim()) return 'A';
  const p = previous.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(p)) return null;
  const chars = [...p];
  for (let i = chars.length - 1; i >= 0; i--) {
    if (chars[i] !== 'Z') {
      chars[i] = String.fromCharCode(chars[i]!.charCodeAt(0) + 1);
      return chars.join('');
    }
    chars[i] = 'A';
  }
  return 'A' + chars.join('');
}

/** Sites where the document applies; empty = every site. */
export const sitesOf = (d: MockDocument): Id[] => (d.siteId && !d.usedAtSiteIds.includes(d.siteId) ? [d.siteId, ...d.usedAtSiteIds] : [...d.usedAtSiteIds]);
const appliesAt = (d: MockDocument, siteId: Id) => {
  const s = sitesOf(d);
  return s.length === 0 || s.includes(siteId);
};
const forType = (l: MockDocLink, typeId: Id) => l.inspectionTypeIds.length === 0 || l.inspectionTypeIds.includes(typeId);

const EXT: Record<DocumentFileType, string> = { pdf: '.pdf', docx: '.docx', xlsx: '.xlsx', jpg: '.jpg', png: '.png', heic: '.heic' };
const CONTENT_TYPES: Record<DocumentFileType, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  jpg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
};
export const fileName = (number: string, revision: string, language: DocumentLanguage, type: DocumentFileType) =>
  `${number}_Rev${revision}_${language.toUpperCase()}`.replace(/[^A-Za-z0-9_-]/g, '_') + EXT[type];

/** By the first bytes, like DocumentFileTypes.Sniff: PDF, JPEG, PNG, HEIC, and Word/Excel without macros. */
export async function sniffDocument(file: Blob): Promise<DocumentFileType | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 5) === '%PDF-') return 'pdf';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (ascii(4, 8) === 'ftyp' && ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(ascii(8, 12))) return 'heic';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.slice(i, i + 8192));
    if (!text.includes('[Content_Types].xml') || text.includes('vbaProject.bin')) return null;
    if (text.includes('word/document.xml')) return 'docx';
    if (text.includes('xl/workbook.xml')) return 'xlsx';
  }
  return null;
}

const pdfPages = (text: string) => (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length || null;

// ----- Access (DocumentService) -----

const isAdmin = (u: MockUser) => u.roles.includes('Admin');
export const canSeeLibrary = (u: MockUser) => !u.isExternal && (u.roles.includes('QcManager') || u.roles.includes('Management') || isAdmin(u));
export function canSeeDocument(d: MockDocument, u: MockUser): boolean {
  if (u.isExternal) return false;
  if (seesAllSites(u)) return true;
  const s = sitesOf(d);
  return s.length === 0 || s.some((x) => u.siteIds.includes(x));
}
export const canManage = (d: MockDocument, u: MockUser) =>
  !u.isExternal && (isAdmin(u) || (u.roles.includes('QcManager') && (d.siteId ? canSeeSite(u, d.siteId) : seesAllSites(u))));
const canApprove = (d: MockDocument, r: MockRevision, u: MockUser) => r.status === 'InReview' && canManage(d, u) && r.createdById !== u.id && !d.retiredAt;

/** The site's QC managers other than the uploader; when none (or a group document), admins and group QC managers. */
export function approverIds(db: MockDb, d: MockDocument, uploaderId: Id): Id[] {
  const active = db.users.filter((u) => u.active && !u.isExternal && u.id !== uploaderId);
  if (d.siteId) {
    const managers = active.filter((u) => u.roles.includes('QcManager') && u.siteIds.includes(d.siteId!));
    if (managers.length) return managers.map((u) => u.id);
  }
  return active.filter((u) => isAdmin(u) || (u.roles.includes('QcManager') && u.roles.includes('Management'))).map((u) => u.id);
}

function readersOf(db: MockDb, d: MockDocument): MockUser[] {
  const s = sitesOf(d);
  return db.users
    .filter((u) => u.active && !u.isExternal && (u.roles.includes('Inspector') || u.roles.includes('ProductionUser')) && (s.length === 0 || u.siteIds.some((x) => s.includes(x))))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const revisionsOf = (db: MockDb, id: Id) => db.docs.revisions.filter((r) => r.documentId === id);
const filesOf = (db: MockDb, revisionId: Id) => db.docs.files.filter((f) => f.revisionId === revisionId).sort((a, b) => LANGUAGES.indexOf(a.language) - LANGUAGES.indexOf(b.language));
const nameOf = (db: MockDb, id: Id | null) => db.users.find((u) => u.id === id)?.name ?? '';
const siteCodeOf = (db: MockDb, d: MockDocument) => (d.siteId ? (db.sites.find((s) => s.id === d.siteId)?.code ?? '') : 'Group');

function statusOf(d: MockDocument, current: MockRevision | null, pending: MockRevision | null): DocumentStatus {
  if (d.retiredAt) return 'Retired';
  if (current) return d.nextReviewDate && d.nextReviewDate <= addDays(todayStr(), REVIEW_REMINDER_DAYS) ? 'ReviewDue' : 'Approved';
  return pending?.status === 'InReview' ? 'InReview' : pending?.status === 'Approved' ? 'Approved' : 'Draft';
}

function targetLabel(db: MockDb, target: DocumentTarget, id: Id): string {
  if (target === 'ProductType') return db.productTypes.find((p) => p.id === id)?.name.en ?? '?';
  if (target === 'InspectionType') return db.inspectionTypes.find((t) => t.id === id)?.name.en ?? '?';
  return db.items.find((i) => i.id === id)?.number ?? '?';
}
const targetName = (t: DocumentTarget) => (t === 'ProductType' ? 'product type' : t === 'InspectionType' ? 'inspection type' : 'item');

/** Approved revisions whose effective time has come are brought into force (DocumentReviewJob, run on every read in the mock). */
export function promoteDocuments(db: MockDb): void {
  const now = Date.now();
  for (const r of db.docs.revisions.filter((x) => x.status === 'Approved' && !x.inForce && x.effectiveAt && time(x.effectiveAt) <= now).sort((a, b) => a.sequence - b.sequence)) {
    const d = db.docs.documents.find((x) => x.id === r.documentId);
    if (d) bringIntoForce(db, d, r, null);
  }
}

function bringIntoForce(db: MockDb, d: MockDocument, r: MockRevision, actor: MockUser | null) {
  const superseded: string[] = [];
  for (const older of revisionsOf(db, d.id).filter((x) => x.sequence < r.sequence && x.status === 'Approved')) {
    older.status = 'Superseded';
    older.supersededAt = r.effectiveAt;
    superseded.push(older.revision);
  }
  r.inForce = true;
  d.nextReviewDate = addMonths((r.effectiveAt ?? nowIso()).slice(0, 10), d.reviewMonths);
  audit(db, actor, d, 'Effective', `Revision ${r.revision} of ${d.number} is effective${superseded.length ? `; revision ${superseded.join(', ')} superseded` : ''}. Next review ${d.nextReviewDate}.`);
  if (requiresRead(d.kind) && r.changeKind === 'Content' && !d.retiredAt) {
    notifyRead(db, d, r, readersOf(db, d).map((u) => u.id), actor, false);
  }
}

function audit(db: MockDb, actor: MockUser | null, d: MockDocument, action: string, text: string) {
  db.audit.unshift({ id: newId(), at: nowIso(), userId: actor?.id ?? null, userName: actor?.name ?? 'System', entityType: 'Document', entityId: d.id, siteId: d.siteId, action, text, changes: [] });
}

const link = (d: MockDocument) => `/settings/documents/${d.id}`;

function notifyRead(db: MockDb, d: MockDocument, r: MockRevision, ids: Id[], actor: MockUser | null, reminder: boolean) {
  notifyFlow(db, 'DocumentRead', ids, actor, '/', (l) => translate(l, 'doc.notify.read', { number: d.number, rev: r.revision }), (l) =>
    translate(l, reminder ? 'doc.notify.remindText' : 'doc.notify.readText', { title: d.title }) + (r.changeNote ? `\n${r.changeNote}` : ''),
  );
}

// ----- DTOs -----

function listItem(db: MockDb, d: MockDocument, u: MockUser): DocumentListItem {
  const now = Date.now();
  const revisions = revisionsOf(db, d.id);
  const current = currentOf(revisions, now);
  const pending = pendingOf(revisions, now);
  const shown = current ?? pending;
  const file = shown ? filesOf(db, shown.id)[0] : undefined;
  const rr = requiresRead(d.kind);
  const readers = rr && current ? readersOf(db, d) : [];
  const reads = db.docs.reads.filter((r) => r.documentId === d.id);
  const read = current ? readers.filter((x) => readFor(current, revisions, reads.filter((r) => r.userId === x.id))).length : 0;
  return {
    id: d.id,
    number: d.number,
    title: d.title,
    kind: d.kind,
    siteId: d.siteId,
    siteCode: siteCodeOf(db, d),
    ownerId: d.ownerId,
    ownerName: nameOf(db, d.ownerId),
    status: statusOf(d, current, pending),
    currentRevision: current?.revision ?? null,
    currentRevisionId: current?.id ?? null,
    effectiveAt: current?.effectiveAt ?? null,
    pendingRevision: pending?.revision ?? null,
    pendingStatus: pending?.status ?? null,
    pendingEffectiveAt: pending?.status === 'Approved' ? pending.effectiveAt : null,
    fileType: file?.fileType ?? null,
    pageCount: shown?.pageCount ?? null,
    links: db.docs.links
      .filter((l) => l.documentId === d.id)
      .sort((a, b) => a.target.localeCompare(b.target))
      .map((l) => ({ target: l.target, targetId: l.targetId, label: targetLabel(db, l.target, l.targetId), hidden: l.hidden })),
    requiresRead: rr,
    readCount: read,
    readerCount: readers.length,
    newRevision: !!current && current.sequence > 1 && time(current.effectiveAt) > now - 30 * 86_400_000,
    nextReviewDate: d.nextReviewDate,
    shareWithSupplier: d.shareWithSupplier,
    waitingForMe: !!pending && canApprove(d, pending, u),
    retiredAt: d.retiredAt,
  };
}

function filter(rows: DocumentListItem[], q: DocumentQuery): DocumentListItem[] {
  const status = q.status?.trim() || 'NotRetired';
  rows = rows.filter((r) => {
    switch (status) {
      case 'All':
        return true;
      case 'Retired':
        return r.status === 'Retired';
      case 'Approved':
        return r.status === 'Approved' || r.status === 'ReviewDue';
      case 'InReview':
        return r.status !== 'Retired' && (r.status === 'InReview' || r.pendingStatus === 'InReview');
      case 'Draft':
        return r.status !== 'Retired' && (r.status === 'Draft' || r.pendingStatus === 'Draft');
      case 'ReviewDue':
        return r.status === 'ReviewDue';
      default:
        return r.status !== 'Retired';
    }
  });
  if (q.linked) rows = rows.filter((r) => r.links.some((l) => l.target === q.linked));
  if (q.ownerId) rows = rows.filter((r) => r.ownerId === q.ownerId);
  if (q.site) rows = q.site.toLowerCase() === 'group' ? rows.filter((r) => !r.siteId) : rows.filter((r) => r.siteId === q.site);
  if (q.waitingForMe) rows = rows.filter((r) => r.waitingForMe);
  const text = (q.q ?? '').trim().toLowerCase();
  if (text) rows = rows.filter((r) => [r.number, r.title, r.ownerName, ...r.links.map((l) => l.label)].some((s) => s.toLowerCase().includes(text)));
  return rows;
}

function toDto(db: MockDb, d: MockDocument, u: MockUser): InstructionDocument {
  const now = Date.now();
  const revisions = revisionsOf(db, d.id).sort((a, b) => b.sequence - a.sequence);
  const current = currentOf(revisions, now);
  const pending = pendingOf(revisions, now);
  const manage = canManage(d, u);
  const rr = requiresRead(d.kind);

  let approvers: DocumentApprover[] = [];
  const reviewed = pending ?? current;
  if (reviewed) {
    const steps = db.docs.approvals.filter((a) => a.revisionId === reviewed.id).sort((a, b) => a.at.localeCompare(b.at));
    const ids = [...new Set([...approverIds(db, d, reviewed.createdById), ...steps.map((s) => s.userId)])];
    for (const id of ids) {
      const person = db.users.find((x) => x.id === id);
      if (!person) continue;
      const step = steps.filter((s) => s.userId === id && !s.superseded).pop();
      approvers.push({ userId: id, name: person.name, jobTitle: person.title || null, status: step?.decision ?? (reviewed.status === 'InReview' ? 'Waiting' : ('-' as 'Waiting')), at: step?.at ?? null, comment: step?.comment ?? null });
    }
    if (reviewed.status !== 'InReview') approvers = approvers.filter((a) => (a.status as string) !== '-');
  }

  let readers: DocumentReader[] = [];
  if (rr && current) {
    readers = readersOf(db, d).map((x) => {
      const mine = db.docs.reads.filter((r) => r.documentId === d.id && r.userId === x.id);
      const read = readFor(current, revisions, mine);
      return {
        userId: x.id,
        name: x.name,
        siteCodes: x.siteIds.map((s) => db.sites.find((y) => y.id === s)?.code ?? '').filter(Boolean).join(', '),
        productionUser: !x.roles.includes('Inspector') && x.roles.includes('ProductionUser'),
        read: !!read,
        readAt: read?.readAt ?? [...mine].sort((a, b) => b.readAt.localeCompare(a.readAt))[0]?.readAt ?? null,
        readRevision: read ? (revisions.find((r) => r.id === read.revisionId)?.revision ?? null) : null,
        newUser: !!x.createdAt && !!current.effectiveAt && x.createdAt > current.effectiveAt,
      };
    });
    readers.sort((a, b) => Number(!a.read) - Number(!b.read) || a.name.localeCompare(b.name));
  }

  const links = db.docs.links.filter((l) => l.documentId === d.id);
  const typeCodes = links.filter((l) => l.target === 'ProductType').map((l) => db.productTypes.find((p) => p.id === l.targetId)?.code).filter(Boolean);
  const checklistLinks = db.templates
    .filter((t) => t.status !== 'Retired')
    .flatMap((t) =>
      t.content.sections
        .flatMap((s) => s.items)
        .filter((i) => i.howToCheck?.documentId === d.id)
        .map((i) => ({ templateId: t.id, templateName: t.name, templateVersion: t.version, itemText: i.text.en, page: i.howToCheck!.page })),
    );
  return {
    id: d.id,
    number: d.number,
    title: d.title,
    kind: d.kind,
    siteId: d.siteId,
    siteCode: siteCodeOf(db, d),
    usedAtSiteIds: [...d.usedAtSiteIds],
    siteCodes: sitesOf(d).map((s) => db.sites.find((x) => x.id === s)?.code ?? '').filter(Boolean),
    ownerId: d.ownerId,
    ownerName: nameOf(db, d.ownerId),
    shareWithSupplier: d.shareWithSupplier,
    reviewMonths: d.reviewMonths,
    nextReviewDate: d.nextReviewDate,
    retiredAt: d.retiredAt,
    retiredReason: d.retiredReason,
    requiresRead: rr,
    status: statusOf(d, current, pending),
    currentRevisionId: current?.id ?? null,
    pendingRevisionId: pending?.id ?? null,
    revisions: revisions.map((r) => ({
      id: r.id,
      revision: r.revision,
      sequence: r.sequence,
      status: r.status,
      changeKind: r.changeKind,
      changeNote: r.changeNote,
      plannedEffective: r.plannedEffective,
      effectiveAt: r.effectiveAt,
      supersededAt: r.supersededAt,
      pageCount: r.pageCount,
      createdAt: r.createdAt,
      createdById: r.createdById,
      createdByName: nameOf(db, r.createdById),
      submittedAt: r.submittedAt,
      approvedAt: r.approvedAt,
      approvedByName: r.approvedById ? nameOf(db, r.approvedById) : null,
      returnComment: r.returnComment,
      inspectionCount: db.docs.inspectionDocs.filter((x) => x.revisionId === r.id).length,
      files: filesOf(db, r.id).map((f) => ({ id: f.id, language: f.language, fileName: f.fileName, contentType: f.contentType, fileType: f.fileType, size: f.size, uploadedAt: f.uploadedAt })),
    })),
    approvers,
    links: links
      .sort((a, b) => a.target.localeCompare(b.target) || targetLabel(db, a.target, a.targetId).localeCompare(targetLabel(db, b.target, b.targetId)))
      .map((l) => ({
        id: l.id,
        target: l.target,
        targetId: l.targetId,
        code: l.target === 'ProductType' ? (db.productTypes.find((p) => p.id === l.targetId)?.code ?? '') : l.target === 'Item' ? (db.items.find((i) => i.id === l.targetId)?.number ?? '') : '',
        label: l.target === 'Item' ? (db.items.find((i) => i.id === l.targetId)?.name ?? '') : targetLabel(db, l.target, l.targetId),
        inspectionTypeIds: [...l.inspectionTypeIds],
        hidden: l.hidden,
      })),
    itemsViaProductTypes: db.items.filter((i) => i.productTypeCode && typeCodes.includes(i.productTypeCode)).length,
    checklistLinks,
    readers,
    readCount: readers.filter((r) => r.read).length,
    history: db.audit
      .filter((a) => a.entityType === 'Document' && a.entityId === d.id)
      .slice(0, 100)
      .map((a) => ({ at: a.at, userName: a.userName, action: a.action, text: a.text })),
    can: {
      canEdit: manage && !d.retiredAt,
      canNewRevision: manage && !d.retiredAt && !pending,
      canEditDraft: manage && !d.retiredAt && pending?.status === 'Draft',
      canSubmit: manage && !d.retiredAt && pending?.status === 'Draft',
      canApprove: !!pending && canApprove(d, pending, u),
      canReturn: !!pending && pending.status === 'InReview' && manage,
      canDeleteDraft: manage && pending?.status === 'Draft',
      canRetire: manage && !d.retiredAt,
      canRecordReview: manage && !d.retiredAt && !!current,
      canRemind: manage && !d.retiredAt && readers.some((r) => !r.read),
      canOpenOlder: true,
    },
    version: d.version,
  };
}

// ----- Inspections (DocumentResolver) -----

const LIVE = new Set(['InProgress', 'Returned', 'Draft']);

/** What applies (also to a supplier self-inspection, which has the same fields). */
export function applicable(db: MockDb, i: Pick<MockInspection, 'itemNo' | 'inspectionTypeId' | 'productTypeId' | 'content' | 'siteId'>): { d: MockDocument; r: MockRevision }[] {
  const item = db.items.find((x) => x.number === i.itemNo);
  const links = db.docs.links.filter(
    (l) =>
      (l.target === 'InspectionType' && l.targetId === i.inspectionTypeId) ||
      (l.target === 'ProductType' && !!i.productTypeId && l.targetId === i.productTypeId) ||
      (l.target === 'Item' && !!item && l.targetId === item.id),
  );
  const hidden = new Set(links.filter((l) => l.target === 'Item' && l.hidden).map((l) => l.documentId));
  const checklist = i.content.sections.flatMap((s) => s.items).flatMap((x) => (x.howToCheck ? [x.howToCheck.documentId] : []));
  const ids = new Set(
    [...links.filter((l) => !l.hidden && (l.target === 'InspectionType' || forType(l, i.inspectionTypeId))).map((l) => l.documentId), ...checklist].filter((x) => !hidden.has(x)),
  );
  return db.docs.documents
    .filter((d) => ids.has(d.id) && !d.retiredAt && appliesAt(d, i.siteId))
    .sort((a, b) => (a.number < b.number ? -1 : 1))
    .flatMap((d) => {
      const r = currentOf(revisionsOf(db, d.id));
      return r ? [{ d, r }] : [];
    });
}

/** The instructions of an inspection: live while it can be edited, otherwise what was recorded. */
export function instructionsOf(db: MockDb, i: MockInspection): InspectionInstruction[] {
  promoteDocuments(db);
  const items = LIVE.has(i.status)
    ? applicable(db, i)
    : db.docs.inspectionDocs
        .filter((x) => x.inspectionId === i.id)
        .sort((a, b) => (a.number < b.number ? -1 : 1))
        .flatMap((x) => {
          const d = db.docs.documents.find((y) => y.id === x.documentId);
          const r = db.docs.revisions.find((y) => y.id === x.revisionId);
          return d && r ? [{ d, r }] : [];
        });
  return items.map(({ d, r }) => {
    const revisions = revisionsOf(db, d.id);
    const mine = db.docs.reads.filter((x) => x.documentId === d.id && x.userId === i.inspectorId);
    const read = readFor(r, revisions, mine);
    const files = filesOf(db, r.id);
    return {
      documentId: d.id,
      number: d.number,
      title: d.title,
      kind: d.kind,
      revisionId: r.id,
      revision: r.revision,
      effectiveAt: r.effectiveAt,
      changeNote: r.changeNote,
      pageCount: r.pageCount,
      fileType: (files.find((f) => f.language === 'en') ?? files[0])?.fileType ?? null,
      languages: files.map((f) => f.language),
      requiresRead: requiresRead(d.kind),
      readAt: read?.readAt ?? null,
      readRevision: read ? (revisions.find((x) => x.id === read.revisionId)?.revision ?? null) : null,
      updated: !read && mine.length > 0,
      superseded: currentOf(revisions)?.id !== r.id,
    };
  });
}

/** What still blocks submitting: instructions the inspector has not confirmed. */
export const instructionMissing = (list: InspectionInstruction[]) =>
  list.filter((x) => x.requiresRead && !x.readAt).map((x) => `Confirm that you have read ${x.number} Rev ${x.revision} ("${x.title}").`);

/** Records the revisions that apply now; returns an audit text when something changed. */
export function recordInstructions(db: MockDb, i: MockInspection): string | null {
  promoteDocuments(db);
  const changes: string[] = [];
  for (const { d, r } of applicable(db, i)) {
    const row = db.docs.inspectionDocs.find((x) => x.inspectionId === i.id && x.documentId === d.id);
    if (!row) {
      db.docs.inspectionDocs.push({ inspectionId: i.id, documentId: d.id, revisionId: r.id, number: d.number, title: d.title, revision: r.revision, requiresRead: requiresRead(d.kind) });
      changes.push(`${d.number} Rev ${r.revision}`);
    } else if (row.revisionId !== r.id) {
      changes.push(`${d.number} Rev ${r.revision} (was Rev ${row.revision})`);
      Object.assign(row, { revisionId: r.id, revision: r.revision, title: d.title, requiresRead: requiresRead(d.kind) });
    }
  }
  return changes.length ? changes.join(', ') : null;
}

/** Revisions waiting for the user's approval (Approvals summary). */
export function documentsWaitingFor(db: MockDb, u: MockUser): number {
  if (!canSeeLibrary(u)) return 0;
  return db.docs.documents.filter((d) => {
    if (!canSeeDocument(d, u)) return false;
    const p = pendingOf(revisionsOf(db, d.id));
    return !!p && canApprove(d, p, u);
  }).length;
}

/** The periodic review reminder to the owner, 30 days before (DocumentReviewJob). */
export function runDocumentReviews(db: MockDb): string {
  promoteDocuments(db);
  const limit = addDays(todayStr(), REVIEW_REMINDER_DAYS);
  let sent = 0;
  for (const d of db.docs.documents.filter((x) => !x.retiredAt && x.nextReviewDate && x.nextReviewDate <= limit)) {
    const due = d.nextReviewDate!;
    if (d.reminded?.includes(due)) continue;
    d.reminded = [...(d.reminded ?? []), due];
    notifyFlow(db, 'DocumentReview', [d.ownerId], null, link(d), (l) => translate(l, 'doc.notify.review', { number: d.number, date: due }), (l) => translate(l, 'doc.notify.reviewText', { title: d.title }));
    sent++;
  }
  return sent === 0 ? 'No document review is due.' : `${sent} document owner(s) reminded of a periodic review.`;
}

// ----- File addresses -----

const objectUrls = new Map<string, string>();
/** Browsers do not open data: URLs in a new tab, so the demo hands out blob: URLs (cached per file). */
function asObjectUrl(dataUrl: string): string {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof atob !== 'function') return dataUrl;
  const cached = objectUrls.get(dataUrl);
  if (cached) return cached;
  const [head = '', body = ''] = dataUrl.split(',');
  const type = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream';
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  objectUrls.set(dataUrl, url);
  return url;
}

function pickFile(db: MockDb, revisionId: Id, language?: string | null): MockDocFile | undefined {
  const files = filesOf(db, revisionId);
  return files.find((f) => f.language === language) ?? files.find((f) => f.language === 'en') ?? files[0];
}

/** Like OpenAsync: library users open any revision; others the current one or one recorded on a visible inspection. */
export function documentFileUrl(db: MockDb, u: MockUser | undefined, id: Id, revisionId: Id, language?: string | null): string {
  const d = db.docs.documents.find((x) => x.id === id);
  if (!u || !d || !canSeeDocument(d, u)) return '';
  const revisions = revisionsOf(db, id);
  const r = revisions.find((x) => x.id === revisionId);
  if (!r) return '';
  if (!canSeeLibrary(u) && currentOf(revisions)?.id !== r.id) {
    const recorded = db.docs.inspectionDocs.some((x) => x.revisionId === r.id && db.inspections.some((i) => i.id === x.inspectionId && canSeeSite(u, i.siteId)));
    if (!recorded) return '';
  }
  const f = pickFile(db, r.id, language);
  return f ? asObjectUrl(f.dataUrl) : '';
}

const sharedCurrent = (db: MockDb) =>
  db.docs.documents.flatMap((d) => {
    if (!d.shareWithSupplier || d.retiredAt) return [];
    const r = currentOf(revisionsOf(db, d.id));
    return r ? [{ d, r }] : [];
  });

export function supplierDocumentUrl(db: MockDb, u: MockUser | undefined, id: Id, language?: string | null): string {
  if (!u?.isExternal) return '';
  const found = sharedCurrent(db).find((x) => x.d.id === id);
  const f = found ? pickFile(db, found.r.id, language) : undefined;
  return f ? asObjectUrl(f.dataUrl) : '';
}

// ----- Endpoints -----

type DocumentsApi = Pick<
  Api,
  | 'getDocuments'
  | 'getDocumentSummary'
  | 'exportDocuments'
  | 'getLinkedDocuments'
  | 'getDocument'
  | 'createDocument'
  | 'updateDocument'
  | 'retireDocument'
  | 'recordDocumentReview'
  | 'linkDocument'
  | 'unlinkDocument'
  | 'readDocument'
  | 'remindDocumentReaders'
  | 'exportDocumentReaders'
  | 'newDocumentRevision'
  | 'updateDocumentRevision'
  | 'deleteDocumentDraft'
  | 'uploadDocumentFile'
  | 'deleteDocumentFile'
  | 'submitDocumentRevision'
  | 'approveDocumentRevision'
  | 'returnDocumentRevision'
  | 'getSupplierDocuments'
>;

const csvCell = (v: string | number | null | undefined) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (s && '=+-@\t\r'.includes(s[0] ?? '')) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (head: string[], rows: (string | number | null | undefined)[][]) => '﻿' + [head.join(';'), ...rows.map((r) => r.map(csvCell).join(';'))].join('\r\n') + '\r\n';
const csvTime = (iso: string | null) => (iso ? iso.slice(0, 16).replace('T', ' ') : '');
const forbid = (ok: boolean, message: string) => {
  if (!ok) fail(403, 'Forbidden', message);
};
const KINDS: DocumentKind[] = ['WorkInstruction', 'PhotoGuide', 'Drawing', 'Other'];
const kindLabel = (k: DocumentKind) => ({ WorkInstruction: 'work instruction', PhotoGuide: 'photo guide', Drawing: 'drawing', Other: 'other document' })[k];
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

export function documentsApi(ctx: MockContext): DocumentsApi {
  const { db } = ctx;
  const internal = () => {
    const u = ctx.user();
    forbid(!u.isExternal, 'Instruction documents are internal.');
    return u;
  };
  const library = () => {
    const u = internal();
    forbid(canSeeLibrary(u), 'Only QC managers, management and administrators open the document library.');
    promoteDocuments(db);
    return u;
  };
  const find = (id: Id, u: MockUser) => {
    const d = db.docs.documents.find((x) => x.id === id);
    if (!d || !canSeeDocument(d, u)) return fail(404, 'Not found', 'The document was not found.');
    return d;
  };
  const revision = (d: MockDocument, revisionId: Id) => db.docs.revisions.find((r) => r.id === revisionId && r.documentId === d.id) ?? fail(404, 'Not found', 'The revision was not found.');
  const draft = (id: Id, revisionId: Id) => {
    const u = library();
    const d = find(id, u);
    forbid(canManage(d, u) && !d.retiredAt, 'Only a QC manager of the site or an administrator changes drafts.');
    const r = revision(d, revisionId);
    if (r.status !== 'Draft') fail(403, 'Forbidden', 'Only a draft revision can be changed.');
    return { u, d, r };
  };
  const touch = (d: MockDocument) => {
    d.version = newId();
  };
  const checkVersion = (d: MockDocument, version: Id) => {
    if (version !== d.version) fail(409, 'Conflict', 'Someone else changed this document. Reload to see the latest version.');
  };
  const rows = (u: MockUser) => db.docs.documents.filter((d) => canSeeDocument(d, u)).map((d) => listItem(db, d, u));
  const cleanSites = (ids: Id[] | undefined, own: Id | null) => {
    const list = [...new Set(ids ?? [])].filter((x) => x !== own);
    if (list.some((x) => !db.sites.some((s) => s.id === x))) invalid('usedAtSiteIds', 'Choose existing sites.');
    return list;
  };
  const checkRevisionInput = (input: RevisionInput) => {
    if (!['Content', 'Correction'].includes(input.changeKind ?? 'Content')) invalid('changeKind', 'Choose what kind of change it is.');
    if ((input.changeNote ?? '').length > 2000) invalid('changeNote', 'The change note can be at most 2000 characters.');
    if (input.plannedEffective && input.plannedEffective < todayStr()) invalid('plannedEffective', 'The effective date cannot be in the past.');
  };
  const newLink = (d: MockDocument, input: DocumentLinkInput): MockDocLink => {
    if (!['ProductType', 'InspectionType', 'Item'].includes(input.target)) invalid('target', 'Link to a product type, an inspection type or an item.');
    const exists =
      input.target === 'ProductType'
        ? db.productTypes.some((p) => p.id === input.targetId)
        : input.target === 'InspectionType'
          ? db.inspectionTypes.some((t) => t.id === input.targetId)
          : db.items.some((i) => i.id === input.targetId);
    if (!exists) invalid('targetId', 'The product type, inspection type or item was not found.');
    const types = [...new Set(input.inspectionTypeIds ?? [])];
    if (types.some((t) => !db.inspectionTypes.some((x) => x.id === t))) invalid('inspectionTypeIds', 'Choose existing inspection types.');
    if (input.hidden && input.target !== 'Item') invalid('hidden', 'Only an item can hide a document.');
    return { id: newId(), documentId: d.id, target: input.target, targetId: input.targetId, inspectionTypeIds: input.target === 'InspectionType' ? [] : types, hidden: !!input.hidden };
  };
  const typesText = (l: MockDocLink) =>
    l.target === 'InspectionType' ? '' : ` (${l.inspectionTypeIds.length === 0 ? 'all inspection types' : l.inspectionTypeIds.map((t) => db.inspectionTypes.find((x) => x.id === t)?.name.en ?? '?').join(', ')})`;

  return {
    getDocuments: async (query = {}) => {
      const u = library();
      const list = filter(rows(u), query).sort((a, b) => Number(!a.waitingForMe) - Number(!b.waitingForMe) || (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
      const page = Math.max(1, query.page ?? 1);
      const size = Math.min(Math.max(1, query.pageSize ?? 50), MAX_PAGE_SIZE);
      return { items: list.slice((page - 1) * size, page * size), total: list.length, page, pageSize: size };
    },
    getDocumentSummary: async () => {
      const u = library();
      const docs = db.docs.documents.filter((d) => canSeeDocument(d, u));
      const all = docs.map((d) => ({ d, r: listItem(db, d, u) })).filter((x) => x.r.status !== 'Retired');
      const approved = all.filter((x) => x.r.currentRevisionId);
      const sites = new Set<Id>();
      for (const { d } of approved) for (const s of sitesOf(d).length ? sitesOf(d) : db.sites.map((x) => x.id)) sites.add(s);
      const need = approved.filter((x) => x.r.requiresRead);
      const readers = need.reduce((n, x) => n + x.r.readerCount, 0);
      return {
        approved: approved.length,
        approvedSites: sites.size,
        waitingForApproval: all.filter((x) => x.r.pendingStatus === 'InReview').length,
        waitingForMe: all.filter((x) => x.r.waitingForMe).length,
        reviewDue: all.filter((x) => x.r.status === 'ReviewDue').length,
        readPercent: readers === 0 ? null : Math.round((100 * need.reduce((n, x) => n + x.r.readCount, 0)) / readers),
      };
    },
    exportDocuments: async (query = {}) => {
      const u = library();
      const list = filter(rows(u), query).sort((a, b) => (a.number < b.number ? -1 : 1));
      const text = csv(
        ['Number', 'Title', 'Kind', 'Site', 'Owner', 'Status', 'Current revision', 'Effective (UTC)', 'Pending revision', 'Pending status', 'Linked to', 'Read', 'Readers', 'Next review', 'Shared with supplier'],
        list.map((r) => [
          r.number,
          r.title,
          r.kind,
          r.siteCode,
          r.ownerName,
          r.status,
          r.currentRevision,
          csvTime(r.effectiveAt),
          r.pendingRevision,
          r.pendingStatus,
          r.links.map((l) => `${l.target}: ${l.label}`).join(', '),
          r.requiresRead ? r.readCount : '',
          r.requiresRead ? r.readerCount : '',
          r.nextReviewDate,
          r.shareWithSupplier ? 'Yes' : 'No',
        ]),
      );
      return { blob: new Blob([text], { type: 'text/csv;charset=utf-8' }), fileName: `documents-${todayStr()}.csv` };
    },
    getLinkedDocuments: async (target, targetId) => {
      const u = library();
      if (!['ProductType', 'InspectionType', 'Item'].includes(target)) fail(403, 'Forbidden', 'Unknown link target.');
      const out: LinkedDocument[] = [];
      const add = (l: MockDocLink, source: LinkedDocument['source'], sourceLabel: string | null) => {
        const d = db.docs.documents.find((x) => x.id === l.documentId);
        if (!d || !canSeeDocument(d, u) || (d.retiredAt && source !== 'Direct')) return;
        const revisions = revisionsOf(db, d.id);
        const current = currentOf(revisions);
        const pending = pendingOf(revisions);
        const shown = current ?? pending;
        out.push({
          documentId: d.id,
          linkId: source === 'Direct' ? l.id : null,
          number: d.number,
          title: d.title,
          kind: d.kind,
          fileType: shown ? (filesOf(db, shown.id)[0]?.fileType ?? null) : null,
          revision: shown?.revision ?? null,
          status: statusOf(d, current, pending),
          inspectionTypeIds: [...l.inspectionTypeIds],
          requiresRead: requiresRead(d.kind),
          hidden: l.hidden,
          source,
          sourceLabel,
        });
      };
      for (const l of db.docs.links.filter((x) => x.target === target && x.targetId === targetId)) add(l, 'Direct', null);
      if (target === 'Item') {
        const item = db.items.find((i) => i.id === targetId) ?? fail(404, 'Not found', 'The item was not found.');
        const hidden = new Set(db.docs.links.filter((l) => l.target === 'Item' && l.targetId === targetId && l.hidden).map((l) => l.documentId));
        const pt = db.productTypes.find((p) => p.code === (item.productTypeCode ?? '').toUpperCase());
        if (pt) for (const l of db.docs.links.filter((x) => x.target === 'ProductType' && x.targetId === pt.id && !hidden.has(x.documentId))) add(l, 'ProductType', pt.name.en);
        for (const l of db.docs.links.filter((x) => x.target === 'InspectionType' && !hidden.has(x.documentId))) add(l, 'InspectionType', targetLabel(db, 'InspectionType', l.targetId));
      }
      const order = { Direct: 0, ProductType: 1, InspectionType: 2 };
      return out.sort((a, b) => order[a.source] - order[b.source] || (a.number < b.number ? -1 : 1));
    },
    getDocument: async (id) => {
      const u = library();
      return toDto(db, find(id, u), u);
    },
    createDocument: async (input) => {
      const u = library();
      if (!input.title?.trim()) invalid('title', 'Title is required.');
      if (input.title.trim().length > 300) invalid('title', 'Title can be at most 300 characters.');
      if (!KINDS.includes(input.kind)) invalid('kind', 'Choose the kind of document.');
      const site = input.siteId ? db.sites.find((s) => s.id === input.siteId && s.isActive) : null;
      if (input.siteId && !site) invalid('siteId', 'Choose the site.');
      const probe = { siteId: input.siteId ?? null } as MockDocument;
      forbid(canManage(probe, u), input.siteId ? 'Only a QC manager of the site or an administrator creates documents for it.' : 'Only administrators and group QC managers create group documents.');
      const usedAt = cleanSites(input.usedAtSiteIds, input.siteId ?? null);
      const owner = input.ownerId ?? u.id;
      if (!db.users.some((x) => x.id === owner && x.active && !x.isExternal)) invalid('ownerId', 'Choose an active DAFA user as the owner.');
      const code = site?.code ?? 'GR';
      const now = nowIso();
      const d: MockDocument = {
        id: newId(),
        number: '',
        title: input.title.trim(),
        kind: input.kind,
        siteId: input.siteId ?? null,
        usedAtSiteIds: usedAt,
        ownerId: owner,
        shareWithSupplier: !!input.shareWithSupplier,
        reviewMonths: REVIEW_MONTHS,
        nextReviewDate: null,
        retiredAt: null,
        retiredReason: null,
        createdAt: now,
        createdById: u.id,
        version: newId(),
      };
      const links = (input.links ?? []).map((l) => newLink(d, l));
      db.docs.sequences[code] = (db.docs.sequences[code] ?? 0) + 1;
      d.number = `DOC-${code}-${String(db.docs.sequences[code]).padStart(4, '0')}`;
      db.docs.documents.push(d);
      db.docs.revisions.push(newRevision(d.id, 'A', 1, u.id, { changeKind: 'Content' }));
      db.docs.links.push(...links);
      ctx.audit('Document', d.id, 'Created', `Document ${d.number} "${d.title}" created (${kindLabel(d.kind)}, ${site?.code ?? 'group'}); revision A started as a draft.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    updateDocument: async (id, input) => {
      const u = library();
      const d = find(id, u);
      forbid(canManage(d, u) && !d.retiredAt, 'Only a QC manager of the site or an administrator changes this document.');
      checkVersion(d, input.version);
      if (!input.title?.trim()) invalid('title', 'Title is required.');
      if (!KINDS.includes(input.kind)) invalid('kind', 'Choose the kind of document.');
      if (!(Number.isInteger(input.reviewMonths) && input.reviewMonths >= 1 && input.reviewMonths <= 120)) invalid('reviewMonths', 'Give a review cycle between 1 and 120 months.');
      if (!db.users.some((x) => x.id === input.ownerId && x.active && !x.isExternal)) invalid('ownerId', 'Choose an active DAFA user as the owner.');
      const usedAt = cleanSites(input.usedAtSiteIds, d.siteId);
      const sharedBefore = d.shareWithSupplier;
      const sitesBefore = d.usedAtSiteIds.join('|');
      Object.assign(d, { title: input.title.trim(), kind: input.kind, ownerId: input.ownerId, shareWithSupplier: input.shareWithSupplier, usedAtSiteIds: usedAt });
      if (d.reviewMonths !== input.reviewMonths && d.nextReviewDate) d.nextReviewDate = addMonths(d.nextReviewDate, input.reviewMonths - d.reviewMonths);
      d.reviewMonths = input.reviewMonths;
      touch(d);
      ctx.audit('Document', d.id, 'Changed', `Document ${d.number} changed.`, { siteId: d.siteId });
      if (sharedBefore !== d.shareWithSupplier)
        ctx.audit('Document', d.id, d.shareWithSupplier ? 'Shared with suppliers' : 'Sharing withdrawn', d.shareWithSupplier ? `Document ${d.number} is shared with suppliers (current approved revision only).` : `Document ${d.number} is no longer shared with suppliers.`, { siteId: d.siteId });
      if (sitesBefore !== usedAt.join('|')) {
        const codes = usedAt.map((s) => db.sites.find((x) => x.id === s)?.code ?? '');
        ctx.audit('Document', d.id, 'Sites changed', `Document ${d.number} is also used at: ${codes.length ? codes.join(', ') : 'no other site'}.`, { siteId: d.siteId });
      }
      return toDto(db, d, u);
    },
    retireDocument: async (id, input) => {
      const u = library();
      const d = find(id, u);
      forbid(canManage(d, u) && !d.retiredAt, 'Only a QC manager of the site or an administrator retires this document.');
      checkVersion(d, input.version);
      if ((input.reason ?? '').length > 1000) invalid('reason', 'The reason can be at most 1000 characters.');
      d.retiredAt = nowIso();
      d.retiredReason = input.reason?.trim() || null;
      touch(d);
      ctx.audit('Document', d.id, 'Retired', `Document ${d.number} retired${d.retiredReason ? ': ' + d.retiredReason : '.'} Inspectors no longer see it; every revision is kept.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    recordDocumentReview: async (id, comment) => {
      const u = library();
      const d = find(id, u);
      forbid((canManage(d, u) || d.ownerId === u.id) && !d.retiredAt, 'Only the owner, a QC manager of the site or an administrator records the review.');
      d.nextReviewDate = addMonths(todayStr(), d.reviewMonths);
      touch(d);
      ctx.audit('Document', d.id, 'Reviewed', `Periodic review of ${d.number} recorded; next review ${d.nextReviewDate}${comment?.trim() ? ': ' + comment.trim() : '.'}`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    linkDocument: async (id, input) => {
      const u = library();
      const d = find(id, u);
      forbid(canManage(d, u) && !d.retiredAt, 'Only a QC manager of the site or an administrator links this document.');
      const l = newLink(d, input);
      const existing = db.docs.links.find((x) => x.documentId === d.id && x.target === l.target && x.targetId === l.targetId);
      const label = targetLabel(db, l.target, l.targetId);
      if (!existing) {
        db.docs.links.push(l);
        ctx.audit('Document', d.id, l.hidden ? 'Hidden on item' : 'Linked', `${l.hidden ? 'Hidden on' : 'Linked to'} ${targetName(l.target)} ${label}${typesText(l)}.`, { siteId: d.siteId });
      } else {
        existing.inspectionTypeIds = l.inspectionTypeIds;
        existing.hidden = l.hidden;
        ctx.audit('Document', d.id, 'Link changed', `Link to ${targetName(l.target)} ${label} changed${typesText(l)}.`, { siteId: d.siteId });
      }
      return toDto(db, d, u);
    },
    unlinkDocument: async (id, linkId) => {
      const u = library();
      const d = find(id, u);
      forbid(canManage(d, u), 'Only a QC manager of the site or an administrator unlinks this document.');
      const l = db.docs.links.find((x) => x.id === linkId && x.documentId === d.id) ?? fail(404, 'Not found', 'The link was not found.');
      db.docs.links = db.docs.links.filter((x) => x !== l);
      ctx.audit('Document', d.id, 'Unlinked', `Unlinked from ${targetName(l.target)} ${targetLabel(db, l.target, l.targetId)}.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    readDocument: async (id, input) => {
      const u = internal();
      promoteDocuments(db);
      const d = find(id, u);
      const revisions = revisionsOf(db, d.id);
      const r = revisions.find((x) => x.id === input.revisionId) ?? fail(404, 'Not found', 'The revision was not found.');
      const inspection = input.inspectionId ? db.inspections.find((i) => i.id === input.inspectionId && i.inspectorId === u.id) : undefined;
      const recorded = !!inspection && db.docs.inspectionDocs.some((x) => x.inspectionId === inspection.id && x.revisionId === r.id);
      forbid(r.id === currentOf(revisions)?.id || recorded, 'Only the current approved revision can be confirmed.');
      const existing = db.docs.reads.find((x) => x.revisionId === r.id && x.userId === u.id);
      if (existing) return { readAt: existing.readAt };
      const readAt = nowIso();
      db.docs.reads.push({ id: newId(), documentId: d.id, revisionId: r.id, userId: u.id, readAt, inspectionId: input.inspectionId ?? null });
      const number = input.inspectionId ? db.inspections.find((i) => i.id === input.inspectionId)?.number : undefined;
      ctx.audit('Document', d.id, 'Read', `${u.name} confirmed reading ${d.number} Rev ${r.revision}${number ? ' on ' + number : ''}.`, { siteId: d.siteId });
      if (number && input.inspectionId) ctx.audit('Inspection', input.inspectionId, 'Instruction read', `${u.name} confirmed reading ${d.number} Rev ${r.revision}.`);
      return { readAt };
    },
    remindDocumentReaders: async (id) => {
      const u = library();
      const d = find(id, u);
      forbid(canManage(d, u) && !d.retiredAt, 'Only a QC manager of the site or an administrator sends reminders.');
      const dto = toDto(db, d, u);
      const waiting = dto.readers.filter((r) => !r.read).map((r) => r.userId);
      const current = db.docs.revisions.find((r) => r.id === dto.currentRevisionId);
      if (!waiting.length || !current) fail(409, 'Conflict', 'Every reader has confirmed the current revision.');
      notifyRead(db, d, current, waiting, u, true);
      ctx.audit('Document', d.id, 'Readers reminded', `${waiting.length} reader(s) reminded to read ${d.number} Rev ${current.revision}.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    exportDocumentReaders: async (id) => {
      const u = library();
      const d = find(id, u);
      const dto = toDto(db, d, u);
      const current = dto.revisions.find((r) => r.id === dto.currentRevisionId);
      const text = csv(
        ['Document', 'Revision', 'Name', 'Sites', 'Read', 'Read at (UTC)', 'Read revision'],
        dto.readers.map((r) => [d.number, current?.revision, r.name, r.siteCodes, r.read ? 'Yes' : 'No', csvTime(r.readAt), r.readRevision]),
      );
      return { blob: new Blob([text], { type: 'text/csv;charset=utf-8' }), fileName: `document-readers-${todayStr()}.csv` };
    },
    newDocumentRevision: async (id, input) => {
      const u = library();
      const d = find(id, u);
      forbid(canManage(d, u) && !d.retiredAt, 'Only a QC manager of the site or an administrator uploads new versions.');
      const revisions = revisionsOf(db, d.id);
      const open = pendingOf(revisions);
      if (open) fail(409, 'Conflict', `Revision ${open.revision} is still ${open.status === 'InReview' ? 'in review' : open.status === 'Draft' ? 'a draft' : 'waiting for its effective date'}. Finish or delete it first.`);
      const last = [...revisions].sort((a, b) => b.sequence - a.sequence)[0];
      const label = input.revision?.trim() || nextLetter(last?.revision);
      if (!label) invalid('revision', 'Give the revision (the previous one is not a letter).');
      if (label.length > 16) invalid('revision', 'The revision can be at most 16 characters.');
      if (revisions.some((r) => r.revision.toLowerCase() === label.toLowerCase())) invalid('revision', 'This revision already exists.');
      checkRevisionInput(input);
      db.docs.revisions.push(newRevision(d.id, label, (last?.sequence ?? 0) + 1, u.id, input));
      touch(d);
      ctx.audit('Document', d.id, 'Revision started', `Revision ${label} of ${d.number} started as a draft.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    updateDocumentRevision: async (id, revisionId, input) => {
      const { u, d, r } = draft(id, revisionId);
      const label = input.revision?.trim() || r.revision;
      if (label.length > 16) invalid('revision', 'The revision can be at most 16 characters.');
      if (revisionsOf(db, d.id).some((x) => x.id !== r.id && x.revision === label)) invalid('revision', 'This revision already exists.');
      checkRevisionInput(input);
      Object.assign(r, { revision: label, changeKind: input.changeKind ?? 'Content', changeNote: (input.changeNote ?? '').trim(), plannedEffective: input.plannedEffective ?? null, returnComment: r.returnComment });
      touch(d);
      ctx.audit('Document', d.id, 'Draft changed', `Draft revision ${r.revision} of ${d.number}: ${r.changeKind === 'Content' ? 'content change' : 'correction'}, effective ${r.plannedEffective ?? 'when approved'}.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    deleteDocumentDraft: async (id, revisionId) => {
      const u = library();
      const d = find(id, u);
      forbid(canManage(d, u), 'Only a QC manager of the site or an administrator deletes drafts.');
      const r = revision(d, revisionId);
      forbid(r.status === 'Draft', 'Only a draft revision can be deleted. Approved and superseded revisions are kept.');
      const files = db.docs.files.filter((f) => f.revisionId === r.id);
      db.docs.files = db.docs.files.filter((f) => f.revisionId !== r.id);
      db.docs.revisions = db.docs.revisions.filter((x) => x.id !== r.id);
      if (revisionsOf(db, d.id).length === 0) {
        db.docs.documents = db.docs.documents.filter((x) => x.id !== d.id);
        db.docs.links = db.docs.links.filter((l) => l.documentId !== d.id);
        ctx.audit('Document', d.id, 'Deleted', `Document ${d.number} "${d.title}" deleted with its only draft (revision ${r.revision}).`, { siteId: d.siteId });
        return null;
      }
      touch(d);
      ctx.audit('Document', d.id, 'Draft deleted', `Draft revision ${r.revision} of ${d.number} deleted with ${files.length} file(s).`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    uploadDocumentFile: async (id, revisionId, file, language) => {
      const { u, d, r } = draft(id, revisionId);
      const lang = (language || 'en').toLowerCase() as DocumentLanguage;
      if (!LANGUAGES.includes(lang)) invalid('language', 'Choose English, Danish, Polish, Italian or Chinese.');
      const max = db.general.maxUploadMb;
      if (!file.size) invalid('file', 'The file is empty.');
      if (file.size > max * 1024 * 1024) invalid('file', `The file is too large (at most ${max} MB).`);
      const type = await sniffDocument(file);
      if (!type) invalid('file', ACCEPTED_FILES);
      const name = fileName(d.number, r.revision, lang, type);
      const dataUrl = await readDataUrl(new Blob([file], { type: CONTENT_TYPES[type] }));
      const old = db.docs.files.find((f) => f.revisionId === r.id && f.language === lang);
      db.docs.files = db.docs.files.filter((f) => f !== old);
      db.docs.files.push({ id: newId(), revisionId: r.id, language: lang, fileName: name, contentType: CONTENT_TYPES[type], fileType: type, size: file.size, uploadedAt: nowIso(), dataUrl });
      if (lang === 'en') r.pageCount = type === 'pdf' ? pdfPages(atob(dataUrl.split(',')[1] ?? '')) : type === 'jpg' || type === 'png' || type === 'heic' ? 1 : null;
      touch(d);
      ctx.audit('Document', d.id, 'File uploaded', `${name} (${type.toUpperCase()}, ${sizeText(file.size)}) ${old ? 'replaced on' : 'added to'} revision ${r.revision}.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    deleteDocumentFile: async (id, revisionId, fileId) => {
      const { u, d, r } = draft(id, revisionId);
      const f = db.docs.files.find((x) => x.id === fileId && x.revisionId === r.id) ?? fail(404, 'Not found', 'The file was not found.');
      db.docs.files = db.docs.files.filter((x) => x !== f);
      if (f.language === 'en') r.pageCount = null;
      touch(d);
      ctx.audit('Document', d.id, 'File removed', `${f.fileName} removed from draft revision ${r.revision}.`, { siteId: d.siteId });
      return toDto(db, d, u);
    },
    submitDocumentRevision: async (id, revisionId) => {
      const { u, d, r } = draft(id, revisionId);
      if (!db.docs.files.some((f) => f.revisionId === r.id && f.language === 'en')) invalid('file', 'Upload the English master file first.');
      if (r.changeNote.trim().length < 3) invalid('changeNote', 'Write a change note: it is shown to inspectors when they are asked to read the document.');
      if (r.plannedEffective && r.plannedEffective < todayStr()) invalid('plannedEffective', 'The effective date cannot be in the past.');
      r.status = 'InReview';
      r.submittedAt = nowIso();
      r.returnComment = null;
      for (const a of db.docs.approvals.filter((x) => x.revisionId === r.id)) a.superseded = true;
      touch(d);
      ctx.audit('Document', d.id, 'Sent for approval', `Revision ${r.revision} of ${d.number} sent for approval: ${r.changeNote}`, { siteId: d.siteId });
      notifyFlow(db, 'DocumentApproval', approverIds(db, d, r.createdById), u, link(d), (l) => translate(l, 'doc.notify.approval', { number: d.number, rev: r.revision }), (l) =>
        translate(l, 'doc.notify.approvalText', { name: u.name, rev: r.revision, title: d.title }),
      );
      return toDto(db, d, u);
    },
    approveDocumentRevision: async (id, revisionId, comment) => {
      const u = library();
      const d = find(id, u);
      const r = revision(d, revisionId);
      if (r.status === 'InReview' && r.createdById === u.id) fail(403, 'Forbidden', 'You cannot approve your own upload. Another QC manager of the site or an administrator approves it.');
      forbid(canApprove(d, r, u), 'Only a QC manager of the site or an administrator approves a revision in review.');
      if ((comment ?? '').length > 2000) invalid('comment', 'The comment can be at most 2000 characters.');
      const now = nowIso();
      r.status = 'Approved';
      r.approvedAt = now;
      r.approvedById = u.id;
      r.effectiveAt = r.plannedEffective && r.plannedEffective > todayStr() ? `${r.plannedEffective}T00:00:00.000Z` : now;
      db.docs.approvals.push({ revisionId: r.id, userId: u.id, decision: 'Approved', at: now, comment: comment?.trim() || null, superseded: false });
      touch(d);
      const later = time(r.effectiveAt) > Date.now();
      ctx.audit('Document', d.id, 'Approved', `Revision ${r.revision} of ${d.number} approved${later ? `, effective ${r.effectiveAt.slice(0, 10)}` : ''}${comment?.trim() ? ': ' + comment.trim() : '.'}`, { siteId: d.siteId });
      notifyFlow(db, 'DocumentDecided', [r.createdById, d.ownerId], u, link(d), (l) => translate(l, 'doc.notify.approved', { number: d.number, rev: r.revision }), (l) => translate(l, 'doc.notify.approvedText', { name: u.name, rev: r.revision, title: d.title }));
      if (!later) bringIntoForce(db, d, r, u);
      return toDto(db, d, u);
    },
    returnDocumentRevision: async (id, revisionId, comment) => {
      const u = library();
      const d = find(id, u);
      const r = revision(d, revisionId);
      forbid(r.status === 'InReview' && canManage(d, u), 'Only a QC manager of the site or an administrator sends a revision in review back.');
      if (!comment?.trim()) invalid('comment', 'Comment is required.');
      r.status = 'Draft';
      r.returnComment = comment.trim();
      r.submittedAt = null;
      db.docs.approvals.push({ revisionId: r.id, userId: u.id, decision: 'Returned', at: nowIso(), comment: r.returnComment, superseded: false });
      touch(d);
      ctx.audit('Document', d.id, 'Sent back', `Revision ${r.revision} of ${d.number} sent back to draft: ${r.returnComment}`, { siteId: d.siteId });
      notifyFlow(db, 'DocumentDecided', [r.createdById], u, link(d), (l) => translate(l, 'doc.notify.returned', { number: d.number, rev: r.revision }), (l) => `${translate(l, 'doc.notify.returnedText', { name: u.name, rev: r.revision, title: d.title })}\n${r.returnComment}`);
      return toDto(db, d, u);
    },
    getSupplierDocuments: async () => {
      const u = ctx.user();
      forbid(u.isExternal, 'This is for supplier users only.');
      return sharedCurrent(db)
        .sort((a, b) => (a.d.number < b.d.number ? -1 : 1))
        .map(({ d, r }): SupplierDocument => {
          const files = filesOf(db, r.id);
          return {
            id: d.id,
            number: d.number,
            title: d.title,
            kind: d.kind,
            revisionId: r.id,
            revision: r.revision,
            effectiveAt: r.effectiveAt,
            fileType: (files.find((f) => f.language === 'en') ?? files[0])?.fileType ?? null,
            languages: files.map((f) => f.language),
            linkedTo: db.docs.links.filter((l) => l.documentId === d.id && !l.hidden).map((l) => targetLabel(db, l.target, l.targetId)),
          };
        });
    },
  };
}

function newRevision(documentId: Id, revision: string, sequence: number, by: Id, input: RevisionInput): MockRevision {
  return {
    id: newId(),
    documentId,
    revision,
    sequence,
    status: 'Draft',
    changeKind: input.changeKind ?? 'Content',
    changeNote: (input.changeNote ?? '').trim(),
    plannedEffective: input.plannedEffective ?? null,
    effectiveAt: null,
    inForce: false,
    supersededAt: null,
    pageCount: null,
    createdAt: nowIso(),
    createdById: by,
    submittedAt: null,
    approvedAt: null,
    approvedById: null,
    returnComment: null,
  };
}

// ----- Demo data (like Seed/DocumentSeed.cs) -----

export function seedDocumentsDemo(db: MockDb): void {
  if (db.docs.documents.length) return;
  const byName = (n: string) => db.users.find((u) => u.name === n)?.id;
  const mette = byName('Mette Holm');
  const jonas = byName('Jonas Berg');
  const freja = byName('Freja Lund');
  const anna = byName('Anna Kowalska');
  const piotr = byName('Piotr Nowak');
  const giulia = byName('Giulia Rossi');
  const sara = byName('Sara Dahl');
  const liWei = byName('Li Wei');
  if (!mette || !jonas || !freja || !anna || !piotr || !giulia || !sara || !liWei) return;
  const site = (code: string) => db.sites.find((s) => s.code === code)!.id;
  const nowMs = Date.now();
  const ago = (days: number) => new Date(nowMs - days * 86_400_000).toISOString();
  const counters: Record<string, number> = {};
  const auditAt = (d: MockDocument, user: Id, at: string, action: string, text: string) =>
    db.audit.push({ id: newId(), at, userId: user, userName: nameOf(db, user), entityType: 'Document', entityId: d.id, siteId: d.siteId, action, text: `${text} (demo data)`, changes: [] });

  const doc = (code: string, title: string, kind: DocumentKind, owner: Id, share = false, usedAt: Id[] = []): MockDocument => {
    counters[code] = (counters[code] ?? 0) + 1;
    const d: MockDocument = {
      id: newId(),
      number: `DOC-${code}-${String(counters[code]).padStart(4, '0')}`,
      title,
      kind,
      siteId: code === 'GR' ? null : site(code),
      usedAtSiteIds: usedAt,
      ownerId: owner,
      shareWithSupplier: share,
      reviewMonths: REVIEW_MONTHS,
      nextReviewDate: null,
      retiredAt: null,
      retiredReason: null,
      createdAt: ago(400),
      createdById: owner,
      version: newId(),
    };
    db.docs.documents.push(d);
    auditAt(d, owner, d.createdAt, 'Created', `Document ${d.number} "${title}" created`);
    return d;
  };
  const rev = (
    d: MockDocument,
    label: string,
    seq: number,
    status: RevisionStatus,
    by: Id,
    uploadedDaysAgo: number,
    effectiveDaysAgo: number | null,
    note: string,
    file: { pdf: string[][] } | 'png',
    approvedBy: Id | null = null,
    opts: { superseded?: number; polish?: boolean } = {},
  ): MockRevision => {
    const created = ago(uploadedDaysAgo);
    const r: MockRevision = {
      ...newRevision(d.id, label, seq, by, { changeKind: 'Content', changeNote: note }),
      status,
      createdAt: created,
      submittedAt: status === 'Draft' ? null : new Date(Date.parse(created) + 2 * 3_600_000).toISOString(),
      approvedAt: effectiveDaysAgo !== null ? ago(effectiveDaysAgo + 3) : null,
      approvedById: effectiveDaysAgo !== null ? approvedBy : null,
      effectiveAt: effectiveDaysAgo !== null ? ago(effectiveDaysAgo) : null,
      inForce: effectiveDaysAgo !== null,
      supersededAt: opts.superseded !== undefined ? ago(opts.superseded) : null,
    };
    const made = file === 'png' ? { ...demoPng(160, 105, [120, 160, 200]), pages: 1 } : demoPdf(`${d.number} Rev ${label}`, file.pdf);
    r.pageCount = made.pages;
    db.docs.revisions.push(r);
    for (const lang of opts.polish ? (['en', 'pl'] as const) : (['en'] as const)) {
      const type: DocumentFileType = file === 'png' ? 'png' : 'pdf';
      db.docs.files.push({ id: newId(), revisionId: r.id, language: lang, fileName: fileName(d.number, label, lang, type), contentType: CONTENT_TYPES[type], fileType: type, size: made.size, uploadedAt: created, dataUrl: made.dataUrl });
    }
    if (r.approvedById && r.approvedAt) {
      db.docs.approvals.push({ revisionId: r.id, userId: r.approvedById, decision: 'Approved', at: r.approvedAt, comment: null, superseded: false });
      auditAt(d, r.approvedById, r.approvedAt, 'Approved', `Revision ${label} of ${d.number} approved`);
      auditAt(d, r.approvedById, r.effectiveAt!, 'Effective', `Revision ${label} of ${d.number} is effective`);
    }
    if (status === 'InReview') auditAt(d, by, r.submittedAt!, 'Sent for approval', `Revision ${label} of ${d.number} sent for approval: ${note}`);
    return r;
  };
  const linkTo = (d: MockDocument, target: DocumentTarget, id: Id | undefined, types: Id[] = []) => {
    if (id) db.docs.links.push({ id: newId(), documentId: d.id, target, targetId: id, inspectionTypeIds: types, hidden: false });
  };
  const read = (d: MockDocument, r: MockRevision, user: Id, daysAgo: number) =>
    db.docs.reads.push({ id: newId(), documentId: d.id, revisionId: r.id, userId: user, readAt: ago(daysAgo), inspectionId: null });
  const review = (d: MockDocument, r: MockRevision) => {
    d.nextReviewDate = addMonths(r.effectiveAt!.slice(0, 10), REVIEW_MONTHS);
  };

  // 1. Die-cut gaskets (Poland, also used in Denmark): Rev C in force, Rev D waiting for Anna's approval.
  const gaskets = doc('PL', 'Visual and dimensional check of die-cut gaskets', 'WorkInstruction', anna, false, [site('DK')]);
  const gp = [
    ['Scope: die-cut gaskets, in-line and final inspection.', 'Tools: caliper, go/no-go template GT-07.'],
    ['Thickness 3.00 mm +/- 0.20 mm.', 'Measure at four points, 10 mm from the edge.'],
    ['Hole position: go/no-go template GT-07.', 'Reject when the pin does not pass freely.'],
    ['Edge burrs: compare with the photos below.', 'Acceptable: burr below 0.3 mm.'],
    ['Packing: 500 pieces per bag, label outside.'],
    ['Records: enter results in the checklist.'],
  ];
  rev(gaskets, 'A', 1, 'Superseded', piotr, 380, 375, 'First issue, from paper instruction PL-QC-31.', { pdf: gp.slice(0, 4) }, anna, { superseded: 265 });
  const gB = rev(gaskets, 'B', 2, 'Superseded', anna, 270, 265, 'Sampling moved to the checklist (AQL); removed paper form.', { pdf: gp.slice(0, 5) }, mette, { superseded: 47 });
  const gC = rev(gaskets, 'C', 3, 'Approved', anna, 54, 47, 'Added 5 photos of acceptable and rejectable edge burrs; hole position now checked with go/no-go template GT-07 instead of caliper.', { pdf: gp }, mette, { polish: true });
  const gpD = gp.map((p, i) => (i === 1 ? ['Thickness 3.00 mm +/- 0.15 mm (customer drawing rev 5).', 'Measure at four points, 10 mm from the edge.'] : p));
  gpD.splice(4, 0, ['Adhesive liner: lift the liner at a corner.', 'Reject when the liner tears.']);
  rev(gaskets, 'D', 4, 'InReview', sara, 4, null, 'Thickness tolerance changed to +/-0.15 mm (customer drawing rev 5); new section on adhesive liner check.', { pdf: gpD }, null, { polish: true });
  review(gaskets, gC);
  linkTo(gaskets, 'ProductType', PRODUCT_TYPE_IDS.GASKET, [TYPE_IDS.InLine, TYPE_IDS.Final]);
  read(gaskets, gC, piotr, 46);
  read(gaskets, gB, jonas, 200);
  read(gaskets, gC, jonas, 44);
  read(gaskets, gC, mette, 45);

  // 2. Extruded profiles (Denmark): Rev D in force; "How to check" from the final checklist.
  const profiles = doc('DK', 'Final inspection of extruded profiles: width, height, shape', 'WorkInstruction', mette);
  const pD = rev(profiles, 'D', 1, 'Approved', mette, 95, 89, 'Width and height measured at three points per sample; shape compared with the master drawing.', {
    pdf: [['Scope: extruded EPDM and silicone profiles, final inspection.'], ['Width: measure with the caliper at 3 points per sample.', 'Limits come from the product type specification.'], ['Height: as width, at the same 3 points.'], ['Shape: lay the profile on the master drawing 1:1.']],
  }, sara);
  review(profiles, pD);
  linkTo(profiles, 'ProductType', PRODUCT_TYPE_IDS.PROFILE, [TYPE_IDS.Final]);
  read(profiles, pD, jonas, 88);
  read(profiles, pD, mette, 89);
  read(profiles, pD, freja, 80);

  // 3. Foam roll checks (group, shared with suppliers): Rev C effective five days ago; the inspectors are asked to read it again.
  const foam = doc('GR', 'Incoming goods: foam roll checks (core, width, adhesion)', 'WorkInstruction', sara, true);
  const fp = [['Scope: foam tape rolls at incoming goods, all sites.'], ['Roll width: measure 3 rolls per lot, 10 cm from the end.'], ['Core damage: compare with the photo of acceptable core damage.'], ['Peel adhesion: test 3 rolls per lot (90 deg peel).']];
  const fB = rev(foam, 'B', 1, 'Superseded', sara, 300, 296, 'Roll width measured on 3 rolls; core check added.', { pdf: fp.slice(0, 3) }, sara, { superseded: 5 });
  const fC = rev(foam, 'C', 2, 'Approved', sara, 9, 5, 'Peel adhesion now on 3 rolls per lot instead of 1; new photo of acceptable core damage (page 3).', { pdf: fp }, mette);
  review(foam, fC);
  linkTo(foam, 'InspectionType', TYPE_IDS.Incoming);
  linkTo(foam, 'ProductType', PRODUCT_TYPE_IDS.TAPE, [TYPE_IDS.Incoming]);
  read(foam, fB, jonas, 290);
  read(foam, fB, piotr, 280);
  read(foam, fC, mette, 4);

  // 4. Photo guide (Italy): a PNG.
  const guide = doc('IT', 'Photo guide: membrane surface defects (accept / reject)', 'PhotoGuide', giulia);
  review(guide, rev(guide, 'A', 1, 'Approved', giulia, 185, 180, 'First issue.', 'png', sara));
  linkTo(guide, 'ProductType', PRODUCT_TYPE_IDS.MEMBRANE);

  // 5. Drawing on one item (Poland): read not required.
  const drawing = doc('PL', 'Drawing 30-1108 die-cut EPDM gasket 120x80 mm', 'Drawing', anna);
  review(drawing, rev(drawing, '5', 1, 'Approved', anna, 110, 102, 'Customer drawing revision 5.', { pdf: [['Die-cut EPDM gasket 120 x 80 mm, 4 holes.']] }, sara));
  linkTo(drawing, 'Item', db.items.find((i) => i.number === '30-1108')?.id);

  // 6. Packing and labelling (Denmark): the periodic review is due in twelve days.
  const packing = doc('DK', 'Packing and labelling before dispatch', 'WorkInstruction', mette);
  const packB = rev(packing, 'B', 1, 'Approved', mette, 720, 718, 'Labels with batch number and date.', { pdf: [['Pack per customer specification.'], ['Label: item, batch, date, quantity.'], ['Photo of the pallet before dispatch.']] }, sara);
  packing.nextReviewDate = addDays(todayStr(), 12);
  linkTo(packing, 'InspectionType', TYPE_IDS.Outgoing);
  read(packing, packB, jonas, 700);
  read(packing, packB, mette, 715);
  read(packing, packB, freja, 690);

  // 7. Peel adhesion (China): a draft.
  const peel = doc('CN', 'Peel adhesion test on foam tape (90 deg)', 'WorkInstruction', liWei);
  rev(peel, 'A', 1, 'Draft', liWei, 2, null, '', { pdf: [['Draft: peel test set-up.']] });
  linkTo(peel, 'ProductType', PRODUCT_TYPE_IDS.TAPE, [TYPE_IDS.InLine]);

  // 8. Membrane thickness (Italy): first issue in review (Giulia uploaded it).
  const thickness = doc('IT', 'Thickness and grammage of breathable membranes', 'WorkInstruction', giulia);
  rev(thickness, 'A', 1, 'InReview', giulia, 3, null, 'First issue: thickness at 5 points, grammage on a 100 cm2 sample.', { pdf: [['Thickness: 5 points across the width.'], ['Grammage: 100 cm2 sample, scale 0.01 g.']] });
  linkTo(thickness, 'ProductType', PRODUCT_TYPE_IDS.MEMBRANE, [TYPE_IDS.Final]);

  // 9. Retired (group): replaced by the Danish profile instruction.
  const hardness = doc('GR', 'Hardness measurement Shore A on extruded profiles', 'WorkInstruction', sara);
  review(hardness, rev(hardness, 'B', 1, 'Approved', sara, 500, 495, 'Durometer calibration check added.', { pdf: [['Shore A: 3 readings, 1 s dwell.']] }, mette));
  hardness.retiredAt = pD.effectiveAt;
  hardness.retiredReason = 'Replaced by DOC-DK-0001.';
  auditAt(hardness, sara, pD.effectiveAt!, 'Retired', 'Document DOC-GR-0002 retired: replaced by DOC-DK-0001');

  db.docs.sequences = { ...counters };
  db.audit.sort((a, b) => b.at.localeCompare(a.at));

  // "How to check" page links in the demo checklists.
  for (const t of db.templates.filter((x) => x.status === 'Published')) {
    for (const item of t.content.sections.flatMap((s) => s.items)) {
      if (item.id === 'width' && t.inspectionTypeIds.includes(TYPE_IDS.Final)) item.howToCheck = { documentId: profiles.id, page: 2 };
      else if (item.id === 'packaging' && t.inspectionTypeIds.includes(TYPE_IDS.Incoming)) item.howToCheck = { documentId: foam.id, page: 3 };
    }
  }
}
