// The supplier portal in the mock (SupplierPortalService.cs) and sharing an inspection with its
// supplier (InspectionService.ShareAsync). A supplier user sees only their own supplier's data;
// anything else is "not found".
import type { Api } from '../api';
import type {
  CapaActionKind,
  Id,
  LanguageCode,
  Paged,
  Severity,
  SupplierCapa,
  SupplierCapaActionInput,
  SupplierCapaSummary,
  SupplierDefect,
  SupplierInspection,
  Text,
} from '../types';
import { CAPA_ACTION_KINDS, SEVERITIES } from '../types';
import { addAudit, canSeeSite, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { addDays, todayIso, type MockCapa, type MockCapaAction } from './capas';
import { assess, canShare, counts, toDto, type MockInspection } from './inspections';
import { notifyInspectionShared, notifySupplierUpdated, type SupplierUpdateWhat } from './supplierNotify';

const name = (t: Text | undefined, lang: LanguageCode) => (t ? (t[lang] ?? '') || t.en : '');
const short = (text: string) => (text.length <= 80 ? text : `${text.slice(0, 77)}...`);
const KIND_ORDER: Record<CapaActionKind, number> = { Containment: 0, Corrective: 1, Preventive: 2 };
const canAnswer = (c: MockCapa) => c.status === 'Open' || c.status === 'InProgress';

function page<T>(items: T[], pageNo = 1, pageSize = 50, max = 500): Paged<T> {
  const p = Math.max(1, pageNo);
  const size = Math.min(max, Math.max(1, pageSize));
  return { items: items.slice((p - 1) * size, p * size), total: items.length, page: p, pageSize: size };
}

type SupplierApi = Pick<
  Api,
  | 'getSupplierSummary'
  | 'getSupplierInspections'
  | 'getSupplierInspection'
  | 'getSupplierDefects'
  | 'getSupplierCapas'
  | 'getSupplierCapa'
  | 'respondSupplierCapa'
  | 'addSupplierCapaAction'
  | 'updateSupplierCapaAction'
  | 'completeSupplierCapaAction'
  | 'deleteSupplierCapaAction'
  | 'shareInspection'
>;

/** Shared inspections of the supplier. */
export const sharedInspections = (db: MockDb, supplierId: Id) => db.inspections.filter((i) => i.supplierId === supplierId && !!i.sharedWithSupplierAt);
const visibleDefects = (i: MockInspection, supplierId: Id) => i.defects.filter((d) => d.supplierId === null || d.supplierId === supplierId);
/** A photo is hidden when it belongs to a defect of another supplier. */
export const visiblePhotos = (i: MockInspection, supplierId: Id) => {
  const ids = new Set(visibleDefects(i, supplierId).map((d) => d.id));
  return i.photos.filter((p) => !p.defectId || ids.has(p.defectId));
};

export function supplierApi(ctx: MockContext): SupplierApi {
  const { db } = ctx;
  const supplier = (): MockUser & { supplierId: Id } => {
    const u = ctx.user();
    if (!u.isExternal || !u.supplierId || !u.roles.includes('Supplier')) fail(403, 'Forbidden', 'This is for supplier users only.');
    return u as MockUser & { supplierId: Id };
  };
  const siteName = (id: Id) => db.sites.find((s) => s.id === id)?.legalEntity ?? '';
  const typeName = (id: Id, lang: LanguageCode) => name(db.inspectionTypes.find((t) => t.id === id)?.name, lang);
  const defectTypeName = (id: Id | null, lang: LanguageCode) => (id ? name(db.defectCategories.flatMap((c) => c.types).find((t) => t.id === id)?.name, lang) : '');
  const supplierUserIds = (sid: Id) => new Set(db.users.filter((u) => u.isExternal && u.supplierId === sid).map((u) => u.id));
  const escalated = (sid: Id) => db.capas.filter((c) => c.supplierId === sid && c.supplierEscalated);
  const findCapa = (id: Id, sid: Id) => escalated(sid).find((c) => c.id === id) ?? fail(404, 'Not found', 'The CAPA was not found.');
  const findOwnAction = (c: MockCapa, actionId: Id, sid: Id): MockCapaAction => {
    const a = c.actions.find((x) => x.id === actionId) ?? fail(404, 'Not found', 'The action was not found.');
    if (!supplierUserIds(sid).has(a.ownerId)) fail(403, 'Forbidden', 'Only DAFA can change this action.');
    return a;
  };
  const forbid = (ok: boolean, detail: string) => {
    if (!ok) fail(403, 'Forbidden', detail);
  };
  const touch = (c: MockCapa) => {
    c.updatedAt = nowIso();
    c.version = newId();
  };
  const toDefect = (i: MockInspection, d: MockInspection['defects'][number], lang: LanguageCode): SupplierDefect => ({
    id: d.id,
    inspectionId: i.id,
    inspectionNumber: i.number,
    orderNo: i.orderNo,
    itemNo: i.itemNo,
    itemName: i.itemName,
    itemId: d.itemId,
    defectTypeName: defectTypeName(d.defectTypeId, lang),
    description: d.description,
    severity: d.severity,
    quantity: d.quantity,
    disposition: d.disposition,
    createdAt: d.createdAt,
  });
  const toSummary = (c: MockCapa): SupplierCapaSummary => ({
    id: c.id,
    number: c.number,
    title: c.title,
    siteName: siteName(c.siteId),
    status: c.status,
    severity: c.severity,
    dueDate: c.dueDate,
    overdue: c.status !== 'Closed' && c.dueDate < todayIso(),
    escalatedAt: c.supplierEscalatedAt,
    supplierReference: c.supplierReference,
    answered: !!c.supplierResponse?.trim(),
    inspectionNumber: db.inspections.find((i) => i.id === c.inspectionId)?.number ?? null,
    actionsTotal: c.actions.length,
    actionsOpen: c.actions.filter((a) => !a.completedAt).length,
  });
  const toCapa = (c: MockCapa, sid: Id): SupplierCapa => {
    const today = todayIso();
    const mine = supplierUserIds(sid);
    const userOf = (id: Id) => db.users.find((u) => u.id === id);
    const inspection = db.inspections.find((i) => i.id === c.inspectionId);
    const shared = !!inspection && inspection.supplierId === sid && !!inspection.sharedWithSupplierAt;
    const defect = db.inspections.flatMap((i) => i.defects).find((d) => d.id === c.defectId && (d.supplierId === null || d.supplierId === sid));
    const answer = canAnswer(c);
    return {
      id: c.id,
      number: c.number,
      title: c.title,
      problem: c.problem,
      rootCause: c.rootCause,
      siteName: siteName(c.siteId),
      status: c.status,
      severity: c.severity,
      dueDate: c.dueDate,
      overdue: c.status !== 'Closed' && c.dueDate < today,
      contactName: userOf(c.ownerId)?.name ?? '',
      contactEmail: userOf(c.ownerId)?.email ?? '',
      inspectionId: shared ? inspection.id : null,
      inspectionNumber: inspection?.number ?? null,
      defectDescription: defect?.description ?? null,
      escalatedAt: c.supplierEscalatedAt,
      supplierReference: c.supplierReference,
      supplierResponse: c.supplierResponse ?? null,
      supplierRespondedAt: c.supplierRespondedAt ?? null,
      closedAt: c.closedAt,
      version: c.version,
      actions: [...c.actions]
        .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.createdAt.localeCompare(b.createdAt))
        .map((a) => ({
          id: a.id,
          kind: a.kind,
          description: a.description,
          // Names of DAFA staff stay internal: only the supplier's own people are named.
          ownerName: mine.has(a.ownerId) ? (userOf(a.ownerId)?.name ?? '') : '',
          dueDate: a.dueDate,
          done: !!a.completedAt,
          overdue: !a.completedAt && c.status !== 'Closed' && a.dueDate < today,
          completedAt: a.completedAt,
          completionNote: a.completionNote,
          mine: mine.has(a.ownerId),
        })),
      can: { canRespond: answer, canEditActions: answer },
    };
  };
  const applyAction = (a: MockCapaAction, c: MockCapa, input: SupplierCapaActionInput, isNew: boolean) => {
    const kind = input.kind ?? (isNew ? 'Corrective' : a.kind);
    if (!CAPA_ACTION_KINDS.includes(kind)) invalid('kind', 'Kind must be Containment, Corrective or Preventive.');
    const description = (input.description ?? '').trim();
    if (!description) invalid('description', 'Description is required.');
    if (description.length > 2000) invalid('description', 'Description can be at most 2000 characters.');
    const today = todayIso();
    const due = input.dueDate ?? (isNew ? (c.dueDate < today ? today : c.dueDate) : a.dueDate);
    if (isNew || due !== a.dueDate) {
      if (due < today) invalid('dueDate', 'The due date cannot be in the past.');
      if (due > addDays(today, 731)) invalid('dueDate', 'The due date can be at most two years ahead.');
    }
    a.kind = kind;
    a.description = description;
    a.dueDate = due;
  };
  const supplierName = (u: MockUser) => db.suppliers.find((s) => s.id === u.supplierId)?.name ?? '';
  const changed = (c: MockCapa, u: MockUser, what: SupplierUpdateWhat) => {
    touch(c);
    notifySupplierUpdated(db, c, u, what);
  };

  return {
    getSupplierSummary: async () => {
      const u = supplier();
      const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
      const shared = sharedInspections(db, u.supplierId).filter((i) => (i.sharedWithSupplierAt ?? '') >= since);
      const open = escalated(u.supplierId).filter((c) => c.status !== 'Closed');
      const mine = supplierUserIds(u.supplierId);
      return {
        supplierName: supplierName(u),
        openCapas: open.length,
        capasToAnswer: open.filter((c) => canAnswer(c) && !c.supplierResponse?.trim()).length,
        openActions: open.flatMap((c) => c.actions).filter((a) => !a.completedAt && mine.has(a.ownerId)).length,
        inspectionsShared: shared.length,
        inspectionsFailed: shared.filter((i) => i.result === 'Fail').length,
      };
    },
    getSupplierInspections: async (query) => {
      const u = supplier();
      const q = (query?.q ?? '').trim().toLowerCase();
      const rows = sharedInspections(db, u.supplierId)
        .filter((i) => !query?.result || query.result === 'None' || i.result === query.result)
        .filter((i) => !q || [i.number, i.orderNo, i.itemNo, i.itemName].some((x) => x.toLowerCase().includes(q)))
        .sort((a, b) => (b.sharedWithSupplierAt ?? '').localeCompare(a.sharedWithSupplierAt ?? ''))
        .map((i) => ({
          id: i.id,
          number: i.number,
          siteName: siteName(i.siteId),
          inspectionTypeName: typeName(i.inspectionTypeId, u.language),
          orderNo: i.orderNo,
          itemNo: i.itemNo,
          itemName: i.itemName,
          lotSize: i.lotSize,
          sampleSize: i.sampleSize,
          status: i.status,
          result: i.result,
          defectCount: visibleDefects(i, u.supplierId).length,
          submittedAt: i.submittedAt,
          approvedAt: i.approvedAt,
          sharedAt: i.sharedWithSupplierAt!,
        }));
      return page(rows, query?.page, query?.pageSize);
    },
    getSupplierInspection: async (id) => {
      const u = supplier();
      const i = sharedInspections(db, u.supplierId).find((x) => x.id === id) ?? fail(404, 'Not found', 'The inspection was not found.');
      const defects = visibleDefects(i, u.supplierId);
      const view: SupplierInspection = {
        id: i.id,
        number: i.number,
        siteName: siteName(i.siteId),
        inspectionTypeName: typeName(i.inspectionTypeId, u.language),
        orderKind: i.orderKind,
        orderNo: i.orderNo,
        itemNo: i.itemNo,
        itemName: i.itemName,
        templateName: i.templateName,
        // Rules are internal (who is notified); the supplier sees the questions.
        content: { ...i.content, sections: i.content.sections.map((sec) => ({ ...sec, items: sec.items.map(({ rules: _r, ...item }) => (void _r, { ...item, rules: [] })) })) },
        lotSize: i.lotSize,
        sampleSize: i.sampleSize,
        status: i.status,
        result: i.result,
        submittedAt: i.submittedAt,
        approvedAt: i.approvedAt,
        sharedAt: i.sharedWithSupplierAt!,
        answers: i.answers.map((a) => ({ itemId: a.itemId, outcome: a.outcome, numberValue: a.numberValue, textValue: a.textValue, choices: [...a.choices], comment: a.comment })),
        defects: [...defects].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((d) => toDefect(i, d, u.language)),
        photos: visiblePhotos(i, u.supplierId).map((p) => ({ id: p.id, itemId: p.itemId, defectId: p.defectId, caption: p.caption, annotated: p.annotated, uploadedAt: p.uploadedAt })),
        counts: counts({ ...i, defects }),
        score: assess(i).score,
        hiddenItemIds: [...assess(i).state.hiddenItems],
        capas: escalated(u.supplierId)
          .filter((c) => c.inspectionId === i.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(toSummary),
      };
      return view;
    },
    getSupplierDefects: async (query) => {
      const u = supplier();
      const q = (query?.q ?? '').trim().toLowerCase();
      const severity = query?.severity && SEVERITIES.includes(query.severity) ? (query.severity as Severity) : null;
      const rows = sharedInspections(db, u.supplierId)
        .flatMap((i) => visibleDefects(i, u.supplierId).map((d) => ({ i, d })))
        .filter(({ d }) => (!severity || d.severity === severity) && (!q || d.description.toLowerCase().includes(q)))
        .sort((a, b) => b.d.createdAt.localeCompare(a.d.createdAt))
        .map(({ i, d }) => toDefect(i, d, u.language));
      return page(rows, query?.page, query?.pageSize);
    },
    getSupplierCapas: async (query) => {
      const u = supplier();
      const statuses = (query?.status ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const q = (query?.q ?? '').trim().toLowerCase();
      const rows = escalated(u.supplierId)
        .filter((c) => statuses.length === 0 || statuses.includes(c.status))
        .filter((c) => !q || c.number.toLowerCase().includes(q) || c.title.toLowerCase().includes(q))
        .sort((a, b) => Number(a.status === 'Closed') - Number(b.status === 'Closed') || a.dueDate.localeCompare(b.dueDate) || b.createdAt.localeCompare(a.createdAt))
        .map(toSummary);
      return page(rows, query?.page, query?.pageSize);
    },
    getSupplierCapa: async (id) => {
      const u = supplier();
      return toCapa(findCapa(id, u.supplierId), u.supplierId);
    },
    respondSupplierCapa: async (id, input) => {
      const u = supplier();
      const c = findCapa(id, u.supplierId);
      forbid(canAnswer(c), 'This CAPA cannot be changed now.');
      if (input.version !== c.version) fail(409, 'Conflict', 'Someone else changed this CAPA. Reload to see the latest version.');
      const reference = input.supplierReference?.trim() || null;
      const response = input.supplierResponse?.trim() || null;
      if ((reference ?? '').length > 100) invalid('supplierReference', 'Your reference can be at most 100 characters.');
      if ((response ?? '').length > 4000) invalid('supplierResponse', 'Your response can be at most 4000 characters.');
      const referenceChanged = reference !== c.supplierReference;
      const responseChanged = response !== (c.supplierResponse ?? null);
      if (!referenceChanged && !responseChanged) return toCapa(c, u.supplierId);
      if (referenceChanged) {
        ctx.audit('Capa', c.id, 'Supplier reference', `CAPA ${c.number}: the supplier's reference is now ${reference ?? 'empty'} (${supplierName(u)}).`);
        c.supplierReference = reference;
      }
      if (responseChanged) {
        ctx.audit('Capa', c.id, 'Supplier response', `CAPA ${c.number}: ${supplierName(u)} answered: ${short(response ?? '(removed)')}`);
        c.supplierResponse = response;
        c.supplierRespondedAt = response ? nowIso() : null;
      }
      changed(c, u, responseChanged ? 'response' : 'reference');
      return toCapa(c, u.supplierId);
    },
    addSupplierCapaAction: async (id, input) => {
      const u = supplier();
      const c = findCapa(id, u.supplierId);
      forbid(canAnswer(c), 'The actions of this CAPA cannot be changed now.');
      if (c.actions.length >= 50) invalid('actions', 'A CAPA can have at most 50 actions.');
      const a: MockCapaAction = { id: newId(), kind: 'Corrective', description: '', ownerId: u.id, dueDate: c.dueDate, completedAt: null, completedById: null, completionNote: null, createdAt: nowIso() };
      applyAction(a, c, input, true);
      c.actions.push(a);
      ctx.audit('Capa', c.id, 'Action added', `CAPA ${c.number}: ${a.kind} action "${short(a.description)}" by ${u.name} (${supplierName(u)}), due ${a.dueDate}.`);
      changed(c, u, 'action');
      return toCapa(c, u.supplierId);
    },
    updateSupplierCapaAction: async (id, actionId, input) => {
      const u = supplier();
      const c = findCapa(id, u.supplierId);
      const a = findOwnAction(c, actionId, u.supplierId);
      forbid(canAnswer(c), 'The actions of this CAPA cannot be changed now.');
      const before = `${a.kind}, ${short(a.description)}, due ${a.dueDate}`;
      applyAction(a, c, input, false);
      const after = `${a.kind}, ${short(a.description)}, due ${a.dueDate}`;
      if (before !== after) {
        ctx.audit('Capa', c.id, 'Action changed', `CAPA ${c.number}: action ${before} → ${after} (${supplierName(u)}).`);
        changed(c, u, 'actionChanged');
      }
      return toCapa(c, u.supplierId);
    },
    completeSupplierCapaAction: async (id, actionId, input) => {
      const u = supplier();
      const c = findCapa(id, u.supplierId);
      const a = findOwnAction(c, actionId, u.supplierId);
      forbid(canAnswer(c), 'This action cannot be changed now.');
      if ((input.note ?? '').length > 2000) invalid('note', 'Note can be at most 2000 characters.');
      if (input.done) {
        a.completedAt = nowIso();
        a.completedById = u.id;
        a.completionNote = input.note?.trim() || null;
        ctx.audit('Capa', c.id, 'Action done', `CAPA ${c.number}: action "${short(a.description)}" done by ${supplierName(u)}${a.completionNote ? `: ${a.completionNote}` : '.'}`);
      } else {
        a.completedAt = null;
        a.completedById = null;
        a.completionNote = null;
        ctx.audit('Capa', c.id, 'Action reopened', `CAPA ${c.number}: action "${short(a.description)}" is open again (${supplierName(u)}).`);
      }
      changed(c, u, input.done ? 'done' : 'reopened');
      return toCapa(c, u.supplierId);
    },
    deleteSupplierCapaAction: async (id, actionId) => {
      const u = supplier();
      const c = findCapa(id, u.supplierId);
      const a = findOwnAction(c, actionId, u.supplierId);
      forbid(canAnswer(c) && !a.completedAt, 'Only an open action of an open CAPA can be removed.');
      c.actions = c.actions.filter((x) => x.id !== a.id);
      ctx.audit('Capa', c.id, 'Action removed', `CAPA ${c.number}: action "${short(a.description)}" removed by ${u.name} (${supplierName(u)}).`);
      changed(c, u, 'removed');
      return toCapa(c, u.supplierId);
    },

    shareInspection: async (id, input) => {
      const u = ctx.user();
      if (u.isExternal) fail(403, 'Forbidden', 'This is for DAFA users only.');
      const i = db.inspections.find((x) => x.id === id && canSeeSite(u, x.siteId)) ?? fail(404, 'Not found', 'The inspection was not found.');
      forbid(canShare(i, u), 'Only a QC manager of the site can share an approved inspection with its supplier.');
      if (input.version !== i.version) fail(409, 'Conflict', 'Someone else changed this inspection. Reload to see the latest version.');
      const name = db.suppliers.find((s) => s.id === i.supplierId)?.name ?? '';
      if (input.shared && !i.sharedWithSupplierAt) {
        i.sharedWithSupplierAt = nowIso();
        i.sharedWithSupplierById = u.id;
        i.version = newId();
        ctx.audit('Inspection', i.id, 'Shared with supplier', `Inspection ${i.number} shared with the supplier ${name}.`);
        notifyInspectionShared(db, i);
      } else if (!input.shared && i.sharedWithSupplierAt) {
        i.sharedWithSupplierAt = null;
        i.sharedWithSupplierById = null;
        i.version = newId();
        ctx.audit('Inspection', i.id, 'Sharing withdrawn', `Inspection ${i.number} is no longer shared with the supplier ${name}.`);
      }
      return toDto(db, i, u);
    },
  };
}

/**
 * Demo build (like SupplierSeed.cs): the latest eight approved inspections of each demo supplier
 * user's supplier are shared, and Vistula Foam gets an open escalated CAPA from the worst defect
 * of them, so the supplier view has something to answer.
 */
export function seedSupplierDemo(db: MockDb): void {
  const now = Date.now();
  const rank: Record<Severity, number> = { Critical: 3, Major: 2, Minor: 1 };
  for (const sid of new Set(db.users.filter((u) => u.isExternal && u.supplierId).map((u) => u.supplierId!))) {
    const latest = db.inspections
      .filter((i) => i.supplierId === sid && i.approvedAt && !i.sharedWithSupplierAt)
      .sort((a, b) => (b.approvedAt ?? '').localeCompare(a.approvedAt ?? ''))
      .slice(0, 8);
    for (const i of latest) {
      const at = Math.min(now, new Date(i.approvedAt!).getTime() + 2 * 3_600_000);
      i.sharedWithSupplierAt = new Date(at).toISOString();
      i.sharedWithSupplierById = i.approvedById;
    }
    if (db.suppliers.find((s) => s.id === sid)?.number !== 'S-1004') continue;
    const found = latest
      .filter((i) => i.approvedById)
      .flatMap((i) => visibleDefects(i, sid).map((d) => ({ i, d })))
      .sort((a, b) => rank[b.d.severity] - rank[a.d.severity] || b.d.createdAt.localeCompare(a.d.createdAt))[0];
    if (!found) continue;
    // The defect may already have a demo CAPA (linkDemoCapa): then that one is escalated.
    const existing = db.capas.find((c) => c.defectId === found.d.id);
    if (existing) {
      if (existing.status !== 'Closed' && !existing.supplierEscalated) {
        existing.supplierId = sid;
        existing.supplierEscalated = true;
        existing.supplierEscalatedAt = new Date(now - 86_400_000).toISOString();
        addAudit(db, { at: existing.supplierEscalatedAt, userId: existing.ownerId, userName: db.users.find((u) => u.id === existing.ownerId)?.name ?? 'System', entityType: 'Capa', entityId: existing.id, action: 'Escalated to supplier', text: `CAPA ${existing.number} escalated to the supplier ${db.suppliers.find((s) => s.id === sid)?.name ?? ''}.` });
      }
      continue;
    }
    const { i, d } = found;
    const owner = i.approvedById!;
    const created = new Date(now - 2 * 86_400_000).toISOString();
    const year = new Date(now).getUTCFullYear();
    const seq = db.capas.filter((c) => c.number.startsWith(`CAPA-${year}-`)).length + 1;
    const capa: MockCapa = {
      id: newId(),
      number: `CAPA-${year}-${String(seq).padStart(5, '0')}`,
      siteId: i.siteId,
      inspectionId: i.id,
      defectId: d.id,
      supplierId: sid,
      title: d.description.slice(0, 200),
      problem: `Defect from incoming inspection ${i.number}: ${d.description} (${d.quantity} pcs). Please send your root cause analysis and corrective actions.`,
      rootCause: null,
      severity: d.severity,
      ownerId: owner,
      dueDate: addDays(todayIso(), 21),
      status: 'Open',
      supplierEscalated: true,
      supplierEscalatedAt: new Date(now - 2 * 86_400_000 + 3_600_000).toISOString(),
      supplierReference: null,
      supplierResponse: null,
      supplierRespondedAt: null,
      verificationNote: null,
      returnComment: null,
      closureComment: null,
      createdAt: created,
      createdById: owner,
      startedAt: null,
      submittedAt: null,
      closedAt: null,
      closedById: null,
      updatedAt: created,
      version: newId(),
      actions: [{ id: newId(), kind: 'Containment', description: 'Block the affected delivery and check the stock at DAFA.', ownerId: owner, dueDate: addDays(todayIso(), 3), completedAt: null, completedById: null, completionNote: null, createdAt: created }],
    };
    db.capas.push(capa);
    addAudit(db, { at: created, userId: owner, userName: db.users.find((u) => u.id === owner)?.name ?? 'System', entityType: 'Capa', entityId: capa.id, action: 'Created', text: `CAPA ${capa.number} raised (demo data): ${capa.title}.` }, 'oldest');
  }
}
