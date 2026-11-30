// Release 4 (P15): supplier self-inspection in the mock, with the same rules as SelfInspectionService
// and SelfInspectionRelief (the relief rule and its effect on the incoming inspection).
import type { Api } from '../api';
import type { AnswerOutcome, AqlSeverity, Id, LanguageCode, ReliefKind, SamplingSettings, SelfInspection, SelfInspectionListItem, SelfInspectionQuery, SelfInspectionScore, SelfInspectionSettings, SelfInspectionStatus, TemplateContent } from '../types';
import { RELIEF_KINDS, SELF_INSPECTION_STATUSES } from '../types';
import { checklistState, evaluate, factsOf, isNumeric, missing as missingOf, normalizeContent } from '../../lib/checklist';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, seesAllSites, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { addDays, todayIso } from './capas';
import { linkedInspection, notifyFlow } from './flow';
import { isImage, MAX_PHOTO_BYTES, toDataUrl } from './media';
import { applySpecifications } from './specifications';
import { applicable } from './documents';
import { supplierUsers } from './supplierNotify';
import type { MockInspection } from './inspections';

export interface MockSelfAnswer {
  itemId: string;
  outcome: AnswerOutcome;
  numberValue: number | null;
  textValue: string | null;
  choices: string[];
  comment: string | null;
  answeredAt: string;
  answeredById: Id;
}

export interface MockSelfPhoto {
  id: Id;
  itemId: string | null;
  uploadedAt: string;
  uploadedById: Id;
  dataUrl: string;
}

export interface MockSelfInspection {
  id: Id;
  number: string;
  siteId: Id;
  supplierId: Id;
  inspectionTypeId: Id;
  templateId: Id;
  templateName: string;
  templateVersion: number;
  content: TemplateContent;
  orderNo: string;
  itemNo: string;
  itemName: string;
  productTypeId: Id | null;
  quantity: number;
  unit: string;
  shipDate: string | null;
  dueDate: string;
  instructions: string | null;
  status: SelfInspectionStatus;
  result: 'None' | 'Pass' | 'Fail';
  performedBy: string | null;
  supplierComment: string | null;
  returnComment: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  submittedById: Id | null;
  reviewedAt: string | null;
  reviewedById: Id | null;
  reviewComment: string | null;
  relief: ReliefKind;
  usedByInspectionId: Id | null;
  answers: MockSelfAnswer[];
  photos: MockSelfPhoto[];
  createdAt: string;
  createdById: Id;
  updatedAt: string;
  version: Id;
}

export const SELF_DEFAULTS: SelfInspectionSettings = { defaultRelief: 'Reduced', rules: [], validDays: 30 };
export const MAX_SELF_PHOTOS = 100;

// ----- Rules -----

const isManager = (s: MockSelfInspection, u: MockUser) => canSeeSite(u, s.siteId) && (u.roles.includes('QcManager') || u.roles.includes('Admin'));
export const canAssignSelf = (u: MockUser) => !u.isExternal && (u.roles.includes('QcManager') || u.roles.includes('Admin'));
const working = (s: MockSelfInspection) => s.status === 'Assigned' || s.status === 'InProgress';
const canAnswer = (s: MockSelfInspection, u: MockUser) => u.isExternal && !!u.supplierId && u.supplierId === s.supplierId && working(s);
const canReview = (s: MockSelfInspection, u: MockUser) => s.status === 'Submitted' && isManager(s, u);
const canCancel = (s: MockSelfInspection, u: MockUser) => (working(s) || s.status === 'Submitted') && isManager(s, u);
export const selfOverdue = (s: MockSelfInspection, today: string = todayIso()) => working(s) && s.dueDate < today;

/** The most specific rule: supplier and product type, supplier, product type, then the default. */
export function matchRelief(settings: SelfInspectionSettings, supplierId: Id, productTypeId: Id | null): ReliefKind {
  const rule =
    settings.rules.find((r) => r.supplierId === supplierId && !!productTypeId && r.productTypeId === productTypeId) ??
    settings.rules.find((r) => r.supplierId === supplierId && !r.productTypeId) ??
    settings.rules.find((r) => !r.supplierId && !!productTypeId && r.productTypeId === productTypeId);
  return rule?.relief ?? settings.defaultRelief;
}

/**
 * SelfInspectionRelief.ApplyAsync: an accepted, unused self-inspection of the same supplier, order
 * and item, reviewed within the valid days, is taken by the new incoming inspection; with relief,
 * AQL sampling and no tightened state, it samples on reduced inspection (and is not counted in switching).
 */
export function takeSelfInspection(db: MockDb, i: Pick<MockInspection, 'supplierId' | 'orderNo' | 'itemNo'>, sampling: SamplingSettings, severity: AqlSeverity | null): { self: MockSelfInspection; reduced: boolean } | null {
  if (!i.supplierId || !i.orderNo.trim()) return null;
  const since = new Date(Date.now() - Math.max(1, db.selfSettings.validDays) * 86_400_000).toISOString();
  const self = db.selfInspections
    .filter((s) => s.supplierId === i.supplierId && s.status === 'Accepted' && !s.usedByInspectionId && s.orderNo === i.orderNo && s.itemNo === i.itemNo && !!s.reviewedAt && s.reviewedAt >= since)
    .sort((a, b) => (b.reviewedAt ?? '').localeCompare(a.reviewedAt ?? ''))[0];
  if (!self) return null;
  return { self, reduced: self.relief !== 'None' && sampling.method === 'Aql' && severity !== 'Tightened' };
}

/** The scorecard column: reviewed in the period, per supplier (apart from the score). */
export function selfInspectionScores(db: MockDb, u: MockUser, from: string, to: string, siteId?: Id, supplierId?: Id, productTypeId?: Id, itemNo?: string): Map<Id, SelfInspectionScore> {
  const out = new Map<Id, SelfInspectionScore>();
  for (const s of db.selfInspections) {
    if ((s.status !== 'Accepted' && s.status !== 'Rejected') || !s.reviewedAt) continue;
    const day = s.reviewedAt.slice(0, 10);
    if (day < from || day > to) continue;
    if (!(seesAllSites(u) || u.siteIds.includes(s.siteId)) || (siteId && s.siteId !== siteId) || (supplierId && s.supplierId !== supplierId) || (productTypeId && s.productTypeId !== productTypeId) || (itemNo && s.itemNo !== itemNo)) continue;
    const row = out.get(s.supplierId) ?? { reviewed: 0, accepted: 0, rejected: 0, acceptanceRate: null, disagreements: 0 };
    row.reviewed += 1;
    if (s.status === 'Accepted') {
      row.accepted += 1;
      if (db.inspections.find((x) => x.id === s.usedByInspectionId)?.result === 'Fail') row.disagreements += 1;
    } else row.rejected += 1;
    row.acceptanceRate = Math.round((1000 * row.accepted) / row.reviewed) / 10;
    out.set(s.supplierId, row);
  }
  return out;
}

function assess(s: MockSelfInspection) {
  const facts = factsOf(s.answers);
  const state = checklistState(s.content, facts);
  return { facts, state };
}

function toDto(db: MockDb, s: MockSelfInspection, u: MockUser, today: string = todayIso()): SelfInspection {
  const external = u.isExternal;
  const site = db.sites.find((x) => x.id === s.siteId);
  const { facts, state } = assess(s);
  const name = (id: Id | null) => db.users.find((x) => x.id === id)?.name ?? '';
  const used = !external && s.usedByInspectionId ? db.inspections.find((x) => x.id === s.usedByInspectionId) : undefined;
  const docs = applicable(db, { itemNo: s.itemNo, inspectionTypeId: s.inspectionTypeId, productTypeId: s.productTypeId, content: s.content, siteId: s.siteId })
    .filter((x) => x.d.shareWithSupplier)
    .map(({ d, r }) => ({ id: d.id, number: d.number, title: d.title, revision: r.revision }));
  return {
    id: s.id,
    number: s.number,
    siteId: s.siteId,
    siteCode: site?.code ?? '',
    siteName: site?.name ?? '',
    supplierId: s.supplierId,
    supplierName: db.suppliers.find((x) => x.id === s.supplierId)?.name ?? '',
    orderNo: s.orderNo,
    itemNo: s.itemNo,
    itemName: s.itemName,
    quantity: s.quantity,
    unit: s.unit,
    shipDate: s.shipDate,
    dueDate: s.dueDate,
    overdue: selfOverdue(s, today),
    instructions: s.instructions,
    templateId: s.templateId,
    templateName: s.templateName,
    templateVersion: s.templateVersion,
    content: s.content,
    status: s.status,
    result: s.result,
    performedBy: s.performedBy,
    supplierComment: s.supplierComment,
    returnComment: s.returnComment,
    submittedAt: s.submittedAt,
    reviewedAt: s.reviewedAt,
    reviewedByName: external || !s.reviewedById ? null : name(s.reviewedById),
    reviewComment: s.reviewComment,
    relief: s.relief,
    usedByInspection: used ? linkedInspection(used) : null,
    answers: s.answers.map(({ answeredAt: _a, answeredById: _b, ...a }) => (void _a, void _b, a)),
    photos: s.photos.map((p) => ({ id: p.id, itemId: p.itemId, uploadedAt: p.uploadedAt })),
    hiddenItemIds: [...state.hiddenItems],
    missing: working(s) ? missingOf(s.content, state, facts, new Set(s.photos.map((p) => p.itemId).filter((x): x is string => !!x))) : [],
    documents: docs,
    createdByName: external ? '' : name(s.createdById),
    createdAt: s.createdAt,
    history: external ? [] : db.audit.filter((a) => a.entityType === 'SupplierInspection' && a.entityId === s.id).map((a) => ({ at: a.at, userName: a.userName, action: a.action, text: a.text })),
    version: s.version,
    can: { canAnswer: canAnswer(s, u), canSubmit: canAnswer(s, u), canReview: canReview(s, u), canCancel: canCancel(s, u) },
  };
}

function toListItem(db: MockDb, s: MockSelfInspection, today: string, external: boolean): SelfInspectionListItem {
  return {
    id: s.id,
    number: s.number,
    siteId: s.siteId,
    siteCode: db.sites.find((x) => x.id === s.siteId)?.code ?? '',
    supplierId: s.supplierId,
    supplierName: db.suppliers.find((x) => x.id === s.supplierId)?.name ?? '',
    orderNo: s.orderNo,
    itemNo: s.itemNo,
    itemName: s.itemName,
    quantity: s.quantity,
    unit: s.unit,
    shipDate: s.shipDate,
    dueDate: s.dueDate,
    status: s.status,
    result: s.result,
    relief: s.relief,
    overdue: selfOverdue(s, today),
    templateName: s.templateName,
    usedByInspectionNumber: external ? null : (db.inspections.find((x) => x.id === s.usedByInspectionId)?.number ?? null),
    submittedAt: s.submittedAt,
    createdAt: s.createdAt,
  };
}

// ----- Notifications (RecordNotifier) -----

const T: Record<LanguageCode, Record<string, string>> = {
  en: {
    'assigned.title': 'DAFA asks for self-inspection {0} before shipment',
    'assigned.intro': 'Please inspect the lot with the checklist DAFA assigned and submit the result before you ship.',
    'submitted.title': 'Self-inspection {0} from {1} is ready for review',
    'submitted.intro': '{0} submitted a self-inspection before shipment with the result {1}.',
    'reviewed.title': 'Self-inspection {0}: {1}',
    'reviewed.intro': 'DAFA reviewed your self-inspection: {0}.',
    accepted: 'accepted',
    rejected: 'rejected',
    returned: 'sent back for correction',
  },
  da: {
    'assigned.title': 'DAFA beder om egenkontrol {0} før afsendelse',
    'assigned.intro': 'Kontrollér partiet med den tjekliste, DAFA har tildelt, og indsend resultatet før afsendelse.',
    'submitted.title': 'Egenkontrol {0} fra {1} er klar til vurdering',
    'submitted.intro': '{0} har indsendt en egenkontrol før afsendelse med resultatet {1}.',
    'reviewed.title': 'Egenkontrol {0}: {1}',
    'reviewed.intro': 'DAFA har vurderet jeres egenkontrol: {0}.',
    accepted: 'godkendt',
    rejected: 'afvist',
    returned: 'sendt tilbage til rettelse',
  },
  pl: {
    'assigned.title': 'DAFA prosi o kontrolę własną {0} przed wysyłką',
    'assigned.intro': 'Prosimy skontrolować partię według listy kontrolnej przypisanej przez DAFA i przesłać wynik przed wysyłką.',
    'submitted.title': 'Kontrola własna {0} od {1} czeka na ocenę',
    'submitted.intro': '{0} przesłał(a) kontrolę własną przed wysyłką z wynikiem {1}.',
    'reviewed.title': 'Kontrola własna {0}: {1}',
    'reviewed.intro': 'DAFA oceniła Waszą kontrolę własną: {0}.',
    accepted: 'zaakceptowana',
    rejected: 'odrzucona',
    returned: 'odesłana do poprawy',
  },
  it: {
    'assigned.title': "DAFA chiede l'autocontrollo {0} prima della spedizione",
    'assigned.intro': 'Controllate il lotto con la checklist assegnata da DAFA e inviate il risultato prima della spedizione.',
    'submitted.title': "L'autocontrollo {0} di {1} è pronto per la revisione",
    'submitted.intro': '{0} ha inviato un autocontrollo prima della spedizione con il risultato {1}.',
    'reviewed.title': 'Autocontrollo {0}: {1}',
    'reviewed.intro': 'DAFA ha valutato il vostro autocontrollo: {0}.',
    accepted: 'accettato',
    rejected: 'respinto',
    returned: 'rimandato per correzione',
  },
};
const t = (lang: LanguageCode, key: string, ...args: string[]) => (T[lang][key] ?? T.en[key] ?? key).replace(/\{(\d)\}/g, (m, n: string) => args[Number(n)] ?? m);
const facts = (s: MockSelfInspection) => `${s.orderNo} · ${[s.itemNo, s.itemName].filter(Boolean).join(' ')} · ${s.quantity} ${s.unit} · ${s.dueDate}`;
const link = (s: MockSelfInspection) => `/self-inspections/${s.id}`;

const siteManagers = (db: MockDb, siteId: Id): Id[] =>
  db.users.filter((x) => x.active && !x.isExternal && x.roles.includes('QcManager') && x.siteIds.includes(siteId)).map((x) => x.id);

// ----- Endpoints -----

type SelfApi = Pick<
  Api,
  | 'getSelfInspections'
  | 'exportSelfInspections'
  | 'getSelfInspection'
  | 'createSelfInspection'
  | 'reviewSelfInspection'
  | 'cancelSelfInspection'
  | 'getSelfInspectionSettings'
  | 'saveSelfInspectionSettings'
  | 'getSupplierSelfInspections'
  | 'getSupplierSelfInspection'
  | 'answerSelfInspection'
  | 'addSelfInspectionPhoto'
  | 'deleteSelfInspectionPhoto'
  | 'submitSelfInspection'
>;

const csvCell = (v: string | number | null | undefined) => {
  const x = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(x) ? `'${x}` : x;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const ORDER = (s: MockSelfInspection) => (s.status === 'Submitted' ? 0 : working(s) ? 1 : 2);

export function selfInspectionsApi(ctx: MockContext): SelfApi {
  const { db } = ctx;
  const internal = () => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'This is for DAFA users.');
    return u;
  };
  const supplier = () => {
    const u = ctx.user();
    if (!u.isExternal || !u.supplierId) fail(403, 'Forbidden', 'This is for supplier users only.');
    return u;
  };
  const findInternal = (id: Id, u: MockUser) => {
    const s = db.selfInspections.find((x) => x.id === id);
    if (!s || !canSeeSite(u, s.siteId)) return fail(404, 'Not found', 'The self-inspection was not found.');
    return s;
  };
  const findSupplier = (id: Id, u: MockUser) => db.selfInspections.find((x) => x.id === id && x.supplierId === u.supplierId && x.status !== 'Cancelled') ?? fail(404, 'Not found', 'The self-inspection was not found.');
  const forbid = (cond: boolean, message: string) => {
    if (!cond) fail(403, 'Forbidden', message);
  };
  const checkVersion = (s: MockSelfInspection, version: Id) => {
    if (version !== s.version) fail(409, 'Conflict', 'Someone else changed this self-inspection. Reload to see the latest version.');
  };
  const touch = (s: MockSelfInspection) => {
    s.updatedAt = nowIso();
    s.version = newId();
  };
  const audit = (s: MockSelfInspection, action: string, text: string) => ctx.audit('SupplierInspection', s.id, action, text, { siteId: s.siteId });
  const start = (s: MockSelfInspection) => {
    if (s.status === 'Assigned') {
      s.status = 'InProgress';
      s.startedAt = nowIso();
    }
  };

  const filtered = (query: SelfInspectionQuery, rows: MockSelfInspection[]) => {
    const statuses = (query.status ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const q = query.q?.trim().toLowerCase() ?? '';
    return rows
      .filter((s) => (statuses.length === 0 || statuses.includes(s.status)) && (!query.siteId || s.siteId === query.siteId) && (!query.supplierId || s.supplierId === query.supplierId))
      .filter((s) => !q || [s.number, s.orderNo, s.itemNo, s.itemName].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => ORDER(a) - ORDER(b) || (ORDER(a) === 1 ? a.dueDate.localeCompare(b.dueDate) : 0) || b.createdAt.localeCompare(a.createdAt));
  };
  const page = (rows: MockSelfInspection[], query: SelfInspectionQuery, external: boolean) => {
    const p = Math.max(1, query.page ?? 1);
    const size = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? 50));
    const today = todayIso();
    return { items: rows.slice((p - 1) * size, p * size).map((s) => toListItem(db, s, today, external)), total: rows.length, page: p, pageSize: size };
  };

  return {
    getSelfInspections: async (query = {}) => {
      const u = internal();
      return page(filtered(query, db.selfInspections.filter((s) => canSeeSite(u, s.siteId))), query, false);
    },

    exportSelfInspections: async (query = {}) => {
      const u = internal();
      const today = todayIso();
      const head = ['Number', 'Site', 'Supplier', 'Order', 'Item', 'Item name', 'Quantity', 'Unit', 'Ship date', 'Due date', 'Status', 'Result', 'Relief', 'Checklist', 'Incoming inspection', 'Submitted (UTC)'];
      const lines = filtered(query, db.selfInspections.filter((s) => canSeeSite(u, s.siteId))).map((s) => {
        const i = toListItem(db, s, today, false);
        return [i.number, i.siteCode, i.supplierName, i.orderNo, i.itemNo, i.itemName, i.quantity, i.unit, i.shipDate, i.dueDate, i.status, i.result, i.relief, i.templateName, i.usedByInspectionNumber, i.submittedAt?.slice(0, 16).replace('T', ' ')].map(csvCell).join(';');
      });
      const csv = '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
      return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName: `self-inspections-${todayIso()}.csv` };
    },

    getSelfInspection: async (id) => {
      const u = internal();
      return toDto(db, findInternal(id, u), u);
    },

    createSelfInspection: async (input) => {
      const u = internal();
      forbid(canAssignSelf(u), 'Only QC managers and administrators assign self-inspections to suppliers.');
      const today = todayIso();
      let siteId: Id;
      let supplierId: Id | null = input.supplierId ?? null;
      let orderNo = input.orderNo?.trim() ?? '';
      let itemNo = input.itemNo?.trim() ?? '';
      let itemName = input.itemName?.trim() ?? '';
      let quantity = input.quantity ?? 0;
      let unit = input.unit?.trim().slice(0, 16) || 'pcs';
      let productTypeCode: string | null = null;
      if (input.orderId) {
        const order = db.orders.find((o) => o.id === input.orderId) ?? fail(404, 'Not found', 'The order was not found.');
        forbid(canSeeSite(u, order.siteId), 'You do not have access to this site.');
        if (order.kind !== 'Purchase') invalid('orderId', 'Choose a purchase order.');
        siteId = order.siteId;
        orderNo = order.orderNo;
        itemNo = order.itemNo;
        itemName = order.itemName;
        quantity = input.quantity ?? order.quantity;
        unit = input.unit?.trim().slice(0, 16) || order.unit;
        productTypeCode = order.productTypeCode;
        supplierId = input.supplierId ?? db.suppliers.find((x) => x.number === order.supplierNumber)?.id ?? null;
      } else {
        if (!input.siteId) return invalid('siteId', 'Choose the receiving site.');
        forbid(canSeeSite(u, input.siteId), 'You do not have access to this site.');
        if (!db.sites.some((x) => x.id === input.siteId && x.isActive)) invalid('siteId', 'Choose the receiving site.');
        siteId = input.siteId;
      }
      if (!supplierId || !db.suppliers.some((x) => x.id === supplierId && x.isActive)) invalid('supplierId', 'Choose the supplier.');
      if (!orderNo) invalid('orderNo', 'Give the purchase order number.');
      if (orderNo.length > 64 || itemNo.length > 64 || itemName.length > 300) invalid('orderNo', 'Order and item number are at most 64 characters.');
      if (!itemNo && !itemName) invalid('itemNo', 'Give the item.');
      if (!(quantity > 0 && quantity <= 100_000_000)) invalid('quantity', 'Give the quantity to ship.');
      if ((input.instructions ?? '').length > 2000) invalid('instructions', 'Instructions can be at most 2000 characters.');
      const template = input.templateId ? db.templates.find((x) => x.id === input.templateId && x.status === 'Published') : undefined;
      if (!template) return invalid('templateId', 'Choose a published checklist.');
      const due = input.dueDate ?? (input.shipDate && input.shipDate > today ? input.shipDate : addDays(today, 7));
      if (due < today) invalid('dueDate', 'The due date cannot be in the past.');
      if (due > addDays(today, 366)) invalid('dueDate', 'The due date can be at most a year ahead.');
      const types = db.inspectionTypes.filter((x) => template.inspectionTypeIds.includes(x.id));
      const inspectionTypeId = types.find((x) => x.orderKind === 'Purchase')?.id ?? types[0]?.id ?? '';
      productTypeCode ??= db.items.find((x) => x.number === itemNo)?.productTypeCode ?? null;
      const productTypeId = productTypeCode ? (db.productTypes.find((p) => p.code === productTypeCode!.trim().toUpperCase())?.id ?? null) : null;
      // The checklist as it is now; signatures are not required from suppliers and rules notify nobody.
      const content = normalizeContent(structuredClone(template.content));
      applySpecifications(db, content, productTypeId);
      for (const item of content.sections.flatMap((x) => x.items)) {
        if (item.type === 'Signature') item.required = false;
        for (const rule of item.rules ?? []) {
          rule.notifyUserIds = [];
          rule.notifyRoles = [];
        }
      }
      const year = new Date().getUTCFullYear();
      const seq = db.selfInspections.filter((x) => x.number.startsWith(`SSI-${year}-`)).length + 1;
      const now = nowIso();
      const s: MockSelfInspection = {
        id: newId(),
        number: `SSI-${year}-${String(seq).padStart(5, '0')}`,
        siteId,
        supplierId: supplierId!,
        inspectionTypeId,
        templateId: template.id,
        templateName: template.name,
        templateVersion: template.version,
        content,
        orderNo,
        itemNo,
        itemName,
        productTypeId,
        quantity,
        unit,
        shipDate: input.shipDate ?? null,
        dueDate: due,
        instructions: input.instructions?.trim() || null,
        status: 'Assigned',
        result: 'None',
        performedBy: null,
        supplierComment: null,
        returnComment: null,
        startedAt: null,
        submittedAt: null,
        submittedById: null,
        reviewedAt: null,
        reviewedById: null,
        reviewComment: null,
        relief: 'None',
        usedByInspectionId: null,
        answers: [],
        photos: [],
        createdAt: now,
        createdById: u.id,
        updatedAt: now,
        version: newId(),
      };
      db.selfInspections.push(s);
      const supplierName = db.suppliers.find((x) => x.id === s.supplierId)?.name ?? '';
      audit(s, 'Assigned', `Self-inspection ${s.number} assigned to ${supplierName} for order ${s.orderNo} (${s.templateName} v${s.templateVersion}), due ${s.dueDate}.`);
      notifyFlow(db, 'SelfInspectionAssigned', supplierUsers(db, s.supplierId).map((x) => x.id), u, link(s), (lang) => t(lang, 'assigned.title', s.number), (lang) => `${t(lang, 'assigned.intro')} ${facts(s)}${s.instructions ? ` “${s.instructions}”` : ''}`);
      return toDto(db, s, u);
    },

    reviewSelfInspection: async (id, input) => {
      const u = internal();
      const s = findInternal(id, u);
      forbid(canReview(s, u), 'Only a QC manager of the receiving site can review a submitted self-inspection.');
      checkVersion(s, input.version);
      if (!['Accept', 'Return', 'Reject'].includes(input.decision)) invalid('decision', 'Accept, return or reject.');
      const comment = input.comment?.trim() || null;
      if ((comment ?? '').length > 2000) invalid('comment', 'Comment can be at most 2000 characters.');
      if (input.decision !== 'Accept' && !comment) invalid('comment', 'Say why.');
      let key: 'accepted' | 'rejected' | 'returned';
      if (input.decision === 'Return') {
        s.status = 'InProgress';
        s.returnComment = comment;
        key = 'returned';
        audit(s, 'Returned', `Self-inspection ${s.number} sent back to the supplier: ${comment}`);
      } else {
        s.status = input.decision === 'Accept' ? 'Accepted' : 'Rejected';
        s.reviewedAt = nowIso();
        s.reviewedById = u.id;
        s.reviewComment = comment;
        if (input.decision === 'Accept') {
          // A failed self-inspection is accepted as information only: it never reduces the incoming inspection.
          s.relief = s.result === 'Fail' ? 'None' : matchRelief(db.selfSettings, s.supplierId, s.productTypeId);
          key = 'accepted';
          const how = s.relief === 'Reduced' ? 'reduced' : s.relief === 'Replace' ? 'replaced' : 'as usual';
          audit(s, 'Accepted', `Self-inspection ${s.number} accepted (incoming inspection: ${how})${comment ? `: ${comment}` : '.'}`);
        } else {
          s.relief = 'None';
          key = 'rejected';
          audit(s, 'Rejected', `Self-inspection ${s.number} rejected: ${comment}`);
        }
      }
      touch(s);
      const note = key === 'returned' ? s.returnComment : s.reviewComment;
      notifyFlow(db, 'SelfInspectionReviewed', supplierUsers(db, s.supplierId).map((x) => x.id), u, link(s), (lang) => t(lang, 'reviewed.title', s.number, t(lang, key)), (lang) => `${t(lang, 'reviewed.intro', t(lang, key))} ${facts(s)}${note ? ` “${note}”` : ''}`);
      return toDto(db, s, u);
    },

    cancelSelfInspection: async (id, input) => {
      const u = internal();
      const s = findInternal(id, u);
      forbid(canCancel(s, u), 'Only a QC manager of the receiving site can cancel an open self-inspection.');
      checkVersion(s, input.version);
      s.status = 'Cancelled';
      s.reviewComment = input.comment?.trim() || null;
      touch(s);
      audit(s, 'Cancelled', `Self-inspection ${s.number} cancelled${s.reviewComment ? `: ${s.reviewComment}` : '.'}`);
      return toDto(db, s, u);
    },

    getSelfInspectionSettings: async () => {
      const u = internal();
      forbid(u.roles.includes('Admin'), 'Only administrators change the self-inspection rules.');
      return db.selfSettings;
    },

    saveSelfInspectionSettings: async (input) => {
      const u = internal();
      forbid(u.roles.includes('Admin'), 'Only administrators change the self-inspection rules.');
      if (!RELIEF_KINDS.includes(input.defaultRelief)) invalid('defaultRelief', 'Choose none, reduced or replace.');
      if (!(input.validDays >= 1 && input.validDays <= 365)) invalid('validDays', 'Valid for 1 to 365 days.');
      const rules = input.rules ?? [];
      if (rules.length > 200) invalid('rules', 'At most 200 rules.');
      if (rules.some((r) => !RELIEF_KINDS.includes(r.relief))) invalid('rules', 'Choose none, reduced or replace for every rule.');
      if (rules.some((r) => !r.supplierId && !r.productTypeId)) invalid('rules', 'A rule names a supplier, a product type or both.');
      if (rules.some((r) => (r.supplierId && !db.suppliers.some((x) => x.id === r.supplierId)) || (r.productTypeId && !db.productTypes.some((x) => x.id === r.productTypeId)))) invalid('rules', 'A rule names an unknown supplier or product type.');
      const keys = rules.map((r) => `${r.supplierId ?? ''}|${r.productTypeId ?? ''}`);
      if (new Set(keys).size !== keys.length) invalid('rules', 'Each supplier and product type has one rule.');
      db.selfSettings = { defaultRelief: input.defaultRelief, validDays: Math.round(input.validDays), rules: rules.map((r) => ({ supplierId: r.supplierId ?? null, productTypeId: r.productTypeId ?? null, relief: r.relief })) };
      ctx.audit('Settings', null, 'Self-inspection rules changed', `Self-inspection relief: default ${db.selfSettings.defaultRelief}, ${db.selfSettings.rules.length} rule(s), valid ${db.selfSettings.validDays} days.`);
      return db.selfSettings;
    },

    getSupplierSelfInspections: async (query = {}) => {
      const u = supplier();
      return page(filtered(query, db.selfInspections.filter((s) => s.supplierId === u.supplierId && s.status !== 'Cancelled')), query, true);
    },

    getSupplierSelfInspection: async (id) => {
      const u = supplier();
      return toDto(db, findSupplier(id, u), u);
    },

    answerSelfInspection: async (id, itemId, input) => {
      const u = supplier();
      const s = findSupplier(id, u);
      forbid(canAnswer(s, u), 'This self-inspection cannot be changed now.');
      const item = s.content.sections.flatMap((x) => x.items).find((x) => x.id === itemId) ?? fail(404, 'Not found', 'The checklist item was not found.');
      const given = input.outcome ?? 'None';
      if (given === 'NotApplicable' && item.required && item.type !== 'PassFail' && item.type !== 'YesNo') invalid('outcome', 'This item must be answered.');
      const choices = [...new Set(input.choices ?? [])];
      if (choices.some((c) => !item.choices.some((x) => x.id === c))) invalid('choices', 'Unknown choice.');
      if ((item.type === 'SingleChoice' || item.type === 'YesNo') && choices.length > 1) invalid('choices', 'Choose one option.');
      if ((input.textValue ?? '').length > 4000) invalid('textValue', 'Text can be at most 4000 characters.');
      if ((input.comment ?? '').length > 2000) invalid('comment', 'Comment can be at most 2000 characters.');
      const number = isNumeric(item.type) ? (input.numberValue ?? null) : null;
      const textValue = input.textValue?.trim() || null;
      const outcome = evaluate(item, given, number, textValue, choices, s.photos.some((p) => p.itemId === itemId), false);
      const empty = outcome === 'None' && number === null && !textValue && choices.length === 0 && !input.comment?.trim();
      s.answers = s.answers.filter((a) => a.itemId !== itemId);
      if (!empty) {
        s.answers.push({ itemId, outcome, numberValue: number, textValue: item.type === 'Text' || item.type === 'Date' || item.type === 'Time' ? textValue : null, choices, comment: input.comment?.trim() || null, answeredAt: nowIso(), answeredById: u.id });
      }
      start(s);
      touch(s);
      return toDto(db, s, u);
    },

    addSelfInspectionPhoto: async (id, file, itemId) => {
      const u = supplier();
      const s = findSupplier(id, u);
      forbid(canAnswer(s, u), 'This self-inspection cannot be changed now.');
      if (!isImage(file)) invalid('file', 'Upload a JPEG, PNG or WebP photo.');
      const maxMb = db.general.maxUploadMb;
      if (file.size > Math.min(MAX_PHOTO_BYTES, maxMb * 1024 * 1024)) invalid('file', `The photo is too large (at most ${maxMb} MB).`);
      const item = itemId ? s.content.sections.flatMap((x) => x.items).find((x) => x.id === itemId) : undefined;
      if (itemId && !item) invalid('itemId', 'The checklist item was not found.');
      if (s.photos.length >= MAX_SELF_PHOTOS) invalid('file', `A self-inspection can have at most ${MAX_SELF_PHOTOS} photos.`);
      s.photos.push({ id: newId(), itemId: itemId ?? null, uploadedAt: nowIso(), uploadedById: u.id, dataUrl: await toDataUrl(file) });
      // An information item is answered by its photo.
      if (item?.type === 'Info' && !s.answers.some((a) => a.itemId === item.id)) {
        s.answers.push({ itemId: item.id, outcome: 'Pass', numberValue: null, textValue: null, choices: [], comment: null, answeredAt: nowIso(), answeredById: u.id });
      }
      start(s);
      touch(s);
      return toDto(db, s, u);
    },

    deleteSelfInspectionPhoto: async (id, photoId) => {
      const u = supplier();
      const s = findSupplier(id, u);
      forbid(canAnswer(s, u), 'This self-inspection cannot be changed now.');
      const photo = s.photos.find((p) => p.id === photoId) ?? fail(404, 'Not found', 'The photo was not found.');
      s.photos = s.photos.filter((p) => p.id !== photoId);
      const item = photo.itemId ? s.content.sections.flatMap((x) => x.items).find((x) => x.id === photo.itemId) : undefined;
      if (item?.type === 'Info' && !s.photos.some((p) => p.itemId === item.id)) s.answers = s.answers.filter((a) => a.itemId !== item.id || !!a.comment);
      touch(s);
      return toDto(db, s, u);
    },

    submitSelfInspection: async (id, input) => {
      const u = supplier();
      const s = findSupplier(id, u);
      forbid(canAnswer(s, u), 'This self-inspection cannot be submitted now.');
      checkVersion(s, input.version);
      const performedBy = input.performedBy?.trim() ?? '';
      if (!performedBy) invalid('performedBy', 'Inspected by is required.');
      if (performedBy.length > 200) invalid('performedBy', 'Inspected by can be at most 200 characters.');
      if ((input.comment ?? '').length > 2000) invalid('comment', 'Comment can be at most 2000 characters.');
      const { facts: f, state } = assess(s);
      const left = missingOf(s.content, state, f, new Set(s.photos.map((p) => p.itemId).filter((x): x is string => !!x)));
      if (left.length > 0) invalid('answers', left.join(' '));
      s.result = s.content.sections.flatMap((x) => x.items).some((i) => !state.hiddenItems.has(i.id) && f.get(i.id)?.outcome === 'Fail') ? 'Fail' : 'Pass';
      s.status = 'Submitted';
      s.performedBy = performedBy;
      s.supplierComment = input.comment?.trim() || null;
      s.submittedAt = nowIso();
      s.submittedById = u.id;
      s.startedAt ??= s.submittedAt;
      touch(s);
      audit(s, 'Submitted', `Self-inspection ${s.number} submitted by ${s.performedBy} with the result ${s.result}.`);
      const supplierName = db.suppliers.find((x) => x.id === s.supplierId)?.name ?? '';
      notifyFlow(db, 'SelfInspectionSubmitted', [...siteManagers(db, s.siteId), s.createdById], u, link(s), (lang) => t(lang, 'submitted.title', s.number, supplierName), (lang) => `${t(lang, 'submitted.intro', u.name, s.result)} ${facts(s)}${s.supplierComment ? ` “${s.supplierComment}”` : ''}`);
      return toDto(db, s, u);
    },
  };
}

/** Photo address for an <img>: internal users of the site, or the supplier's own users. */
export function selfInspectionPhotoUrl(db: MockDb, u: MockUser | undefined, id: Id, photoId: Id): string {
  if (!u) return '';
  const s = db.selfInspections.find((x) => x.id === id);
  if (!s) return '';
  const visible = u.isExternal ? u.supplierId === s.supplierId : canSeeSite(u, s.siteId);
  return visible ? (s.photos.find((p) => p.id === photoId)?.dataUrl ?? '') : '';
}

export { SELF_INSPECTION_STATUSES };
