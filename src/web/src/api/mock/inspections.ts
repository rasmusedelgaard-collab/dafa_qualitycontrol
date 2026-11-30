// Inspection endpoints of the mock, with the same rules as InspectionService / InspectionRules.
import type { Api } from '../api';
import type { AqlSeverity, SecondApprovalReason, InspectionQuery, Answer, Defect, Id, Inspection, InspectionResult, InspectionSpec, InspectionStatus, InspectionSummary, Photo, SamplingResult, SamplingSettings, SeverityCount, Signature, TemplateContent } from '../types';
import { checklistState, counts as countsOf, evaluate, factsOf, isNumeric, missing as missingOf, normalizeContent, range, resultByDefects, resultByRule, score as scoreOf, stepOf, usesScore } from '../../lib/checklist';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { computeSampling } from './templates';
import { placeholderPdf } from './reportPdf';
import { notifyApproved, notifyFailed, notifyReturned, notifyRule, notifySubmitted } from './notifications';
import { applySpecifications } from './specifications';
import { canReinspect, countLot, firstApproval, inspectionFlow, isSecondApprover, notifyFlow, secondApprovalReasons, secondApprovers, stateFor } from './flow';
import { translate } from '../../i18n';
import { instructionMissing, instructionsOf, recordInstructions } from './documents';
import { takeSelfInspection } from './selfInspections';
import { complaintsOfInspection } from './complaints';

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
  /** Release 4 (P05): the specification revision the limits came from. */
  specification?: InspectionSpec | null;
  /** Rule notifications already sent (once per inspection, item and rule). */
  ruleAlerts?: string[];
  /** Release 4 (P01): the original inspection when this is a re-inspection. */
  originalInspectionId?: Id | null;
  /** Release 4 (P06): severity from the supplier's switching state, the state, and whether the lot was counted. */
  samplingSeverity?: AqlSeverity | null;
  switchStateId?: Id | null;
  switchCounted?: boolean;
  /** Release 4 (P22): why a second approval is needed while it waits for one. */
  secondApprovalReasons?: SecondApprovalReason[];
  /** Release 4 (P15): the accepted supplier self-inspection this incoming inspection used. */
  selfInspectionId?: Id | null;
}

const allItems = (c: TemplateContent) => c.sections.flatMap((s) => s.items);

export { evaluate };

/** Conditional logic, counts, score and result of the stored inspection (InspectionRules.Assess). */
export function assess(i: MockInspection) {
  const facts = factsOf(i.answers);
  const state = checklistState(i.content, facts);
  const c = countsOf(i.content, state, facts, i.defects, i.sampling);
  const s = usesScore(i.content.scoring?.rule) ? scoreOf(i.content, state, facts) : null;
  return { facts, state, counts: c, score: s, result: resultByRule(i.content.scoring?.rule, resultByDefects(c, i.sampling), s) };
}

export const counts = (i: MockInspection): SeverityCount[] => assess(i).counts;
export const result = (i: MockInspection): InspectionResult => assess(i).result;

export function missing(i: MockInspection, db?: MockDb): string[] {
  const a = assess(i);
  const lines = missingOf(i.content, a.state, a.facts, new Set(i.photos.map((p) => p.itemId).filter((x): x is string => !!x)));
  // Release 4 (D1): work instructions the inspector has not confirmed (while the inspection is open).
  return db && (i.status === 'InProgress' || i.status === 'Returned' || i.status === 'Draft') ? [...lines, ...instructionMissing(instructionsOf(db, i))] : lines;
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
  const { samplingSettings: _s, returnCount: _r, ruleAlerts: _ra, originalInspectionId: _o, switchStateId: _ss, switchCounted: _sc, secondApprovalReasons: _sr, selfInspectionId, approvedById, sharedWithSupplierById, answers, photos, signatures, ...rest } = i;
  void _s;
  void _r;
  void _ra;
  void _o;
  void _ss;
  void _sc;
  void _sr;
  const self = selfInspectionId ? db.selfInspections.find((x) => x.id === selfInspectionId) : undefined;
  const { canSecondApprove, canReinspect: reinspectable, ...flow } = inspectionFlow(db, i, u);
  const a = assess(i);
  const visible = (id: string) => !a.state.hiddenItems.has(id);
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
    counts: a.counts,
    missing: missing(i, db),
    instructions: instructionsOf(db, i),
    score: a.score,
    specification: i.specification ?? null,
    selfInspection: self ? { id: self.id, number: self.number, status: self.relief, defectId: null } : null,
    complaints: u.isExternal ? [] : complaintsOfInspection(db, i.id, u),
    hiddenItemIds: [...a.state.hiddenItems],
    hiddenSectionIds: [...a.state.hiddenSections],
    photoRequiredItemIds: [...a.state.photoRequired].filter(visible),
    commentRequiredItemIds: [...a.state.commentRequired].filter(visible),
    ...flow,
    can: { canEdit: editable, canSubmit: editable, canApprove: isApprover(i, u), canDelete: editable && !i.submittedAt, canShare: canShare(i, u), canSecondApprove, canReinspect: reinspectable },
  };
}

type InspectionsApi = Pick<Api, 'reinspect' | 'getInspections' | 'exportInspections' | 'downloadReport' | 'getInspection' | 'createInspection' | 'updateInspection' | 'answer' | 'submitInspection' | 'approveInspection' | 'returnInspection' | 'deleteInspection'>;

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
      .filter((i) => (query.reinspection === 'only' ? !!i.originalInspectionId : query.reinspection === 'exclude' ? !i.originalInspectionId : true))
      .filter((i) => !query.originalInspectionId || i.originalInspectionId === query.originalInspectionId)
      // Round 3, batch A: the inspections of one order: linked to it, or typed in with its number at its site.
      .filter((i) => !query.orderId || i.orderId === query.orderId || (!i.orderId && db.orders.some((o) => o.id === query.orderId && o.siteId === i.siteId && o.orderNo === i.orderNo)))
      .filter((i) => !query.secondApprovalForMe || (i.status === 'SecondApproval' && isSecondApprover(db.flow.approvals, u, i.siteId, firstApproval(db, i.id)?.userId ?? null)))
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
        score: assess(i).score?.percent ?? null,
        originalInspectionId: i.originalInspectionId ?? null,
        originalNumber: i.originalInspectionId ? (db.inspections.find((x) => x.id === i.originalInspectionId)?.number ?? null) : null,
        samplingSeverity: i.samplingSeverity ?? null,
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
      const head = ['Number', 'Site', 'Inspection type', 'Status', 'Result', 'Order', 'Item no', 'Item name', 'Supplier', 'Checklist', 'Lot size', 'Sample size', 'Defects', 'Score (%)', 'Inspector', 'Created (UTC)', 'Re-inspection of', 'Sampling severity'];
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
          (() => {
            const sc = assess(i).score;
            return sc ? sc.percent.toFixed(1) : '';
          })(),
          db.users.find((x) => x.id === i.inspectorId)?.name,
          i.createdAt.slice(0, 16).replace('T', ' '),
          i.originalInspectionId ? db.inspections.find((x) => x.id === i.originalInspectionId)?.number : '',
          i.samplingSeverity ?? '',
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
          // Like the server: the item master gives the product type of a typed-in item number.
          productTypeId: db.productTypes.find((p) => p.code === db.items.find((x) => x.number === input.itemNo?.trim())?.productTypeCode)?.id ?? null,
          supplierId: input.supplierId ?? null,
        };
      }
      const lot = input.lotSize ?? defaultLot;
      if (template.sampling.method !== 'None' && !(lot >= 1)) invalid('lotSize', 'Give the lot size: the checklist samples from it.');
      // Release 4 (P06): the supplier's switching state chooses normal, tightened or reduced.
      const state = stateFor(db, type.id, base.supplierId, base.productTypeId, template.sampling);
      // Release 4 (P15): an accepted supplier self-inspection of the same order and item is taken by
      // the incoming inspection; with relief it samples on reduced inspection, outside switching.
      const taken = type.orderKind === 'Purchase' ? takeSelfInspection(db, base, template.sampling, state?.severity ?? null) : null;
      const severity = taken?.reduced ? 'Reduced' : (state?.severity ?? null);
      const stateId = taken?.reduced ? null : (state?.id ?? null);
      const sampling = computeSampling(template.sampling, Math.ceil(lot), severity);
      const content = normalizeContent(structuredClone(template.content));
      const specification = applySpecifications(db, content, base.productTypeId);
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
        content,
        specification,
        samplingSettings: structuredClone(template.sampling),
        sampling,
        lotSize: lot,
        sampleSize: sampling.sampleSize ?? 0,
        samplingSeverity: severity,
        switchStateId: stateId,
        selfInspectionId: taken?.self.id ?? null,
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
      const recorded = recordInstructions(db, i);
      if (recorded) ctx.audit('Inspection', i.id, 'Instructions recorded', `Instructions that apply to ${i.number}: ${recorded}.`);
      if (taken) {
        taken.self.usedByInspectionId = i.id;
        taken.self.updatedAt = nowIso();
        taken.self.version = newId();
        const how = taken.self.relief === 'None' ? 'no relief' : taken.reduced ? 'reduced inspection' : 'no relief (tightened or no AQL sampling)';
        ctx.audit('Inspection', i.id, 'Self-inspection linked', `Inspection ${i.number} uses the supplier self-inspection ${taken.self.number}: ${how}.`);
        ctx.audit('SupplierInspection', taken.self.id, 'Used', `Self-inspection ${taken.self.number} used by incoming inspection ${i.number}.`);
      }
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
        i.sampling = computeSampling(i.samplingSettings, Math.ceil(input.lotSize), i.samplingSeverity ?? null);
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
      if (given === 'NotApplicable' && item.required && item.type !== 'PassFail' && item.type !== 'YesNo') invalid('outcome', 'This item must be answered.');
      const choices = [...new Set(input.choices ?? [])];
      if (choices.some((c) => !item.choices.some((x) => x.id === c))) invalid('choices', 'Unknown choice.');
      if ((item.type === 'SingleChoice' || item.type === 'YesNo') && choices.length > 1) invalid('choices', 'Choose one option.');
      const number = isNumeric(item.type) ? input.numberValue ?? null : null;
      if (number !== null) {
        if (item.type === 'Counter' && !(number >= 0 && Number.isInteger(number))) invalid('numberValue', 'Count whole units (0 or more).');
        if (item.type === 'Rating' || item.type === 'Scale' || item.type === 'Slider') {
          const [min, max] = range(item);
          const step = stepOf(item);
          const n = (number - min) / step;
          if (number < min || number > max || Math.abs(n - Math.round(n)) > 1e-9) invalid('numberValue', 'Choose a value on the scale.');
        }
      }
      const textValue = input.textValue?.trim() || null;
      if (item.type === 'Date' && textValue && !/^\d{4}-\d{2}-\d{2}$/.test(textValue)) invalid('textValue', 'Give a date (yyyy-mm-dd).');
      if (item.type === 'Time' && textValue && !/^([01]\d|2[0-3]):[0-5]\d$/.test(textValue)) invalid('textValue', 'Give a time (hh:mm).');
      const outcome = evaluate(item, given, number, textValue, choices, i.photos.some((p) => p.itemId === itemId), i.signatures.some((s) => s.itemId === itemId));
      const empty = outcome === 'None' && number === null && !textValue && choices.length === 0 && !input.comment?.trim();
      i.answers = i.answers.filter((a) => a.itemId !== itemId);
      if (!empty) {
        i.answers.push({
          itemId,
          outcome,
          numberValue: number,
          textValue: item.type === 'Text' || item.type === 'Date' || item.type === 'Time' ? textValue : null,
          choices,
          comment: input.comment?.trim() || null,
          answeredAt: nowIso(),
          answeredByName: u.name,
          answeredById: u.id,
        });
      }
      recompute(i);
      // Release 4 (P10): rules that notify someone do so once per inspection, item and rule.
      let sent = 0;
      for (const { item: ruled, rule } of assess(i).state.activeRules) {
        if (!rule.notifyUserIds.length && !rule.notifyRoles.length) continue;
        const key = `${ruled.id}:${rule.id}`;
        if (i.ruleAlerts?.includes(key)) continue;
        (i.ruleAlerts ??= []).push(key);
        sent += notifyRule(db, i, ruled, rule, i.answers.find((x) => x.itemId === ruled.id) ?? null, u);
      }
      if (sent > 0) ctx.audit('Inspection', i.id, 'Checklist alert', `Inspection ${i.number}: a checklist rule notified ${sent === 1 ? '1 person' : `${sent} people`}.`);
      recompute(i);
      return toDto(db, i, u);
    },

    submitInspection: async (id, version) => {
      const u = internal();
      const i = find(id, u);
      forbid(isEditable(i, u), 'This inspection cannot be submitted now.');
      checkVersion(i, version);
      const m = missing(i, db);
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
        countLot(ctx, i);
      }
      i.secondApprovalReasons = [];
      touch(i);
      const updated = recordInstructions(db, i);
      if (updated) ctx.audit('Inspection', i.id, 'Instructions updated', `Instructions that applied when ${i.number} was submitted: ${updated}.`);
      ctx.audit('Inspection', i.id, 'Submitted', `Inspection ${i.number} submitted, result ${label(i.result)}.`);
      return toDto(db, i, u);
    },

    approveInspection: async (id, input) => {
      const u = internal();
      const i = find(id, u);
      const rules = db.flow.approvals;
      if (i.status === 'SecondApproval') {
        // Release 4 (P22): the second approval confirms the first approver's result.
        const first = firstApproval(db, i.id);
        forbid(isSecondApprover(rules, u, i.siteId, first?.userId ?? null), 'A second approval must be given by another person the approval rules name.');
        checkVersion(i, input.version);
        if (input.result && input.result !== i.result) invalid('result', 'The second approval confirms the result; return the inspection to change it.');
        const at = nowIso();
        db.flow.approvalRecords.push({ id: newId(), entityType: 'Inspection', entityId: i.id, level: 2, decision: 'Approved', result: i.result, userId: u.id, at, comment: input.comment?.trim() || null, superseded: false });
        i.status = 'Approved';
        i.approvedAt = at;
        i.approvedById = u.id;
        i.secondApprovalReasons = [];
        touch(i);
        ctx.audit('Inspection', i.id, 'Second approval', `Inspection ${i.number} approved as ${label(i.result)} (second approval).`);
        notifyApproved(db, i, u);
        countLot(ctx, i);
        return toDto(db, i, u);
      }
      forbid(isApprover(i, u), 'Only a QC manager of the site can approve this inspection.');
      checkVersion(i, input.version);
      const r = input.result || i.computedResult;
      if (r !== i.computedResult && !input.comment?.trim()) invalid('comment', 'Explain why the result differs from the computed result.');
      const at = nowIso();
      db.flow.approvalRecords.push({ id: newId(), entityType: 'Inspection', entityId: i.id, level: 1, decision: 'Approved', result: r, userId: u.id, at, comment: input.comment?.trim() || null, superseded: false });
      i.result = r;
      i.overrideComment = input.comment?.trim() || null;
      const reasons = secondApprovalReasons(rules, i.computedResult, r, i.defects);
      if (reasons.length > 0) {
        i.status = 'SecondApproval';
        i.secondApprovalReasons = reasons;
        touch(i);
        ctx.audit('Inspection', i.id, 'First approval', `Inspection ${i.number} approved as ${label(r)}; waiting for a second approval (${reasons.join(', ')}).`);
        notifyFlow(db, 'InspectionSecondApproval', secondApprovers(db, i.siteId, u.id).map((x) => x.id), u, `/inspections/${i.id}`, (l) => translate(l, 'flow.notify.secondApproval', { number: i.number }), (l) => reasons.map((x) => translate(l, `approval2.reason.${x}`)).join(', '));
        return toDto(db, i, u);
      }
      i.status = 'Approved';
      i.approvedAt = at;
      i.approvedById = u.id;
      touch(i);
      ctx.audit('Inspection', i.id, 'Approved', `Inspection ${i.number} approved as ${label(r)}.`);
      notifyApproved(db, i, u);
      countLot(ctx, i);
      return toDto(db, i, u);
    },

    returnInspection: async (id, input) => {
      const u = internal();
      const i = find(id, u);
      const level = i.status === 'SecondApproval' ? 2 : 1;
      if (level === 2) forbid(isSecondApprover(db.flow.approvals, u, i.siteId, firstApproval(db, i.id)?.userId ?? null), 'Only a second approver can return this inspection.');
      else forbid(isApprover(i, u), 'Only a QC manager of the site can return this inspection.');
      checkVersion(i, input.version);
      if (!input.comment?.trim()) invalid('comment', 'Comment is required.');
      for (const a of db.flow.approvalRecords) if (a.entityId === i.id) a.superseded = true;
      db.flow.approvalRecords.push({ id: newId(), entityType: 'Inspection', entityId: i.id, level, decision: 'Returned', result: null, userId: u.id, at: nowIso(), comment: input.comment.trim(), superseded: true });
      i.status = 'Returned';
      i.returnComment = input.comment.trim();
      i.returnCount += 1;
      i.secondApprovalReasons = [];
      if (level === 2) {
        i.result = i.computedResult;
        i.overrideComment = null;
      }
      touch(i);
      ctx.audit('Inspection', i.id, 'Returned', `Inspection ${i.number} returned${level === 2 ? ' at the second approval' : ''}: ${i.returnComment}`);
      notifyReturned(db, i, u);
      return toDto(db, i, u);
    },

    reinspect: async (id, input) => {
      const u = internal();
      const original = find(id, u);
      forbid(canReinspect(original, u), 'Only a completed inspection that failed or has defects on hold, rework or sorting can be inspected again.');
      return toDto(db, startReinspection(ctx, original, u, input?.lotSize ?? null), u);
    },

    deleteInspection: async (id) => {
      const u = internal();
      const i = find(id, u);
      forbid(isEditable(i, u) && !i.submittedAt, 'Only an inspection that was never submitted can be deleted.');
      db.inspections = db.inspections.filter((x) => x.id !== id);
      db.docs.inspectionDocs = db.docs.inspectionDocs.filter((x) => x.inspectionId !== id);
      ctx.audit('Inspection', id, 'Deleted', `Inspection ${i.number} deleted before submission.`);
    },
  };
}

/**
 * Release 4 (P01): a linked re-inspection of the same order and lot, with the same checklist
 * version (snapshot) and a new sample under today's switching state. One open re-inspection at a time.
 */
export function startReinspection(ctx: MockContext, original: MockInspection, u: MockUser, lotSize: number | null = null): MockInspection {
  const { db } = ctx;
  const rootId = original.originalInspectionId ?? original.id;
  const open = db.inspections.find((x) => x.originalInspectionId === rootId && x.status !== 'Approved' && x.status !== 'Closed');
  if (open) fail(409, 'Conflict', `A re-inspection is already open (${open.number}).`);
  const root = db.inspections.find((x) => x.id === rootId) ?? original;
  const lot = lotSize ?? root.lotSize;
  if (root.samplingSettings.method !== 'None' && !(lot >= 1)) invalid('lotSize', 'Give the lot size: the checklist samples from it.');
  const state = root.switchStateId ? db.flow.states.find((x) => x.id === root.switchStateId) : null;
  const severity = state?.severity ?? root.samplingSeverity ?? null;
  const sampling = computeSampling(root.samplingSettings, Math.ceil(lot), severity);
  const year = new Date().getUTCFullYear();
  const seq = db.inspections.filter((x) => x.number.startsWith(`QC-${year}-`)).length + 1;
  const i: MockInspection = {
    id: newId(),
    number: `QC-${year}-${String(seq).padStart(5, '0')}`,
    siteId: root.siteId,
    inspectionTypeId: root.inspectionTypeId,
    orderId: root.orderId,
    orderKind: root.orderKind,
    orderNo: root.orderNo,
    itemNo: root.itemNo,
    itemName: root.itemName,
    productTypeId: root.productTypeId,
    supplierId: root.supplierId,
    customerName: root.customerName,
    templateId: root.templateId,
    templateName: root.templateName,
    templateVersion: root.templateVersion,
    content: structuredClone(root.content),
    specification: root.specification ?? null,
    samplingSettings: structuredClone(root.samplingSettings),
    sampling,
    lotSize: lot,
    sampleSize: sampling.sampleSize ?? 0,
    samplingSeverity: severity,
    switchStateId: null,
    originalInspectionId: rootId,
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
  i.computedResult = result(i);
  db.inspections.push(i);
  recordInstructions(db, i);
  ctx.audit('Inspection', i.id, 'Re-inspection started', `Re-inspection ${i.number} of ${root.number} started (${i.templateName} v${i.templateVersion}).`);
  ctx.audit('Inspection', root.id, 'Re-inspection started', `Re-inspection ${i.number} started after rework or sorting.`);
  return i;
}
