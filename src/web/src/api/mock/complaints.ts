// Release 4 (P18): customer complaints in the mock, with the same rules as ComplaintService.
import type { Api } from '../api';
import type { AttachmentKind, Complaint, ComplaintAttachment, ComplaintListItem, ComplaintPermissions, ComplaintQuery, ComplaintStatus, Id, LanguageCode, LinkedRecord, Severity } from '../types';
import { SEVERITIES } from '../types';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { addDays, capasApi, todayIso } from './capas';
import { flowApi, linkedInspection, notifyFlow } from './flow';
import { toDataUrl } from './media';
import { matchCustomer } from './customers';

/** Round 3, batch B: an attached file with its content as a data URL. */
export interface MockComplaintAttachment extends Omit<ComplaintAttachment, 'uploadedByName'> {
  uploadedById: Id;
  dataUrl: string;
}

export interface MockComplaint {
  id: Id;
  number: string;
  siteId: Id;
  /** Round 3, batch B: the customer of the customer list; null when not linked. */
  customerId: Id | null;
  customerNo: string | null;
  customerName: string;
  customerReference: string | null;
  receivedOn: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  lotNo: string;
  quantity: number | null;
  unit: string;
  defectTypeId: Id | null;
  supplierId: Id | null;
  description: string;
  severity: Severity;
  status: ComplaintStatus;
  ownerId: Id;
  responseDue: string;
  justified: boolean | null;
  response: string | null;
  respondedAt: string | null;
  closureComment: string | null;
  closedAt: string | null;
  closedById: Id | null;
  ncrId: Id | null;
  capaId: Id | null;
  inspectionIds: Id[];
  attachments: MockComplaintAttachment[];
  createdAt: string;
  createdById: Id;
  updatedAt: string;
  version: Id;
}

export const MAX_COMPLAINT_ATTACHMENTS = 50;

/** What a complaint accepts (AttachmentFileTypes): by extension, with a content check for text. */
const FILE_TYPES: Record<string, { kind: AttachmentKind; contentType: string; inline: boolean }> = {
  pdf: { kind: 'pdf', contentType: 'application/pdf', inline: true },
  jpg: { kind: 'image', contentType: 'image/jpeg', inline: true },
  jpeg: { kind: 'image', contentType: 'image/jpeg', inline: true },
  png: { kind: 'image', contentType: 'image/png', inline: true },
  webp: { kind: 'image', contentType: 'image/webp', inline: true },
  gif: { kind: 'image', contentType: 'image/gif', inline: true },
  heic: { kind: 'image', contentType: 'image/heic', inline: false },
  docx: { kind: 'word', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', inline: false },
  doc: { kind: 'word', contentType: 'application/msword', inline: false },
  xlsx: { kind: 'excel', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', inline: false },
  xls: { kind: 'excel', contentType: 'application/vnd.ms-excel', inline: false },
  pptx: { kind: 'powerpoint', contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', inline: false },
  ppt: { kind: 'powerpoint', contentType: 'application/vnd.ms-powerpoint', inline: false },
  msg: { kind: 'email', contentType: 'application/vnd.ms-outlook', inline: false },
  eml: { kind: 'email', contentType: 'message/rfc822', inline: false },
  txt: { kind: 'text', contentType: 'text/plain', inline: false },
  csv: { kind: 'text', contentType: 'text/csv', inline: false },
};
export const ACCEPTED_FILES = 'Attach a PDF, an image (JPEG, PNG, WebP, GIF, HEIC), an Office document (Word, Excel, PowerPoint), an e-mail (.eml, .msg) or a text file (.txt, .csv).';

/** The file name to keep: no folders or control characters, at most 200 characters. */
const cleanName = (fileName: string) => {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f:*?"<>|]/g, '_').trim().replace(/^\.+|\.+$/g, '');
  return clean.slice(0, 200) || 'file';
};
export const DEFAULT_RESPONSE_DAYS = 14;

// ----- Rules (ComplaintService) -----

export const canCreateComplaint = (u: MockUser) => !u.isExternal && u.roles.some((r) => r === 'Inspector' || r === 'ProductionUser' || r === 'QcManager' || r === 'Admin');
const isManager = (c: MockComplaint, u: MockUser) => canSeeSite(u, c.siteId) && (u.roles.includes('QcManager') || u.roles.includes('Admin'));
const isOwner = (c: MockComplaint, u: MockUser) => c.ownerId === u.id;
const open = (c: MockComplaint) => c.status === 'Open' || c.status === 'Investigating';

export function complaintPermissions(c: MockComplaint, u: MockUser): ComplaintPermissions {
  const canLink = c.status !== 'Closed' && canSeeSite(u, c.siteId) && (isManager(c, u) || isOwner(c, u) || c.createdById === u.id);
  return {
    canEdit: open(c) && canSeeSite(u, c.siteId) && (isManager(c, u) || isOwner(c, u) || c.createdById === u.id),
    canAssign: c.status !== 'Closed' && (isManager(c, u) || (isOwner(c, u) && canSeeSite(u, c.siteId))),
    canStart: c.status === 'Open' && (isManager(c, u) || isOwner(c, u)),
    canRespond: open(c) && (isManager(c, u) || isOwner(c, u)),
    canClose: c.status === 'Responded' && isManager(c, u),
    canReopen: (c.status === 'Responded' || c.status === 'Closed') && isManager(c, u),
    canLink,
    canDeleteAttachments: open(c) && canSeeSite(u, c.siteId) && (isManager(c, u) || isOwner(c, u) || c.createdById === u.id),
    canRaiseCapa: isManager(c, u) && !c.capaId && c.status !== 'Closed',
  };
}

export const complaintOverdue = (c: MockComplaint, today: string = todayIso()) => open(c) && c.responseDue < today;

const linkedOf = (db: MockDb, kind: 'ncr' | 'capa', id: Id | null): LinkedRecord | null => {
  if (!id) return null;
  if (kind === 'capa') {
    const c = db.capas.find((x) => x.id === id);
    return c ? { id: c.id, number: c.number, status: c.status, defectId: c.defectId } : null;
  }
  const n = db.flow.ncrs.find((x) => x.id === id);
  return n ? { id: n.id, number: n.number, status: n.status, defectId: n.defectId } : null;
};

export function toComplaintDto(db: MockDb, c: MockComplaint, u: MockUser, today: string = todayIso()): Complaint {
  const name = (id: Id | null) => db.users.find((x) => x.id === id)?.name ?? '';
  const { inspectionIds, attachments, createdById, closedById, ncrId, capaId, updatedAt: _u, ...rest } = c;
  void _u;
  return {
    ...rest,
    siteCode: db.sites.find((s) => s.id === c.siteId)?.code ?? '',
    supplierName: db.suppliers.find((s) => s.id === c.supplierId)?.name ?? null,
    ownerName: name(c.ownerId),
    overdue: complaintOverdue(c, today),
    closedByName: closedById ? name(closedById) : null,
    ncr: linkedOf(db, 'ncr', ncrId),
    capa: linkedOf(db, 'capa', capaId),
    inspections: inspectionIds.flatMap((id) => {
      const i = db.inspections.find((x) => x.id === id);
      return i ? [linkedInspection(i)] : [];
    }),
    attachments: attachments.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      contentType: a.contentType,
      kind: a.kind,
      size: a.size,
      previewable: a.previewable,
      caption: a.caption,
      uploadedAt: a.uploadedAt,
      uploadedByName: name(a.uploadedById),
    })),
    createdByName: name(createdById),
    history: db.audit.filter((a) => a.entityType === 'Complaint' && a.entityId === c.id).map((a) => ({ at: a.at, userName: a.userName, action: a.action, text: a.text })),
    can: complaintPermissions(c, u),
  };
}

function toListItem(db: MockDb, c: MockComplaint, today: string): ComplaintListItem {
  return {
    id: c.id,
    number: c.number,
    siteId: c.siteId,
    siteCode: db.sites.find((s) => s.id === c.siteId)?.code ?? '',
    customerId: c.customerId,
    customerNo: c.customerNo,
    customerName: c.customerName,
    customerReference: c.customerReference,
    receivedOn: c.receivedOn,
    orderNo: c.orderNo,
    itemNo: c.itemNo,
    itemName: c.itemName,
    lotNo: c.lotNo,
    defectTypeId: c.defectTypeId,
    supplierName: db.suppliers.find((s) => s.id === c.supplierId)?.name ?? null,
    severity: c.severity,
    status: c.status,
    ownerId: c.ownerId,
    ownerName: db.users.find((x) => x.id === c.ownerId)?.name ?? '',
    responseDue: c.responseDue,
    overdue: complaintOverdue(c, today),
    justified: c.justified,
    attachments: c.attachments.length,
    description: c.description,
    createdAt: c.createdAt,
  };
}

/** Complaints linked to an inspection (the inspection page). */
export function complaintsOfInspection(db: MockDb, inspectionId: Id, u: MockUser): LinkedRecord[] {
  if (u.isExternal) return [];
  return db.complaints.filter((c) => c.inspectionIds.includes(inspectionId)).map((c) => ({ id: c.id, number: c.number, status: c.status, defectId: null }));
}

// ----- Notifications (RecordNotifier) -----

const NEW_TITLE: Record<LanguageCode, string> = { en: 'New customer complaint {0} from {1}', da: 'Ny kundereklamation {0} fra {1}', pl: 'Nowa reklamacja klienta {0} od {1}', it: 'Nuovo reclamo cliente {0} da {1}' };
const NEW_BODY: Record<LanguageCode, string> = {
  en: '{0} logged a customer complaint at your site.',
  da: '{0} har registreret en kundereklamation på dit site.',
  pl: '{0} zarejestrował(a) reklamację klienta w Twoim zakładzie.',
  it: '{0} ha registrato un reclamo cliente nel tuo stabilimento.',
};
const OWNER_TITLE: Record<LanguageCode, string> = {
  en: 'Customer complaint {0} is yours to investigate',
  da: 'Du skal undersøge kundereklamation {0}',
  pl: 'Reklamacja klienta {0} jest do zbadania przez Ciebie',
  it: 'Il reclamo cliente {0} è da analizzare da te',
};
const OWNER_BODY: Record<LanguageCode, string> = {
  en: '{0} made you responsible for the investigation and the answer to the customer.',
  da: '{0} har gjort dig ansvarlig for undersøgelsen og svaret til kunden.',
  pl: '{0} wyznaczył(a) Cię do zbadania sprawy i odpowiedzi klientowi.',
  it: "{0} ti ha reso responsabile dell'analisi e della risposta al cliente.",
};
const fill = (s: string, ...args: string[]) => s.replace(/\{(\d)\}/g, (m, n: string) => args[Number(n)] ?? m);

const siteManagers = (db: MockDb, siteId: Id): Id[] =>
  db.users.filter((x) => x.active && !x.isExternal && x.roles.includes('QcManager') && x.siteIds.includes(siteId)).map((x) => x.id);

function notifyOwner(db: MockDb, c: MockComplaint, actor: MockUser) {
  notifyFlow(db, 'ComplaintAssigned', [c.ownerId], actor, `/complaints/${c.id}`, (lang) => fill(OWNER_TITLE[lang], c.number), (lang) => `${fill(OWNER_BODY[lang], actor.name)} ${c.customerName}, ${c.responseDue}.`);
}

// ----- Endpoints -----

type ComplaintsApi = Pick<
  Api,
  | 'getComplaints'
  | 'exportComplaints'
  | 'getComplaint'
  | 'createComplaint'
  | 'updateComplaint'
  | 'startComplaint'
  | 'respondComplaint'
  | 'closeComplaint'
  | 'reopenComplaint'
  | 'linkComplaint'
  | 'unlinkComplaint'
  | 'raiseComplaintCapa'
  | 'raiseComplaintNcr'
  | 'addComplaintAttachment'
  | 'deleteComplaintAttachment'
>;

const csvCell = (v: string | number | boolean | null | undefined) => {
  const x = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(x) ? `'${x}` : x;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const short = (text: string) => (text.length <= 80 ? text : `${text.slice(0, 77)}...`);

export function complaintsApi(ctx: MockContext): ComplaintsApi {
  const { db } = ctx;
  const internal = () => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'Customer complaints are internal.');
    return u;
  };
  const find = (id: Id, u: MockUser) => {
    const c = db.complaints.find((x) => x.id === id);
    if (!c || !canSeeSite(u, c.siteId)) return fail(404, 'Not found', 'The complaint was not found.');
    return c;
  };
  const forbid = (cond: boolean, message: string) => {
    if (!cond) fail(403, 'Forbidden', message);
  };
  const checkVersion = (c: MockComplaint, version: Id) => {
    if (version !== c.version) fail(409, 'Conflict', 'Someone else changed this complaint. Reload to see the latest version.');
  };
  const touch = (c: MockComplaint) => {
    c.updatedAt = nowIso();
    c.version = newId();
  };
  const canOwn = (userId: Id, siteId: Id) => {
    const x = db.users.find((y) => y.id === userId && y.active && !y.isExternal);
    return !!x && (x.roles.includes('Admin') || x.roles.includes('Management') || x.siteIds.includes(siteId));
  };
  const audit = (c: MockComplaint, action: string, text: string) => ctx.audit('Complaint', c.id, action, text, { siteId: c.siteId });

  const filtered = (query: ComplaintQuery, u: MockUser) => {
    const today = todayIso();
    const statuses = (query.status ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const q = query.q?.trim().toLowerCase() ?? '';
    const categoryTypes = query.defectCategoryId ? (db.defectCategories.find((x) => x.id === query.defectCategoryId)?.types.map((t) => t.id) ?? []) : null;
    return db.complaints
      .filter((c) => canSeeSite(u, c.siteId))
      .filter((c) => (!query.siteId || c.siteId === query.siteId) && (statuses.length === 0 || statuses.includes(c.status)))
      .filter((c) => (!query.severity || c.severity === query.severity) && (!query.ownerId || c.ownerId === query.ownerId) && (!query.mine || c.ownerId === u.id))
      .filter((c) => (!query.supplierId || c.supplierId === query.supplierId) && (!query.defectTypeId || c.defectTypeId === query.defectTypeId))
      .filter((c) => (!query.inspectionId || c.inspectionIds.includes(query.inspectionId)) && (!query.overdue || complaintOverdue(c, today)))
      .filter((c) => (!query.from || c.receivedOn >= query.from) && (!query.to || c.receivedOn <= query.to))
      .filter((c) => (!query.customerId || c.customerId === query.customerId) && (query.linked === undefined || !!c.customerId === query.linked))
      .filter((c) => (!categoryTypes || (!!c.defectTypeId && categoryTypes.includes(c.defectTypeId))) && (!query.itemNo || c.itemNo === query.itemNo.trim()))
      .filter((c) => !q || [c.number, c.customerNo ?? '', c.customerName, c.customerReference ?? '', c.orderNo, c.itemNo, c.itemName, c.lotNo, c.description].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => Number(a.status === 'Closed') - Number(b.status === 'Closed') || b.receivedOn.localeCompare(a.receivedOn) || b.createdAt.localeCompare(a.createdAt));
  };

  /**
   * Round 3, batch B: the customer (ComplaintService.ApplyCustomerAsync): one of the site's list, or
   * the typed name matched to it; free text only for a site without customers, or the unchanged text
   * of a complaint that is not linked.
   */
  const applyCustomer = (c: MockComplaint, input: Parameters<Api['createComplaint']>[0], isNew: boolean) => {
    if (input.customerId) {
      const chosen = db.customers.find((x) => x.id === input.customerId);
      if (!chosen || chosen.siteId !== c.siteId || (!chosen.isActive && c.customerId !== chosen.id)) return invalid('customerId', "Choose a customer of the complaint's site.");
      Object.assign(c, { customerId: chosen.id, customerNo: chosen.number, customerName: chosen.name });
      return;
    }
    const typed = input.customerName?.trim() ?? '';
    const match = matchCustomer(db, c.siteId, typed);
    if (match) {
      Object.assign(c, { customerId: match.id, customerNo: match.number, customerName: match.name });
      return;
    }
    const keepsLegacy = !isNew && !c.customerId && typed === c.customerName;
    if (!keepsLegacy && db.customers.some((x) => x.siteId === c.siteId && x.isActive)) invalid('customerId', 'Choose the customer from the customer list.');
    if (!typed) invalid('customerName', 'Customer is required.');
    if (typed.length > 200) invalid('customerName', 'Customer can be at most 200 characters.');
    Object.assign(c, { customerId: null, customerNo: null, customerName: typed });
  };

  /** Fields of create and update (ComplaintService.ApplyAsync). */
  const apply = (c: MockComplaint, input: Parameters<Api['createComplaint']>[0], isNew: boolean) => {
    applyCustomer(c, input, isNew);
    const description = input.description?.trim() ?? '';
    if (!description) invalid('description', 'Description is required.');
    if (description.length > 4000) invalid('description', 'Description can be at most 4000 characters.');
    if ((input.customerReference ?? '').trim().length > 100) invalid('customerReference', "The customer's reference can be at most 100 characters.");
    if ([input.orderNo, input.itemNo, input.lotNo].some((x) => (x ?? '').trim().length > 64)) invalid('itemNo', 'Order, item and lot numbers are at most 64 characters.');
    if (!input.itemNo?.trim() && !input.itemName?.trim()) invalid('itemNo', 'Give the item.');
    if (input.quantity !== null && input.quantity !== undefined && !(input.quantity > 0 && input.quantity <= 100_000_000)) invalid('quantity', 'The quantity must be more than 0.');
    if (input.severity && !SEVERITIES.includes(input.severity)) invalid('severity', 'Choose critical, major or minor.');
    const defectType = input.defectTypeId ? db.defectCategories.flatMap((x) => x.types).find((t) => t.id === input.defectTypeId) : undefined;
    if (input.defectTypeId && !defectType) invalid('defectTypeId', 'The defect type was not found.');
    if (input.supplierId && !db.suppliers.some((s) => s.id === input.supplierId)) invalid('supplierId', 'The supplier was not found.');
    Object.assign(c, {
      customerReference: input.customerReference?.trim() || null,
      orderNo: input.orderNo?.trim() ?? '',
      itemNo: input.itemNo?.trim() ?? '',
      itemName: input.itemName?.trim() ?? '',
      lotNo: input.lotNo?.trim() ?? '',
      quantity: input.quantity ?? null,
      unit: input.unit?.trim().slice(0, 16) || 'pcs',
      defectTypeId: input.defectTypeId ?? null,
      supplierId: input.supplierId ?? null,
      description,
    });
    if (input.severity) c.severity = input.severity;
    else if (isNew && defectType) c.severity = defectType.defaultSeverity;
  };

  return {
    getComplaints: async (query = {}) => {
      const u = internal();
      const rows = filtered(query, u);
      const page = Math.max(1, query.page ?? 1);
      const size = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? 50));
      const today = todayIso();
      return { items: rows.slice((page - 1) * size, page * size).map((c) => toListItem(db, c, today)), total: rows.length, page, pageSize: size };
    },

    exportComplaints: async (query = {}) => {
      const u = internal();
      const today = todayIso();
      const head = ['Number', 'Site', 'Customer no', 'Customer', 'Customer linked', 'Customer reference', 'Received', 'Order', 'Item', 'Item name', 'Lot', 'Severity', 'Status', 'Owner', 'Response due', 'Overdue', 'Justified', 'Supplier', 'Attachments', 'Description', 'Closed (UTC)'];
      const lines = filtered(query, u).map((c) => {
        const i = toListItem(db, c, today);
        return [i.number, i.siteCode, i.customerNo, i.customerName, i.customerId ? 'Yes' : 'No', i.customerReference, i.receivedOn, i.orderNo, i.itemNo, i.itemName, i.lotNo, i.severity, i.status, i.ownerName, i.responseDue, i.overdue ? 'Yes' : 'No', c.justified === null ? '' : c.justified ? 'Yes' : 'No', i.supplierName, i.attachments, c.description, c.closedAt?.slice(0, 16).replace('T', ' ')]
          .map(csvCell)
          .join(';');
      });
      const csv = '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
      return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName: `complaints-${todayIso()}.csv` };
    },

    getComplaint: async (id) => {
      const u = internal();
      return toComplaintDto(db, find(id, u), u);
    },

    createComplaint: async (input) => {
      const u = internal();
      forbid(canCreateComplaint(u), 'You cannot log customer complaints.');
      const inspection = input.inspectionId ? db.inspections.find((i) => i.id === input.inspectionId) : undefined;
      if (input.inspectionId && (!inspection || !canSeeSite(u, inspection.siteId))) return fail(404, 'Not found', 'The inspection was not found.');
      const siteId = input.siteId ?? inspection?.siteId;
      if (!siteId) return invalid('siteId', 'Choose the site.');
      forbid(canSeeSite(u, siteId), 'You do not have access to this site.');
      if (!db.sites.some((s) => s.id === siteId && s.isActive)) invalid('siteId', 'Choose the site.');
      const filled = inspection
        ? { ...input, orderNo: input.orderNo ?? inspection.orderNo, itemNo: input.itemNo ?? inspection.itemNo, itemName: input.itemName ?? inspection.itemName, customerName: input.customerId ? input.customerName : (input.customerName ?? inspection.customerName), supplierId: input.supplierId ?? inspection.supplierId }
        : input;
      const now = nowIso();
      const c: MockComplaint = {
        id: newId(), number: '', siteId, customerId: null, customerNo: null, customerName: '', customerReference: null, receivedOn: todayIso(), orderNo: '', itemNo: '', itemName: '', lotNo: '', quantity: null, unit: 'pcs', defectTypeId: null, supplierId: null, description: '', severity: 'Major',
        status: 'Open', ownerId: u.id, responseDue: '', justified: null, response: null, respondedAt: null, closureComment: null, closedAt: null, closedById: null, ncrId: null, capaId: null, inspectionIds: inspection ? [inspection.id] : [], attachments: [],
        createdAt: now, createdById: u.id, updatedAt: now, version: newId(),
      };
      apply(c, filled, true);
      c.receivedOn = input.receivedOn ?? todayIso();
      c.responseDue = input.responseDue ?? addDays(c.receivedOn, DEFAULT_RESPONSE_DAYS);
      if (c.receivedOn > todayIso()) invalid('receivedOn', 'The complaint cannot be received in the future.');
      if (c.responseDue < c.receivedOn) invalid('responseDue', 'The response date cannot be before the complaint was received.');
      const owner = input.ownerId ?? u.id;
      if (!canOwn(owner, siteId)) invalid('ownerId', 'The owner must be an active DAFA user of the site.');
      c.ownerId = owner;
      const year = new Date().getUTCFullYear();
      const seq = db.complaints.filter((x) => x.number.startsWith(`CC-${year}-`)).length + 1;
      c.number = `CC-${year}-${String(seq).padStart(5, '0')}`;
      db.complaints.push(c);
      audit(c, 'Created', `Customer complaint ${c.number} from ${c.customerName} logged: ${short(c.description)}`);
      notifyOwner(db, c, u);
      notifyFlow(db, 'ComplaintNew', siteManagers(db, siteId), u, `/complaints/${c.id}`, (lang) => fill(NEW_TITLE[lang], c.number, c.customerName), (lang) => `${fill(NEW_BODY[lang], u.name)} ${short(c.description)}`);
      return toComplaintDto(db, c, u);
    },

    updateComplaint: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      const can = complaintPermissions(c, u);
      forbid(can.canEdit || can.canAssign, 'This complaint cannot be changed now.');
      checkVersion(c, input.version ?? '');
      const ownerChanged = !!input.ownerId && input.ownerId !== c.ownerId;
      const dueChanged = !!input.responseDue && input.responseDue !== c.responseDue;
      if (ownerChanged || dueChanged) forbid(can.canAssign, 'Only the owner or a QC manager of the site can change the owner or the response date.');
      if (can.canEdit) {
        apply(c, input, false);
        if (input.receivedOn) {
          if (input.receivedOn > todayIso()) invalid('receivedOn', 'The complaint cannot be received in the future.');
          c.receivedOn = input.receivedOn;
        }
      }
      if (ownerChanged) {
        if (!canOwn(input.ownerId!, c.siteId)) invalid('ownerId', 'The owner must be an active DAFA user of the site.');
        c.ownerId = input.ownerId!;
      }
      if (dueChanged) {
        if (input.responseDue! < c.receivedOn) invalid('responseDue', 'The response date cannot be before the complaint was received.');
        c.responseDue = input.responseDue!;
      }
      touch(c);
      audit(c, 'Changed', `Customer complaint ${c.number} changed.`);
      if (ownerChanged) notifyOwner(db, c, u);
      return toComplaintDto(db, c, u);
    },

    startComplaint: async (id, version) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canStart, 'Only the owner or a QC manager of the site can start the investigation.');
      checkVersion(c, version);
      c.status = 'Investigating';
      touch(c);
      audit(c, 'Investigating', `Investigation of complaint ${c.number} started.`);
      return toComplaintDto(db, c, u);
    },

    respondComplaint: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canRespond, 'Only the owner or a QC manager of the site can record the answer to the customer.');
      checkVersion(c, input.version);
      if (input.justified === null || input.justified === undefined) invalid('justified', 'Say whether the complaint is justified.');
      const response = input.response?.trim() ?? '';
      if (!response) invalid('response', 'Answer to the customer is required.');
      if (response.length > 4000) invalid('response', 'Answer to the customer can be at most 4000 characters.');
      Object.assign(c, { status: 'Responded', justified: input.justified, response, respondedAt: nowIso() });
      touch(c);
      audit(c, 'Responded', `Complaint ${c.number} answered (${c.justified ? 'justified' : 'not justified'}): ${short(response)}`);
      return toComplaintDto(db, c, u);
    },

    closeComplaint: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canClose, 'Only a QC manager of the site can close an answered complaint.');
      checkVersion(c, input.version);
      const comment = input.comment?.trim() || null;
      if ((comment ?? '').length > 2000) invalid('comment', 'Comment can be at most 2000 characters.');
      Object.assign(c, { status: 'Closed', closureComment: comment, closedAt: nowIso(), closedById: u.id });
      touch(c);
      audit(c, 'Closed', `Complaint ${c.number} closed${comment ? `: ${comment}` : '.'}`);
      return toComplaintDto(db, c, u);
    },

    reopenComplaint: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canReopen, 'Only a QC manager of the site can reopen a complaint.');
      checkVersion(c, input.version);
      const reason = input.comment?.trim() ?? '';
      if (!reason) invalid('comment', 'Reason is required.');
      Object.assign(c, { status: 'Investigating', closedAt: null, closedById: null });
      touch(c);
      audit(c, 'Reopened', `Complaint ${c.number} reopened: ${reason}`);
      return toComplaintDto(db, c, u);
    },

    linkComplaint: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canLink, 'This complaint cannot be changed now.');
      const number = (input.number ?? '').trim().toUpperCase();
      const match = (x: { id: Id; number: string }) => (input.id ? x.id === input.id : x.number === number);
      if (input.kind === 'Inspection') {
        const i = db.inspections.find(match);
        if (!i || !canSeeSite(u, i.siteId)) return invalid('number', 'No inspection with this number was found at your sites.');
        if (!c.inspectionIds.includes(i.id)) {
          c.inspectionIds.push(i.id);
          audit(c, 'Inspection linked', `Inspection ${i.number} linked to complaint ${c.number}.`);
          ctx.audit('Inspection', i.id, 'Complaint linked', `Customer complaint ${c.number} refers to this inspection.`);
        }
      } else if (input.kind === 'Ncr') {
        const n = db.flow.ncrs.find(match);
        if (!n || !canSeeSite(u, n.siteId)) return invalid('number', 'No NCR with this number was found at your sites.');
        c.ncrId = n.id;
        audit(c, 'NCR linked', `NCR ${n.number} linked to complaint ${c.number}.`);
      } else if (input.kind === 'Capa') {
        const x = db.capas.find(match);
        if (!x || !canSeeSite(u, x.siteId)) return invalid('number', 'No CAPA with this number was found at your sites.');
        c.capaId = x.id;
        audit(c, 'CAPA linked', `CAPA ${x.number} linked to complaint ${c.number}.`);
      } else {
        invalid('kind', 'Link an inspection, an NCR or a CAPA.');
      }
      touch(c);
      return toComplaintDto(db, c, u);
    },

    unlinkComplaint: async (id, kind, targetId) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canLink, 'This complaint cannot be changed now.');
      if (kind === 'Inspection') {
        if (!targetId || !c.inspectionIds.includes(targetId)) fail(404, 'Not found', 'The link was not found.');
        c.inspectionIds = c.inspectionIds.filter((x) => x !== targetId);
      } else if (kind === 'Ncr') c.ncrId = null;
      else if (kind === 'Capa') c.capaId = null;
      else invalid('kind', 'Unlink an inspection, an NCR or a CAPA.');
      touch(c);
      audit(c, 'Link removed', `A linked ${kind.toLowerCase()} was removed from complaint ${c.number}.`);
      return toComplaintDto(db, c, u);
    },

    raiseComplaintCapa: async (id) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canRaiseCapa, 'Only a QC manager of the site can raise a CAPA from this complaint.');
      const capa = await capasApi(ctx).createCapa({
        siteId: c.siteId,
        supplierId: c.supplierId,
        severity: c.severity,
        title: `${c.number}: ${c.customerName} – ${c.itemNo} ${c.itemName}`.trim().slice(0, 200),
        problem: `Customer complaint ${c.number} from ${c.customerName}${c.customerReference ? ` (${c.customerReference})` : ''}, received ${c.receivedOn}. ${c.description}`.slice(0, 4000),
      });
      c.capaId = capa.id;
      touch(c);
      audit(c, 'CAPA raised', `CAPA ${capa.number} raised for complaint ${c.number}.`);
      return toComplaintDto(db, c, u);
    },

    raiseComplaintNcr: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canLink && !c.ncrId, 'An NCR can be raised while the complaint is not closed and has none.');
      const ncr = await flowApi(ctx).createNcr({
        siteId: c.siteId,
        supplierId: c.supplierId,
        orderNo: c.orderNo,
        itemNo: c.itemNo,
        itemName: c.itemName,
        quantity: input.quantity ?? c.quantity,
        unit: c.unit,
        location: input.location ?? '',
        description: `Customer complaint ${c.number} from ${c.customerName}: ${c.description}`.slice(0, 4000),
      });
      c.ncrId = ncr.id;
      touch(c);
      audit(c, 'NCR raised', `NCR ${ncr.number} raised for complaint ${c.number}.`);
      return toComplaintDto(db, c, u);
    },

    addComplaintAttachment: async (id, file, fileName, caption) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canLink, 'Files can be attached while the complaint is not closed.');
      const maxMb = db.general.maxUploadMb;
      if (file.size === 0) invalid('file', 'The file is empty.');
      if (file.size > maxMb * 1024 * 1024) invalid('file', `The file is too large (at most ${maxMb} MB).`);
      if ((caption ?? '').length > 500) invalid('caption', 'Caption can be at most 500 characters.');
      if (c.attachments.length >= MAX_COMPLAINT_ATTACHMENTS) invalid('file', `A complaint can have at most ${MAX_COMPLAINT_ATTACHMENTS} files.`);
      const name = cleanName(fileName);
      const type = FILE_TYPES[name.split('.').pop()?.toLowerCase() ?? ''];
      if (!type) return invalid('file', ACCEPTED_FILES);
      if (type.kind === 'text' || type.contentType === 'message/rfc822') {
        const head = (await file.slice(0, 512).text()).trimStart().toLowerCase();
        if (/^(<!doctype html|<html|<script|<svg)/.test(head)) invalid('file', ACCEPTED_FILES);
      }
      c.attachments.push({
        id: newId(),
        fileName: name,
        contentType: type.contentType,
        kind: type.kind,
        size: file.size,
        previewable: type.inline,
        caption: caption?.trim() || null,
        uploadedAt: nowIso(),
        uploadedById: u.id,
        dataUrl: await toDataUrl(new Blob([file], { type: type.contentType })),
      });
      c.updatedAt = nowIso();
      audit(c, 'File attached', `${name} attached to complaint ${c.number}.`);
      return toComplaintDto(db, c, u);
    },

    deleteComplaintAttachment: async (id, attachmentId) => {
      const u = internal();
      const c = find(id, u);
      forbid(complaintPermissions(c, u).canDeleteAttachments, 'Files can be removed by those who may change the complaint, while it is open or under investigation.');
      const file = c.attachments.find((p) => p.id === attachmentId) ?? fail(404, 'Not found', 'The file was not found.');
      c.attachments = c.attachments.filter((p) => p.id !== attachmentId);
      c.updatedAt = nowIso();
      audit(c, 'File removed', `${file.fileName} removed from complaint ${c.number}.`);
      return toComplaintDto(db, c, u);
    },
  };
}

/** Address of an attached file (the data URL; empty when not visible). */
export function complaintAttachmentUrl(db: MockDb, u: MockUser | undefined, id: Id, attachmentId: Id): string {
  if (!u || u.isExternal) return '';
  const c = db.complaints.find((x) => x.id === id);
  if (!c || !canSeeSite(u, c.siteId)) return '';
  return c.attachments.find((p) => p.id === attachmentId)?.dataUrl ?? '';
}
