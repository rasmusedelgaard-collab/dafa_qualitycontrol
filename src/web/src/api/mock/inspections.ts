// Inspection endpoints of the mock, with the same rules as InspectionService / InspectionRules.
import type { Api } from '../api';
import type { InspectionQuery, Answer, AnswerOutcome, Defect, Id, Inspection, InspectionResult, InspectionStatus, InspectionSummary, Photo, SamplingResult, SamplingSettings, SeverityCount, Signature, TemplateContent, TemplateItem } from '../types';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { computeSampling } from './templates';
import { placeholderPdf } from './reportPdf';
import { notifyApproved, notifyFailed, notifyReturned, notifySubmitted } from './notifications';

/** What the mock stores: the inspection without derived fields. */
export interface MockInspection {
  id: Id;
  number: string;
  siteId: Id;
  inspectionTypeId: Id;
  orderId: Id | null;
  orderKind: string;
  orderNo: string;
  itemNo: string;
  itemName: string;
  productTypeId: Id | null;
  supplierId: Id | null;
  customerName: string | null;
  templateId: Id;
  templateName: string;
  templateVersion: number;
  content: TemplateContent;
  samplingSettings: SamplingSettings;
  sampling: SamplingResult;
  lotSize: number;
  sampleSize: number;
  inspectorId: Id;
  status: InspectionStatus;
  computedResult: InspectionResult;
  result: InspectionResult;
  overrideComment: string | null;
  comment: string | null;
  returnComment: string | null;
  /** How often a QC manager returned it (first-pass yield counts only 0). */
  returnCount: number;
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedById: Id | null;
  /** Shared with the supplier (T19). */
  sharedWithSupplierAt?: string | null;
  sharedWithSupplierById?: Id | null;
  version: Id;
  answers: (Answer & { answeredById: Id })[];
  defects: Defect[];
  photos: (Photo & { dataUrl?: string; annotatedDataUrl?: string })[];
  signatures: (Signature & { dataUrl?: string })[];
}

const allItems = (c: TemplateContent) => c.sections.flatMap((s) => s.items);

export function evaluate(item: TemplateItem, given: AnswerOutcome, number: number | null, text: string | null, choices: string[], hasPhoto: boolean, hasSignature: boolean): AnswerOutcome {
  if (given === 'NotApplicable') return 'NotApplicable';
  switch (item.type) {
    case 'PassFail':
      return given;
    case 'Measurement':
    case 'Number':
      if (number === null || number === undefined) return 'None';
      return (item.min === null || number >= item.min) && (item.max === null || number <= item.max) ? 'Pass' : 'Fail';
    case 'Text':
      return text?.trim() ? 'Pass' : 'None';
    case 'SingleChoice':
    case 'MultiChoice':
      if (choices.length === 0) return 'None';
      return item.choices.some((c) => c.isFail && choices.includes(c.id)) ? 'Fail' : 'Pass';
    case 'Photo':
      return hasPhoto ? 'Pass' : 'None';
    case 'Signature':
      return hasSignature ? 'Pass' : 'None';
    default:
      return given;
  }
}

export function counts(i: MockInspection): SeverityCount[] {
  const items = new Map(allItems(i.content).map((x) => [x.id, x]));
  return (['Critical', 'Major', 'Minor'] as const).map((severity) => {
    const logged = i.defects.filter((d) => d.severity === severity).reduce((n, d) => n + d.quantity, 0);
    const failedWithoutDefect = i.answers.filter((a) => a.outcome === 'Fail' && items.get(a.itemId)?.severity === severity && !i.defects.some((d) => d.itemId === a.itemId)).length;
    const plan = i.sampling.plans.find((p) => p.severity === severity);
    return { severity, found: logged + failedWithoutDefect, accept: plan?.accept ?? null, reject: plan?.reject ?? null };
  });
}

export function result(i: MockInspection): InspectionResult {
  const c = counts(i);
  const critical = c[0]!;
  if (critical.found > 0 && (critical.reject === null || critical.found >= critical.reject)) return 'Fail';
  if (i.sampling.method === 'Aql' && i.sampling.plans.length > 0) {
    if (c.some((x) => x.reject !== null && x.found >= x.reject)) return 'Fail';
  } else if (c[1]!.found > 0) return 'Fail';
  return c.some((x) => x.found > 0) ? 'ConditionalPass' : 'Pass';
}

export function missing(i: MockInspection): string[] {
  const out: string[] = [];
  const outcome = (id: string) => i.answers.find((a) => a.itemId === id)?.outcome ?? 'None';
  const unanswered = allItems(i.content).filter((x) => x.required && outcome(x.id) === 'None');
  if (unanswered.length) out.push(unanswered.length === 1 ? `Answer "${unanswered[0]!.text.en}".` : `Answer ${unanswered.length} required items.`);
  const noPhoto = allItems(i.content).filter((x) => x.photoOnFail && outcome(x.id) === 'Fail' && !i.photos.some((p) => p.itemId === x.id));
  if (noPhoto.length) out.push(noPhoto.length === 1 ? `Add a photo to "${noPhoto[0]!.text.en}".` : `Add photos to ${noPhoto.length} failed items.`);
  return out;
}

const label = (r: InspectionResult) => (r === 'ConditionalPass' ? 'Conditional pass' : r);
export const isEditable = (i: MockInspection, u: MockUser) =>
  (i.status === 'InProgress' || i.status === 'Returned' || i.status === 'Draft') && canSeeSite(u, i.siteId) && (i.inspectorId === u.id || u.roles.includes('QcManager') || u.roles.includes('Admin'));
const isApprover = (i: MockInspection, u: MockUser) => i.status === 'Submitted' && canSeeSite(u, i.siteId) && (u.roles.includes('QcManager') || u.roles.includes('Admin'));

/** Like InspectionService.CanShare: approved or closed, with a supplier, QC manager of the site or admin. */
export const canShare = (i: MockInspection, u: MockUser) =>
  !u.isExternal && (i.status === 'Approved' || i.status === 'Closed') && !!i.supplierId && canSeeSite(u, i.siteId) && (u.roles.includes('QcManager') || u.roles.includes('Admin'));

export function toDto(db: MockDb, i: MockInspection, u: MockUser): Inspection {
  const site = db.sites.find((s) => s.id === i.siteId)!;
  const name = (id: Id | null) => db.users.find((x) => x.id === id)?.name ?? '';
  const editable = isEditable(i, u);
  const { samplingSettings: _s, returnCount: _r, approvedById, sharedWithSupplierById, answers, photos, signatures, ...rest } = i;
  void _s;
  void _r;
  return {
    ...rest,
    siteCode: site.code,
    currency: site.currency,
    requiresApproval: db.inspectionTypes.find((t) => t.id === i.inspectionTypeId)?.requiresApproval ?? true,
    supplierName: db.suppliers.find((s) => s.id === i.supplierId)?.name ?? null,
    inspectorName: name(i.inspectorId),
    approvedByName: approvedById ? name(approvedById) : null,
    sharedWithSupplierAt: i.sharedWithSupplierAt ?? null,
    sharedWithSupplierByName: sharedWithSupplierById ? name(sharedWithSupplierById) : null,
    answers: answers.map(({ answeredById: _a, ...a }) => (void _a, a)),
    photos: photos.map(({ dataUrl: _d, annotatedDataUrl: _a, ...p }) => (void _d, void _a, p)),
    signatures: signatures.map(({ dataUrl: _d, ...s }) => (void _d, s)),
    counts: counts(i),
    missing: missing(i),
    can: { canEdit: editable, canSubmit: editable, canApprove: isApprover(i, u), canDelete: editable && !i.submittedAt, canShare: canShare(i, u) },
  };
}

type InspectionsApi = Pick<Api, 'getInspections' | 'exportInspections' | 'downloadReport' | 'getInspection' | 'createInspection' | 'updateInspection' | 'answer' | 'submitInspection' | 'approveInspection' | 'returnInspection' | 'deleteInspection'>;

export function inspectionsApi(ctx: MockContext): InspectionsApi {
  const { db } = ctx;
  const internal = () => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'Inspections are internal.');
    return u;
  };
  const find = (id: Id, u: MockUser) => {
    const i = db.inspections.find((x) => x.id === id);
    if (!i || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The inspection was not found.');
    return i;
  };
  const checkVersion = (i: MockInspection, version: Id) => {
    if (version !== i.version) fail(409, 'Conflict', 'Someone else changed this inspection. Reload to see the latest version.');
  };
  const touch = (i: MockInspection) => {
    i.version = newId();
  };
  const recompute = (i: MockInspection) => {
    const r = result(i);
    if (r !== i.computedResult) {
      i.computedResult = r;
      touch(i);
    }
  };
  const forbid = (cond: boolean, message: string) => {
    if (!cond) fail(403, 'Forbidden', message);
  };

  const filtered = (query: InspectionQuery, u: MockUser) => {
    const statuses = (query.status ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const q = query.q?.trim().toLowerCase() ?? '';
    const rows = db.inspections
      .filter((i) => canSeeSite(u, i.siteId))
      .filter((i) => (!query.siteId || i.siteId === query.siteId) && (!query.inspectionTypeId || i.inspectionTypeId === query.inspectionTypeId))
      .filter((i) => (!query.mine || i.inspectorId === u.id) && (statuses.length === 0 || statuses.includes(i.status)))
      .filter((i) => !query.result || query.result === 'None' || i.result === query.result)
      .filter((i) => (!query.supplierId || i.supplierId === query.supplierId) && (!query.productTypeId || i.productTypeId === query.productTypeId) && (!query.inspectorId || i.inspectorId === query.inspectorId))
      .filter((i) => {
        // dateBasis 'completed': the dashboards' period (approved inspections, by approval time).
        if (query.dateBasis === 'completed') {
          if (!((i.status === 'Approved' || i.status === 'Closed') && i.approvedAt)) return false;
          const day = i.approvedAt.slice(0, 10);
          return (!query.from || day >= query.from) && (!query.to || day <= query.to);
        }
        return (!query.from || i.createdAt.slice(0, 10) >= query.from) && (!query.to || i.createdAt.slice(0, 10) <= query.to);
      })
      .filter((i) => !q || [i.number, i.orderNo, i.itemNo, i.itemName, i.templateName].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return rows;
  };

  return {
    getInspections: async (query = {}) => {
      const u = internal();
      const rows = filtered(query, u);
      const page = Math.max(1, query.page ?? 1);
      const size = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? 25));
      const items: InspectionSummary[] = rows.slice((page - 1) * size, page * size).map((i) => ({
        id: i.id,
        number: i.number,
        siteId: i.siteId,
        siteCode: db.sites.find((s) => s.id === i.siteId)?.code ?? '',
        inspectionTypeId: i.inspectionTypeId,
        orderKind: i.orderKind,
        orderNo: i.orderNo,
        itemNo: i.itemNo,
        itemName: i.itemName,
        supplierName: db.suppliers.find((s) => s.id === i.supplierId)?.name ?? null,
        customerName: i.customerName,
        templateName: i.templateName,
        lotSize: i.lotSize,
        sampleSize: i.sampleSize,
        inspectorId: i.inspectorId,
        inspectorName: db.users.find((x) => x.id === i.inspectorId)?.name ?? '',
        status: i.status,
        result: i.result,
        defectCount: i.defects.length,
        createdAt: i.createdAt,
        submittedAt: i.submittedAt,
        approvedAt: i.approvedAt,
      }));
      return { items, total: rows.length, page, pageSize: size };
    },

    exportInspections: async (query = {}) => {
      const u = internal();
      const cell = (v: string | number | null | undefined) => {
        const x = String(v ?? '');
        const safe = /^[=+\-@\t\r]/.test(x) ? `'${x}` : x;
        return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
      };
      const head = ['Number', 'Site', 'Inspection type', 'Status', 'Result', 'Order', 'Item no', 'Item name', 'Supplier', 'Checklist', 'Lot size', 'Sample size', 'Defects', 'Inspector', 'Created (UTC)'];
      const lines = filtered(query, u).map((i) =>
        [
          i.number,
          db.sites.find((s) => s.id === i.siteId)?.code,
          db.inspectionTypes.find((t) => t.id === i.inspectionTypeId)?.name.en,
          i.status,
          label(i.result),
          i.orderNo,
          i.itemNo,
          i.itemName,
          db.suppliers.find((s) => s.id === i.supplierId)?.name,
          i.templateName,
          i.lotSize,
          i.sampleSize,
          i.defects.length,
          db.users.find((x) => x.id === i.inspectorId)?.name,
          i.createdAt.slice(0, 16).replace('T', ' '),
        ]
          .map(cell)
          .join(';'),
      );
      const csv = '\uFEFF' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
      return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName: `inspections-${new Date().toISOString().slice(0, 10)}.csv` };
    },

    getInspection: async (id) => {
      const u = internal();
      return toDto(db, find(id, u), u);
    },

    downloadReport: async (id, language) => {
      const u = internal();
      const i = find(id, u);
      const blob = placeholderPdf(`Inspection report ${i.number}`, [
        'Demo mode: this is a placeholder.',
        'In the real app the server produces the full report (checklist, defects,',
        'annotated photos and signatures) in English, Danish, Polish or Italian.',
        `Language chosen: ${language.toUpperCase()}`,
      ]);
      return { blob, fileName: `${i.number}-${language}.pdf` };
    },

    createInspection: async (input) => {
      const u = internal();
      forbid(u.roles.some((r) => r === 'Inspector' || r === 'ProductionUser' || r === 'QcManager' || r === 'Admin'), 'You cannot start inspections.');
      const type = db.inspectionTypes.find((t) => t.id === input.inspectionTypeId && t.isActive);
      if (!type) invalid('inspectionTypeId', 'Choose an inspection type.');
      const template = db.templates.find((t) => t.id === input.templateId && t.status === 'Published');
      if (!template) invalid('templateId', 'Choose a published checklist.');
      if (!template.inspectionTypeIds.includes(type.id)) invalid('templateId', 'This checklist is not for this inspection type.');
      let base: Pick<MockInspection, 'siteId' | 'orderId' | 'orderKind' | 'orderNo' | 'itemNo' | 'itemName' | 'customerName' | 'productTypeId' | 'supplierId'>;
      let defaultLot = 0;
      if (input.orderId) {
        const order = db.orders.find((o) => o.id === input.orderId) ?? fail(404, 'Not found', 'The order was not found.');
        forbid(canSeeSite(u, order.siteId), 'You do not have access to this site.');
        if (type.orderKind !== 'None' && order.kind !== type.orderKind) invalid('orderId', type.orderKind === 'Purchase' ? 'Choose a purchase order for this inspection type.' : 'Choose a production order for this inspection type.');
        base = {
          siteId: order.siteId,
          orderId: order.id,
          orderKind: order.kind,
          orderNo: order.orderNo,
          itemNo: order.itemNo,
          itemName: order.itemName,
          customerName: order.customerName,
          productTypeId: db.productTypes.find((p) => p.code === order.productTypeCode)?.id ?? null,
          supplierId: db.suppliers.find((s) => s.number === order.supplierNumber)?.id ?? null,
        };
        defaultLot = order.quantity;
      } else {
        if (!input.siteId) invalid('siteId', 'Choose the site.');
        if (!input.orderNo?.trim()) invalid('orderNo', 'Give the order number.');
        forbid(canSeeSite(u, input.siteId), 'You do not have access to this site.');
        base = {
          siteId: input.siteId,
          orderId: null,
          orderKind: 'None',
          orderNo: input.orderNo?.trim() ?? '',
          itemNo: input.itemNo?.trim() ?? '',
          itemName: input.itemName?.trim() ?? '',
          customerName: input.customerName?.trim() || null,
          productTypeId: null,
          supplierId: input.supplierId ?? null,
        };
      }
      const lot = input.lotSize ?? defaultLot;
      if (template.sampling.method !== 'None' && !(lot >= 1)) invalid('lotSize', 'Give the lot size: the checklist samples from it.');
      const sampling = computeSampling(template.sampling, Math.ceil(lot));
      const year = new Date().getUTCFullYear();
      const seq = db.inspections.filter((i) => i.number.startsWith(`QC-${year}-`)).length + 1;
      const i: MockInspection = {
        id: newId(),
        number: `QC-${year}-${String(seq).padStart(5, '0')}`,
        ...base,
        inspectionTypeId: type.id,
        templateId: template.id,
        templateName: template.name,
        templateVersion: template.version,
        content: structuredClone(template.content),
        samplingSettings: structuredClone(template.sampling),
        sampling,
        lotSize: lot,
        sampleSize: sampling.sampleSize ?? 0,
        inspectorId: u.id,
        status: 'InProgress',
        computedResult: 'Pass',
        result: 'None',
        overrideComment: null,
        comment: null,
        returnComment: null,
        returnCount: 0,
        createdAt: nowIso(),
        submittedAt: null,
        approvedAt: null,
        approvedById: null,
        version: newId(),
        answers: [],
        defects: [],
        photos: [],
        signatures: [],
      };
      db.inspections.push(i);
      ctx.audit('Inspection', i.id, 'Created', `Inspection ${i.number} started (${i.templateName} v${i.templateVersion}).`);
      return toDto(db, i, u);
    },

    updateInspection: async (id, input) => {
      const u = internal();
      const i = find(id, u);
      forbid(isEditable(i, u), 'This inspection cannot be changed now.');
      checkVersion(i, input.version);
      if (i.samplingSettings.method !== 'None' && !(input.lotSize >= 1)) invalid('lotSize', 'Give the lot size: the checklist samples from it.');
      if (input.lotSize !== i.lotSize) {
        i.lotSize = input.lotSize;
        i.sampling = computeSampling(i.samplingSettings, Math.ceil(input.lotSize));
        i.sampleSize = i.sampling.sampleSize ?? 0;
      }
      i.comment = input.comment?.trim() || null;
      touch(i);
      recompute(i);
      return toDto(db, i, u);
    },

    answer: async (id, itemId, input) => {
      const u = internal();
      const i = find(id, u);
      forbid(isEditable(i, u), 'This inspection cannot be changed now.');
      const item = allItems(i.content).find((x) => x.id === itemId) ?? fail(404, 'Not found', 'The checklist item was not found.');
      const given = input.outcome ?? 'None';
      if (given === 'NotApplicable' && item.required && item.type !== 'PassFail') invalid('outcome', 'This item must be answered.');
      const choices = [...new Set(input.choices ?? [])];
      if (choices.some((c) => !item.choices.some((x) => x.id === c))) invalid('choices', 'Unknown choice.');
      if (item.type === 'SingleChoice' && choices.length > 1) invalid('choices', 'Choose one option.');
      const number = input.numberValue ?? null;
      const outcome = evaluate(item, given, number, input.textValue ?? null, choices, i.photos.some((p) => p.itemId === itemId), i.signatures.some((s) => s.itemId === itemId));
      const empty = outcome === 'None' && number === null && !input.textValue?.trim() && choices.length === 0 && !input.comment?.trim();
      i.answers = i.answers.filter((a) => a.itemId !== itemId);
      if (!empty) {
        i.answers.push({
          itemId,
          outcome,
          numberValue: item.type === 'Measurement' || item.type === 'Number' ? number : null,
          textValue: input.textValue?.trim() || null,
          choices,
          comment: input.comment?.trim() || null,
          answeredAt: nowIso(),
          answeredByName: u.name,
          answeredById: u.id,
        });
      }
      recompute(i);
      return toDto(db, i, u);
    },

    submitInspection: async (id, version) => {
      const u = internal();
      const i = find(id, u);
      forbid(isEditable(i, u), 'This inspection cannot be submitted now.');
      checkVersion(i, version);
      const m = missing(i);
      if (m.length) fail(400, 'Validation failed', 'Some fields are missing or invalid.', { answers: m });
      const type = db.inspectionTypes.find((t) => t.id === i.inspectionTypeId);
      i.submittedAt = nowIso();
      i.returnComment = null;
      i.result = i.computedResult;
      if (type?.requiresApproval ?? true) {
        i.status = 'Submitted';
        notifySubmitted(db, i, u);
      } else {
        i.status = 'Approved';
        i.approvedAt = nowIso();
        if (i.result === 'Fail') notifyFailed(db, i, u);
      }
      touch(i);
      ctx.audit('Inspection', i.id, 'Submitted', `Inspection ${i.number} submitted, result ${label(i.result)}.`);
      return toDto(db, i, u);
    },

    approveInspection: async (id, input) => {
      const u = internal();
      const i = find(id, u);
      forbid(isApprover(i, u), 'Only a QC manager of the site can approve this inspection.');
      checkVersion(i, input.version);
      const r = input.result || i.computedResult;
      if (r !== i.computedResult && !input.comment?.trim()) invalid('comment', 'Explain why the result differs from the computed result.');
      i.status = 'Approved';
      i.result = r;
      i.overrideComment = input.comment?.trim() || null;
      i.approvedAt = nowIso();
      i.approvedById = u.id;
      touch(i);
      ctx.audit('Inspection', i.id, 'Approved', `Inspection ${i.number} approved as ${label(r)}.`);
      notifyApproved(db, i, u);
      return toDto(db, i, u);
    },

    returnInspection: async (id, input) => {
      const u = internal();
      const i = find(id, u);
      forbid(isApprover(i, u), 'Only a QC manager of the site can return this inspection.');
      checkVersion(i, input.version);
      if (!input.comment?.trim()) invalid('comment', 'Comment is required.');
      i.status = 'Returned';
      i.returnComment = input.comment.trim();
      i.returnCount += 1;
      touch(i);
      ctx.audit('Inspection', i.id, 'Returned', `Inspection ${i.number} returned: ${i.returnComment}`);
      notifyReturned(db, i, u);
      return toDto(db, i, u);
    },

    deleteInspection: async (id) => {
      const u = internal();
      const i = find(id, u);
      forbid(isEditable(i, u) && !i.submittedAt, 'Only an inspection that was never submitted can be deleted.');
      db.inspections = db.inspections.filter((x) => x.id !== id);
      ctx.audit('Inspection', id, 'Deleted', `Inspection ${i.number} deleted before submission.`);
    },
  };
}
