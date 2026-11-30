// Release 4, batch F in the mock: AQL switching, second approvals, concessions and NCRs, with the
// same rules as Core/Flow (SwitchingService, FlowSettingsService, ConcessionService, NcrService).
import type { Api } from '../api';
import type {
  Approval,
  ApprovalRules,
  AqlSeverity,
  BoardRole,
  Concession,
  ConcessionListItem,
  ConcessionQuery,
  ConcessionStatus,
  CreateConcessionInput,
  Defect,
  FlowSettings,
  Id,
  InspectionResult,
  LinkedInspection,
  LinkedRecord,
  Ncr,
  NcrBoard,
  NcrDisposition,
  NcrListItem,
  NcrQuery,
  NcrStatus,
  SamplingSettings,
  SecondApprovalReason,
  SupplierNcr,
  SupplierSampling,
  SwitchEvent,
  SwitchingSettings,
} from '../types';
import { translate } from '../../i18n';
import { applyLot, scoreIncrement, switchTo, type SwitchCounters } from '../../lib/switching';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { assess, startReinspection, type MockInspection } from './inspections';
import { channels } from './preferences';
import { TYPE_IDS } from './seedReference';
import { capasApi } from './capas';
import { documentsWaitingFor } from './documents';

export interface MockSwitchState extends SwitchCounters {
  id: Id;
  supplierId: Id;
  productTypeId: Id | null;
  inspectionTypeId: Id;
  version: Id;
}

export interface MockSwitchEvent extends Omit<SwitchEvent, 'userName'> {
  userId: Id | null;
}

export interface MockApproval {
  id: Id;
  entityType: 'Inspection' | 'Concession';
  entityId: Id;
  level: number;
  decision: Approval['decision'];
  result: InspectionResult | null;
  userId: Id;
  at: string;
  comment: string | null;
  superseded: boolean;
}

export interface MockConcession {
  id: Id;
  number: string;
  siteId: Id;
  inspectionId: Id | null;
  defectId: Id | null;
  ncrId: Id | null;
  supplierId: Id | null;
  itemNo: string;
  itemName: string;
  lotNo: string;
  quantity: number;
  unit: string;
  deviation: string;
  reason: string;
  validUntil: string | null;
  validQuantity: number | null;
  customerApprovalNeeded: boolean;
  customerReference: string | null;
  status: ConcessionStatus;
  decisionComment: string | null;
  createdAt: string;
  requestedById: Id;
  decidedAt: string | null;
  version: Id;
}

export interface MockNcrReview {
  id: Id;
  role: BoardRole;
  userId: Id;
  recommendation: NcrDisposition | null;
  comment: string | null;
  respondedAt: string | null;
}

/** The catalogue type of the defect an NCR was raised for (null without one). */
export function ncrDefectTypeId(db: MockDb, n: MockNcr): Id | null {
  if (!n.defectId) return null;
  const inspection = db.inspections.find((i) => i.id === n.inspectionId);
  const defect = inspection?.defects.find((d) => d.id === n.defectId) ?? db.inspections.flatMap((i) => i.defects).find((d) => d.id === n.defectId);
  return defect?.defectTypeId ?? null;
}

export interface MockNcr {
  id: Id;
  number: string;
  siteId: Id;
  inspectionId: Id | null;
  defectId: Id | null;
  supplierId: Id | null;
  orderNo: string;
  itemNo: string;
  itemName: string;
  quantity: number;
  unit: string;
  location: string;
  heldSince: string;
  description: string;
  status: NcrStatus;
  disposition: NcrDisposition | null;
  decisionComment: string | null;
  decidedAt: string | null;
  decidedById: Id | null;
  concessionId: Id | null;
  capaId: Id | null;
  reinspectionId: Id | null;
  closureComment: string | null;
  closedAt: string | null;
  closedById: Id | null;
  sharedWithSupplierAt: string | null;
  createdAt: string;
  createdById: Id;
  version: Id;
  reviews: MockNcrReview[];
}

export interface MockFlow {
  switching: SwitchingSettings & { saved: boolean };
  approvals: ApprovalRules;
  boards: NcrBoard[];
  states: MockSwitchState[];
  events: MockSwitchEvent[];
  approvalRecords: MockApproval[];
  concessions: MockConcession[];
  ncrs: MockNcr[];
}

export const APPROVAL_DEFAULTS: ApprovalRules = {
  overrideToBetter: true,
  criticalDefect: false,
  useAsIs: true,
  concession: true,
  approverMode: 'Role',
  approverRole: 'QcManager',
  approverUserIds: [],
};

export function emptyFlow(): MockFlow {
  return {
    switching: { saved: false, enabledTypeIds: [], reducedTypeIds: [], maxGapDays: 90 },
    approvals: { ...APPROVAL_DEFAULTS, approverUserIds: [] },
    boards: [],
    states: [],
    events: [],
    approvalRecords: [],
    concessions: [],
    ncrs: [],
  };
}

export const NCR_DISPOSITIONS: NcrDisposition[] = ['UseAsIs', 'Rework', 'Scrap', 'ReturnToSupplier', 'Sort'];
const BOARD_ROLES: BoardRole[] = ['Quality', 'Production', 'Purchasing'];
const today = () => nowIso().slice(0, 10);
const isAdmin = (u: MockUser) => u.roles.includes('Admin');
const isManagerOf = (u: MockUser, siteId: Id) => canSeeSite(u, siteId) && (u.roles.includes('QcManager') || isAdmin(u));
const canCreate = (u: MockUser) => !u.isExternal && u.roles.some((r) => r === 'Inspector' || r === 'ProductionUser' || r === 'QcManager' || r === 'Admin');
const nameOf = (db: MockDb, id: Id | null) => db.users.find((x) => x.id === id)?.name ?? '';
const forbid = (cond: boolean, message: string) => {
  if (!cond) fail(403, 'Forbidden', message);
};

// ----- Switching (P06) -----

export function switchingSettings(db: MockDb): SwitchingSettings {
  const s = db.flow.switching;
  return s.saved ? { enabledTypeIds: [...s.enabledTypeIds], reducedTypeIds: [...s.reducedTypeIds], maxGapDays: s.maxGapDays } : { enabledTypeIds: [TYPE_IDS.Incoming], reducedTypeIds: [], maxGapDays: s.maxGapDays };
}

/** The supplier's state for a new inspection, created on first use (AQL, a supplier and switching on for the type). */
export function stateFor(db: MockDb, typeId: Id, supplierId: Id | null, productTypeId: Id | null, sampling: SamplingSettings): MockSwitchState | null {
  if (sampling.method !== 'Aql' || !supplierId || !switchingSettings(db).enabledTypeIds.includes(typeId)) return null;
  let state = db.flow.states.find((s) => s.supplierId === supplierId && s.productTypeId === productTypeId && s.inspectionTypeId === typeId);
  if (!state) {
    state = { id: newId(), supplierId, productTypeId, inspectionTypeId: typeId, severity: 'Normal', discontinued: false, switchingScore: 0, recentLots: '', tightenedAccepted: 0, tightenedRejected: 0, lotCount: 0, lastLotAt: null, version: newId() };
    db.flow.states.push(state);
  }
  return state;
}

/** A completed original inspection counts once for its supplier's switching state. */
export function countLot(ctx: MockContext, i: MockInspection) {
  const { db } = ctx;
  if (i.switchCounted || i.originalInspectionId || !i.switchStateId) return;
  const state = db.flow.states.find((s) => s.id === i.switchStateId);
  if (!state) return;
  i.switchCounted = true;
  const accepted = i.computedResult !== 'Fail' && i.result !== 'Fail';
  const settings = switchingSettings(db);
  const increment = scoreIncrement(i.sampling, assess(i).counts, accepted);
  const at = i.approvedAt ?? nowIso();
  const outcome = applyLot(state, accepted, increment, at, settings.reducedTypeIds.includes(state.inspectionTypeId), settings.maxGapDays);
  state.version = newId();
  db.flow.events.push({ id: newId(), stateId: state.id, at, kind: 'Lot', inspectionId: i.id, inspectionNumber: i.number, accepted, severityBefore: outcome.before, severityAfter: outcome.after, scoreAfter: state.switchingScore, text: accepted ? 'Lot accepted.' : 'Lot not accepted.', userId: null });
  if (outcome.reason && (outcome.before !== outcome.after || outcome.becameDiscontinued)) {
    db.flow.events.push({ id: newId(), stateId: state.id, at, kind: 'Switch', inspectionId: i.id, inspectionNumber: i.number, accepted: null, severityBefore: outcome.before, severityAfter: outcome.after, scoreAfter: state.switchingScore, text: outcome.reason, userId: null });
    ctx.audit('Supplier', state.supplierId, 'Sampling switched', `${db.suppliers.find((s) => s.id === state.supplierId)?.name ?? ''}: ${outcome.before} → ${outcome.after}. ${outcome.reason}`);
  }
}

function supplierSampling(db: MockDb, supplierId: Id, u: MockUser): SupplierSampling {
  const states = db.flow.states.filter((s) => s.supplierId === supplierId);
  const supplier = db.suppliers.find((s) => s.id === supplierId)?.name ?? '';
  const code = (id: Id | null) => (id ? (db.productTypes.find((p) => p.id === id)?.code ?? null) : null);
  return {
    canOverride: isAdmin(u),
    states: states
      .map(({ ...s }) => ({ ...s, supplierName: supplier, productTypeCode: code(s.productTypeId) }))
      .sort((a, b) => (a.productTypeCode ?? '').localeCompare(b.productTypeCode ?? '')),
    events: db.flow.events
      .filter((e) => states.some((s) => s.id === e.stateId))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 200)
      .map(({ userId, ...e }) => ({ ...e, userName: userId ? nameOf(db, userId) : null })),
  };
}

// ----- Approval rules (P22) -----

const RANK: Record<InspectionResult, number> = { Pass: 3, ConditionalPass: 2, Fail: 1, None: 0 };

export function secondApprovalReasons(rules: ApprovalRules, computed: InspectionResult, given: InspectionResult, defects: Defect[]): SecondApprovalReason[] {
  const reasons: SecondApprovalReason[] = [];
  if (rules.overrideToBetter && computed !== 'None' && RANK[given] > RANK[computed]) reasons.push('Override');
  if (rules.criticalDefect && defects.some((d) => d.severity === 'Critical')) reasons.push('Critical');
  if (rules.useAsIs && defects.some((d) => d.disposition === 'UseAsIs')) reasons.push('UseAsIs');
  return reasons;
}

/** Who may give the second approval: never the first approver; admins always; else the rule's role at the site or the named users. */
export function isSecondApprover(rules: ApprovalRules, u: MockUser, siteId: Id, firstApproverId: Id | null): boolean {
  if (u.isExternal || u.id === firstApproverId || !canSeeSite(u, siteId)) return false;
  if (isAdmin(u)) return true;
  return rules.approverMode === 'Users' ? rules.approverUserIds.includes(u.id) : u.roles.includes(rules.approverRole);
}

export function secondApprovers(db: MockDb, siteId: Id, firstApproverId: Id | null): MockUser[] {
  return db.users.filter((x) => x.active && isSecondApprover(db.flow.approvals, x, siteId, firstApproverId));
}

export function firstApproval(db: MockDb, entityId: Id): MockApproval | undefined {
  return db.flow.approvalRecords.filter((a) => a.entityId === entityId && a.level === 1 && !a.superseded && a.decision === 'Approved').sort((a, b) => b.at.localeCompare(a.at))[0];
}

export function approvalsOf(db: MockDb, entityId: Id): Approval[] {
  return db.flow.approvalRecords
    .filter((a) => a.entityId === entityId && !a.superseded)
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((a) => ({ level: a.level, decision: a.decision, result: a.result, userName: nameOf(db, a.userId), at: a.at, comment: a.comment }));
}

/** In-app notification (and an outbox e-mail) in the recipient's language, honouring My settings. */
export function notifyFlow(db: MockDb, kind: string, recipients: Id[], actor: MockUser | null, link: string, title: (lang: MockUser['language']) => string, body: (lang: MockUser['language']) => string) {
  for (const id of new Set(recipients)) {
    const user = db.users.find((x) => x.id === id && x.active);
    if (!user || user.id === actor?.id) continue;
    const wants = channels(user, kind);
    const t = title(user.language);
    const b = body(user.language);
    if (wants.inApp) db.notifications.push({ id: newId(), userId: user.id, createdAt: nowIso(), kind, title: t, text: b, link, read: false });
    if (wants.email && user.email) db.outbox.unshift({ id: newId(), createdAt: nowIso(), to: user.email, subject: `DAFA Quality: ${t}`, body: `${t}\n\n${b}\n\n${link}`, htmlBody: null, sentAt: null, lastError: null });
  }
}

const fill = (s: string, ...args: string[]) => s.replace(/\{(\d)\}/g, (m, n: string) => args[Number(n)] ?? m);

// ----- Inspection additions -----

export function linkedInspection(i: MockInspection): LinkedInspection {
  return { id: i.id, number: i.number, status: i.status, result: i.result, createdAt: i.createdAt, approvedAt: i.approvedAt };
}

export function canReinspect(i: MockInspection, u: MockUser): boolean {
  return (
    (i.status === 'Approved' || i.status === 'Closed') &&
    !u.isExternal &&
    canSeeSite(u, i.siteId) &&
    u.roles.some((r) => r === 'Inspector' || r === 'ProductionUser' || r === 'QcManager' || r === 'Admin') &&
    (i.result === 'Fail' || i.defects.some((d) => d.disposition === 'Hold' || d.disposition === 'Rework' || d.disposition === 'Sort'))
  );
}

export function inspectionFlow(db: MockDb, i: MockInspection, u: MockUser) {
  const original = i.originalInspectionId ? db.inspections.find((x) => x.id === i.originalInspectionId) : undefined;
  const state = i.switchStateId ? db.flow.states.find((s) => s.id === i.switchStateId) : undefined;
  const first = firstApproval(db, i.id);
  const records = (rows: { id: Id; number: string; status: string; defectId: Id | null }[]): LinkedRecord[] => rows.map((r) => ({ id: r.id, number: r.number, status: r.status, defectId: r.defectId }));
  return {
    original: original ? linkedInspection(original) : null,
    reinspections: db.inspections.filter((x) => x.originalInspectionId === i.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(linkedInspection),
    samplingSeverity: i.samplingSeverity ?? null,
    samplingDiscontinued: !!state?.discontinued && i.status !== 'Approved' && i.status !== 'Closed',
    secondApprovalReasons: i.status === 'SecondApproval' ? [...(i.secondApprovalReasons ?? [])] : [],
    approvals: approvalsOf(db, i.id),
    ncrs: records(db.flow.ncrs.filter((n) => n.inspectionId === i.id)),
    concessions: records(db.flow.concessions.filter((c) => c.inspectionId === i.id)),
    canSecondApprove: i.status === 'SecondApproval' && isSecondApprover(db.flow.approvals, u, i.siteId, first?.userId ?? null),
    canReinspect: canReinspect(i, u),
  };
}

// ----- Concessions -----

function concessionDto(db: MockDb, c: MockConcession, u: MockUser): Concession {
  const first = firstApproval(db, c.id);
  const inspection = c.inspectionId ? db.inspections.find((x) => x.id === c.inspectionId) : undefined;
  const defect = inspection?.defects.find((d) => d.id === c.defectId);
  return {
    ...c,
    siteCode: db.sites.find((s) => s.id === c.siteId)?.code ?? '',
    inspectionNumber: inspection?.number ?? null,
    defectDescription: defect?.description ?? null,
    ncrNumber: db.flow.ncrs.find((n) => n.id === c.ncrId)?.number ?? null,
    supplierName: db.suppliers.find((s) => s.id === c.supplierId)?.name ?? null,
    expired: c.status === 'Approved' && !!c.validUntil && c.validUntil < today(),
    requestedByName: nameOf(db, c.requestedById),
    secondApprovalNeeded: db.flow.approvals.concession,
    approvals: approvalsOf(db, c.id),
    history: db.audit
      .filter((e) => e.entityType === 'Concession' && e.entityId === c.id)
      .map((e) => ({ at: e.at, userName: e.userName, action: e.action, text: e.text })),
    can: {
      canApprove: c.status === 'Requested' && isManagerOf(u, c.siteId),
      canSecondApprove: c.status === 'SecondApproval' && isSecondApprover(db.flow.approvals, u, c.siteId, first?.userId ?? null),
      canWithdraw: (c.status === 'Requested' || c.status === 'SecondApproval') && canSeeSite(u, c.siteId) && (c.requestedById === u.id || isManagerOf(u, c.siteId)),
    },
  };
}

function concessionItem(db: MockDb, c: MockConcession): ConcessionListItem {
  return {
    id: c.id,
    number: c.number,
    siteId: c.siteId,
    siteCode: db.sites.find((s) => s.id === c.siteId)?.code ?? '',
    itemNo: c.itemNo,
    itemName: c.itemName,
    lotNo: c.lotNo,
    quantity: c.quantity,
    unit: c.unit,
    deviation: c.deviation,
    supplierName: db.suppliers.find((s) => s.id === c.supplierId)?.name ?? null,
    status: c.status,
    validUntil: c.validUntil,
    expired: c.status === 'Approved' && !!c.validUntil && c.validUntil < today(),
    customerApprovalNeeded: c.customerApprovalNeeded,
    requestedByName: nameOf(db, c.requestedById),
    createdAt: c.createdAt,
  };
}

const waitingForConcession = (db: MockDb, c: MockConcession, u: MockUser) =>
  (c.status === 'Requested' && isManagerOf(u, c.siteId)) || (c.status === 'SecondApproval' && isSecondApprover(db.flow.approvals, u, c.siteId, firstApproval(db, c.id)?.userId ?? null));

function nextNumber(prefix: string, existing: string[]): string {
  const year = new Date().getUTCFullYear();
  const max = existing.filter((n) => n.startsWith(`${prefix}-${year}-`)).map((n) => Number(n.slice(-5))).reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}-${year}-${String(max + 1).padStart(5, '0')}`;
}

/** Validates and builds a concession (not saved), like ConcessionService.NewAsync. */
function newConcession(db: MockDb, input: CreateConcessionInput, u: MockUser): MockConcession {
  forbid(canCreate(u), 'You cannot request concessions.');
  let siteId: Id;
  let base: Partial<MockConcession> = {};
  if (input.ncrId) {
    const n = db.flow.ncrs.find((x) => x.id === input.ncrId);
    if (!n || !canSeeSite(u, n.siteId)) return fail(404, 'Not found', 'The NCR was not found.');
    siteId = n.siteId;
    base = { ncrId: n.id, inspectionId: n.inspectionId, defectId: n.defectId, supplierId: n.supplierId, itemNo: n.itemNo, itemName: n.itemName, quantity: n.quantity, unit: n.unit };
  } else if (input.defectId || input.inspectionId) {
    const i = db.inspections.find((x) => (input.defectId ? x.defects.some((d) => d.id === input.defectId) : x.id === input.inspectionId));
    if (!i || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The inspection was not found.');
    const d = i.defects.find((x) => x.id === input.defectId);
    siteId = i.siteId;
    base = { inspectionId: i.id, defectId: d?.id ?? null, supplierId: d?.supplierId ?? i.supplierId, itemNo: i.itemNo, itemName: i.itemName, quantity: d?.quantity ?? i.lotSize };
  } else {
    if (!input.siteId) return invalid('siteId', 'Choose the site.');
    forbid(canSeeSite(u, input.siteId), 'You do not have access to this site.');
    siteId = input.siteId;
  }
  const c: MockConcession = {
    id: newId(),
    number: '',
    siteId,
    inspectionId: base.inspectionId ?? null,
    defectId: base.defectId ?? null,
    ncrId: base.ncrId ?? null,
    supplierId: input.supplierId ?? base.supplierId ?? null,
    itemNo: input.itemNo?.trim() || base.itemNo || '',
    itemName: input.itemName?.trim() || base.itemName || '',
    lotNo: input.lotNo?.trim() || '',
    quantity: input.quantity || base.quantity || 0,
    unit: input.unit?.trim() || base.unit || 'pcs',
    deviation: input.deviation?.trim() ?? '',
    reason: input.reason?.trim() ?? '',
    validUntil: input.validUntil || null,
    validQuantity: input.validQuantity ?? null,
    customerApprovalNeeded: !!input.customerApprovalNeeded,
    customerReference: input.customerReference?.trim() || null,
    status: 'Requested',
    decisionComment: null,
    createdAt: nowIso(),
    requestedById: u.id,
    decidedAt: null,
    version: newId(),
  };
  if (!c.itemNo && !c.itemName) invalid('itemNo', 'Give the item.');
  if (!(c.quantity > 0)) invalid('quantity', 'Give the quantity.');
  if (!c.deviation) invalid('deviation', 'Deviation is required.');
  if (!c.reason) invalid('reason', 'Reason is required.');
  if (!c.validUntil && c.validQuantity === null) invalid('validUntil', 'Give how long the concession is valid: a date, a quantity or both.');
  if (c.validUntil && c.validUntil < today()) invalid('validUntil', 'The date must be from today and at most two years ahead.');
  if (c.validQuantity !== null && !(c.validQuantity > 0)) invalid('validQuantity', 'Give a positive quantity.');
  return c;
}

function saveConcession(ctx: MockContext, c: MockConcession, u: MockUser) {
  const { db } = ctx;
  c.number = nextNumber('CON', db.flow.concessions.map((x) => x.number));
  db.flow.concessions.push(c);
  ctx.audit('Concession', c.id, 'Requested', `Concession ${c.number} requested: ${c.deviation}`, { siteId: c.siteId });
  if (c.inspectionId) ctx.audit('Inspection', c.inspectionId, 'Concession requested', `Concession ${c.number} requested.`);
  const managers = db.users.filter((x) => x.active && !x.isExternal && x.roles.includes('QcManager') && x.siteIds.includes(c.siteId)).map((x) => x.id);
  notifyFlow(db, 'ConcessionWaiting', managers, u, `/concessions/${c.id}`, (l) => fill(translate(l, 'flow.notify.concessionWaiting'), c.number), () => `${c.itemNo} ${c.itemName} · ${c.deviation}`);
}

// ----- NCR -----

export function boardOf(db: MockDb, siteId: Id): { role: BoardRole; userId: Id }[] {
  const board = (db.flow.boards.find((b) => b.siteId === siteId)?.members ?? []).filter((m) => db.users.some((x) => x.id === m.userId && x.active && !x.isExternal));
  if (board.length > 0) return board;
  return db.users.filter((x) => x.active && !x.isExternal && x.roles.includes('QcManager') && x.siteIds.includes(siteId)).map((x) => ({ role: 'Quality' as const, userId: x.id }));
}

const daysHeld = (n: MockNcr) => Math.max(0, Math.floor((Date.parse((n.closedAt ?? nowIso()).slice(0, 10)) - Date.parse(n.heldSince)) / 86_400_000));

function ncrItem(db: MockDb, n: MockNcr, u: MockUser): NcrListItem {
  return {
    id: n.id,
    number: n.number,
    siteId: n.siteId,
    siteCode: db.sites.find((s) => s.id === n.siteId)?.code ?? '',
    itemNo: n.itemNo,
    itemName: n.itemName,
    orderNo: n.orderNo,
    quantity: n.quantity,
    unit: n.unit,
    location: n.location,
    heldSince: n.heldSince,
    daysHeld: daysHeld(n),
    description: n.description,
    supplierName: db.suppliers.find((s) => s.id === n.supplierId)?.name ?? null,
    status: n.status,
    disposition: n.disposition,
    reviewers: n.reviews.length,
    recommendations: n.reviews.filter((r) => r.respondedAt).length,
    waitingForMe: n.status === 'InReview' && n.reviews.some((r) => r.userId === u.id && !r.respondedAt),
    sharedWithSupplier: !!n.sharedWithSupplierAt,
    createdAt: n.createdAt,
  };
}

function ncrDto(db: MockDb, n: MockNcr, u: MockUser): Ncr {
  const inspection = n.inspectionId ? db.inspections.find((x) => x.id === n.inspectionId) : undefined;
  const defect = inspection?.defects.find((d) => d.id === n.defectId);
  const concession = db.flow.concessions.find((c) => c.id === n.concessionId);
  const capa = db.capas.find((c) => c.id === n.capaId);
  const re = db.inspections.find((x) => x.id === n.reinspectionId);
  const manager = isManagerOf(u, n.siteId);
  const open = n.status === 'Open' || n.status === 'InReview';
  const { reviews, decidedById: _d, closedById: _c, createdById, ...rest } = n;
  void _d;
  void _c;
  return {
    ...rest,
    siteCode: db.sites.find((s) => s.id === n.siteId)?.code ?? '',
    inspectionNumber: inspection?.number ?? null,
    defectDescription: defect?.description ?? null,
    defectSeverity: defect?.severity ?? null,
    defectCost: defect?.costTotal ?? null,
    currency: defect?.currency ?? null,
    supplierName: db.suppliers.find((s) => s.id === n.supplierId)?.name ?? null,
    daysHeld: daysHeld(n),
    decidedByName: n.decidedById ? nameOf(db, n.decidedById) : null,
    concessionNumber: concession?.number ?? null,
    concessionStatus: concession?.status ?? null,
    capaNumber: capa?.number ?? null,
    reinspectionNumber: re?.number ?? null,
    reinspectionStatus: re?.status ?? null,
    reinspectionResult: re ? re.result : null,
    createdByName: nameOf(db, createdById),
    reviews: reviews.map((r) => ({ ...r, userName: nameOf(db, r.userId) })),
    history: db.audit.filter((e) => e.entityType === 'Ncr' && e.entityId === n.id).map((e) => ({ at: e.at, userName: e.userName, action: e.action, text: e.text })),
    can: {
      canEdit: open && canSeeSite(u, n.siteId) && (n.createdById === u.id || manager),
      canStartReview: n.status === 'Open' && manager,
      canRecommend: n.status === 'InReview' && reviews.some((r) => r.userId === u.id),
      canDecide: n.status === 'InReview' && manager,
      canClose: n.status === 'Decided' && manager,
      canShare: manager && !!n.supplierId && n.status !== 'Open',
      canRaiseCapa: manager && !n.capaId,
      canRequestConcession: open && canCreate(u) && canSeeSite(u, n.siteId) && !(concession && ['Requested', 'SecondApproval', 'Approved'].includes(concession.status)),
      canReinspect:
        n.status === 'Decided' && (n.disposition === 'Rework' || n.disposition === 'Sort') && !!inspection && !n.reinspectionId && canSeeSite(u, n.siteId) && canCreate(u) && (inspection.status === 'Approved' || inspection.status === 'Closed'),
    },
  };
}

function supplierNcr(db: MockDb, n: MockNcr): SupplierNcr {
  return {
    id: n.id,
    number: n.number,
    siteCode: db.sites.find((s) => s.id === n.siteId)?.code ?? '',
    inspectionNumber: db.inspections.find((x) => x.id === n.inspectionId)?.number ?? null,
    orderNo: n.orderNo,
    itemNo: n.itemNo,
    itemName: n.itemName,
    quantity: n.quantity,
    unit: n.unit,
    heldSince: n.heldSince,
    description: n.description,
    status: n.status,
    disposition: n.disposition,
    decidedAt: n.decidedAt,
    sharedAt: n.sharedWithSupplierAt ?? n.createdAt,
  };
}

const csvCell = (v: string | number | null | undefined) => {
  const x = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(x) ? `'${x}` : x;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const csv = (head: string[], rows: (string | number | null | undefined)[][]) => '﻿' + [head.join(';'), ...rows.map((r) => r.map(csvCell).join(';'))].join('\r\n') + '\r\n';

type FlowApi = Pick<
  Api,
  | 'getApprovalSummary'
  | 'getSupplierSampling'
  | 'overrideSampling'
  | 'getFlowSettings'
  | 'saveSwitchingSettings'
  | 'saveApprovalRules'
  | 'saveNcrBoard'
  | 'getConcessions'
  | 'exportConcessions'
  | 'getConcession'
  | 'createConcession'
  | 'decideConcession'
  | 'withdrawConcession'
  | 'getNcrs'
  | 'exportNcrs'
  | 'getNcr'
  | 'createNcr'
  | 'updateNcr'
  | 'startNcrReview'
  | 'recommendNcr'
  | 'decideNcr'
  | 'closeNcr'
  | 'shareNcr'
  | 'raiseNcrCapa'
  | 'requestNcrConcession'
  | 'reinspectNcr'
  | 'getSupplierNcrs'
  | 'getSupplierNcr'
>;

export function flowApi(ctx: MockContext): FlowApi {
  const { db } = ctx;
  const internal = () => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'This is internal.');
    return u;
  };
  const admin = () => {
    const u = internal();
    forbid(isAdmin(u), 'Only administrators can change these settings.');
    return u;
  };
  const settingsDto = (): FlowSettings => ({
    switching: switchingSettings(db),
    approvals: { ...db.flow.approvals, approverUserIds: [...db.flow.approvals.approverUserIds] },
    boards: db.sites.map((s) => ({ siteId: s.id, members: (db.flow.boards.find((b) => b.siteId === s.id)?.members ?? []).map((m) => ({ ...m })) })),
  });
  const findConcession = (id: Id, u: MockUser) => {
    const c = db.flow.concessions.find((x) => x.id === id);
    if (!c || !canSeeSite(u, c.siteId)) return fail(404, 'Not found', 'The concession was not found.');
    return c;
  };
  const findNcr = (id: Id, u: MockUser) => {
    const n = db.flow.ncrs.find((x) => x.id === id);
    if (!n || !canSeeSite(u, n.siteId)) return fail(404, 'Not found', 'The NCR was not found.');
    return n;
  };
  const checkVersion = (v: { version: Id }, version: Id, what: string) => {
    if (version !== v.version) fail(409, 'Conflict', `Someone else changed this ${what}. Reload to see the latest version.`);
  };
  const concessionRows = (query: ConcessionQuery, u: MockUser) => {
    const statuses = (query.status ?? '').split(',').filter(Boolean);
    const q = query.q?.trim().toLowerCase() ?? '';
    return db.flow.concessions
      .filter((c) => canSeeSite(u, c.siteId))
      .filter((c) => (!query.siteId || c.siteId === query.siteId) && (statuses.length === 0 || statuses.includes(c.status)))
      .filter((c) => (!query.supplierId || c.supplierId === query.supplierId) && (!query.inspectionId || c.inspectionId === query.inspectionId) && (!query.ncrId || c.ncrId === query.ncrId))
      .filter((c) => !query.waitingForMe || waitingForConcession(db, c, u))
      .filter((c) => !q || [c.number, c.itemNo, c.itemName, c.lotNo, c.deviation].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  };
  const ncrRows = (query: NcrQuery, u: MockUser) => {
    const statuses = (query.status ?? '').split(',').filter(Boolean);
    const q = query.q?.trim().toLowerCase() ?? '';
    const order: Record<NcrStatus, number> = { Open: 0, InReview: 0, Decided: 1, Closed: 2 };
    return db.flow.ncrs
      .filter((n) => canSeeSite(u, n.siteId))
      .filter((n) => (!query.siteId || n.siteId === query.siteId) && (statuses.length === 0 || statuses.includes(n.status)))
      .filter((n) => (!query.supplierId || n.supplierId === query.supplierId) && (!query.inspectionId || n.inspectionId === query.inspectionId) && (!query.defectId || n.defectId === query.defectId))
      .filter((n) => !query.disposition || n.disposition === query.disposition)
      // Round 3, batch B: dashboard drill-down (defect type through the NCR's defect, item, raised from/to).
      .filter((n) => !query.defectTypeId || ncrDefectTypeId(db, n) === query.defectTypeId)
      .filter((n) => (!query.itemNo || n.itemNo === query.itemNo.trim()) && (!query.from || n.createdAt.slice(0, 10) >= query.from) && (!query.to || n.createdAt.slice(0, 10) <= query.to))
      .filter((n) => !query.reviewByMe || (n.status === 'InReview' && n.reviews.some((r) => r.userId === u.id && !r.respondedAt)))
      .filter((n) => !q || [n.number, n.itemNo, n.itemName, n.orderNo, n.location, n.description].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => order[a.status] - order[b.status] || b.createdAt.localeCompare(a.createdAt));
  };
  const page = <T>(rows: T[], p?: number, s?: number) => {
    const pg = Math.max(1, p ?? 1);
    const size = Math.min(MAX_PAGE_SIZE, Math.max(1, s ?? 50));
    return { items: rows.slice((pg - 1) * size, pg * size), total: rows.length, page: pg, pageSize: size };
  };
  const supplierOf = () => {
    const u = ctx.user();
    if (!u.isExternal || !u.supplierId) fail(403, 'Forbidden', 'Only supplier users have a supplier portal.');
    return u.supplierId!;
  };

  return {
    getApprovalSummary: async () => {
      const u = internal();
      const inspections = u.roles.includes('QcManager') || isAdmin(u) ? db.inspections.filter((i) => i.status === 'Submitted' && canSeeSite(u, i.siteId)).length : 0;
      const second = db.inspections.filter((i) => i.status === 'SecondApproval' && isSecondApprover(db.flow.approvals, u, i.siteId, firstApproval(db, i.id)?.userId ?? null)).length;
      const concessions = db.flow.concessions.filter((c) => canSeeSite(u, c.siteId) && waitingForConcession(db, c, u)).length;
      const ncrReviews = db.flow.ncrs.filter((n) => n.status === 'InReview' && n.reviews.some((r) => r.userId === u.id && !r.respondedAt)).length;
      const documents = documentsWaitingFor(db, u);
      return { inspections, secondApprovals: second, concessions, ncrReviews, documents, total: inspections + second + concessions + documents };
    },

    getSupplierSampling: async (supplierId) => {
      const u = internal();
      if (!db.suppliers.some((s) => s.id === supplierId)) fail(404, 'Not found', 'The supplier was not found.');
      return supplierSampling(db, supplierId, u);
    },

    overrideSampling: async (stateId, input) => {
      const u = internal();
      forbid(isAdmin(u), 'Only administrators can change the inspection severity.');
      const state = db.flow.states.find((s) => s.id === stateId) ?? fail(404, 'Not found', 'The sampling state was not found.');
      checkVersion(state, input.version, 'sampling state');
      if (!['Normal', 'Tightened', 'Reduced'].includes(input.severity)) invalid('severity', 'Choose Normal, Tightened or Reduced.');
      if (!input.reason?.trim()) invalid('reason', 'Reason is required.');
      const before: AqlSeverity = state.severity;
      const wasDiscontinued = state.discontinued;
      switchTo(state, input.severity);
      state.version = newId();
      db.flow.events.push({ id: newId(), stateId: state.id, at: nowIso(), kind: 'Override', inspectionId: null, inspectionNumber: null, accepted: null, severityBefore: before, severityAfter: input.severity, scoreAfter: 0, text: input.reason.trim(), userId: u.id });
      const supplier = db.suppliers.find((s) => s.id === state.supplierId)?.name ?? '';
      ctx.audit('Supplier', state.supplierId, 'Sampling overridden', `AQL inspection of ${supplier} set from ${before}${wasDiscontinued ? ' (discontinued)' : ''} to ${input.severity} by hand: ${input.reason.trim()}`);
      return supplierSampling(db, state.supplierId, u);
    },

    getFlowSettings: async () => {
      admin();
      return settingsDto();
    },
    saveSwitchingSettings: async (input) => {
      admin();
      if (!(input.maxGapDays >= 1 && input.maxGapDays <= 730)) invalid('maxGapDays', 'Give 1 to 730 days.');
      const known = (ids: Id[]) => ids.filter((id) => db.inspectionTypes.some((t) => t.id === id));
      db.flow.switching = { saved: true, enabledTypeIds: known(input.enabledTypeIds), reducedTypeIds: known(input.reducedTypeIds), maxGapDays: input.maxGapDays };
      ctx.audit('Settings', null, 'Sampling switching saved', `Switching rules on for ${db.flow.switching.enabledTypeIds.length} inspection type(s); reduced inspection approved for ${db.flow.switching.reducedTypeIds.length}; steady production = a lot at least every ${input.maxGapDays} days.`);
      return settingsDto();
    },
    saveApprovalRules: async (input) => {
      admin();
      if (input.approverMode === 'Users' && input.approverUserIds.length === 0) invalid('approverUserIds', 'Choose at least one second approver.');
      if (!['QcManager', 'Admin', 'Management'].includes(input.approverRole)) invalid('approverRole', 'Choose a role.');
      db.flow.approvals = { ...input, approverUserIds: input.approverUserIds.filter((id) => db.users.some((x) => x.id === id && !x.isExternal)) };
      ctx.audit('Settings', null, 'Approval rules saved', `Second approval: result changed to a better one ${input.overrideToBetter ? 'on' : 'off'}, critical defect ${input.criticalDefect ? 'on' : 'off'}, use as is ${input.useAsIs ? 'on' : 'off'}, concessions ${input.concession ? 'on' : 'off'}.`);
      return settingsDto();
    },
    saveNcrBoard: async (input) => {
      admin();
      if (!db.sites.some((s) => s.id === input.siteId)) invalid('siteId', 'Choose the site.');
      const members = input.members.filter((m, n, all) => BOARD_ROLES.includes(m.role) && db.users.some((x) => x.id === m.userId && !x.isExternal) && all.findIndex((y) => y.role === m.role && y.userId === m.userId) === n);
      db.flow.boards = [...db.flow.boards.filter((b) => b.siteId !== input.siteId), { siteId: input.siteId, members }];
      ctx.audit('Settings', null, 'NCR board saved', `NCR review board of ${db.sites.find((s) => s.id === input.siteId)?.code}: ${members.length} member(s).`, { siteId: input.siteId });
      return settingsDto();
    },

    getConcessions: async (query = {}) => {
      const u = internal();
      const rows = concessionRows(query, u);
      const p = page(rows, query.page, query.pageSize);
      return { ...p, items: p.items.map((c) => concessionItem(db, c)) };
    },
    exportConcessions: async (query = {}) => {
      const u = internal();
      const rows = concessionRows(query, u).map((c) => {
        const i = concessionItem(db, c);
        return [i.number, i.siteCode, i.status, i.itemNo, i.itemName, i.lotNo, i.quantity, i.unit, i.deviation, i.supplierName, i.validUntil, i.customerApprovalNeeded ? 'Yes' : 'No', i.requestedByName, i.createdAt.slice(0, 16).replace('T', ' ')];
      });
      const text = csv(['Number', 'Site', 'Status', 'Item no', 'Item name', 'Lot', 'Quantity', 'Unit', 'Deviation', 'Supplier', 'Valid until', 'Customer approval', 'Requested by', 'Created (UTC)'], rows);
      return { blob: new Blob([text], { type: 'text/csv;charset=utf-8' }), fileName: `concessions-${today()}.csv` };
    },
    getConcession: async (id) => {
      const u = internal();
      return concessionDto(db, findConcession(id, u), u);
    },
    createConcession: async (input) => {
      const u = internal();
      const c = newConcession(db, input, u);
      saveConcession(ctx, c, u);
      return concessionDto(db, c, u);
    },
    decideConcession: async (id, input) => {
      const u = internal();
      const c = findConcession(id, u);
      const approve = input.decision === 'Approve';
      const reject = input.decision === 'Reject';
      if (!approve && !reject) invalid('decision', 'Choose Approve or Reject.');
      if (reject && !input.comment?.trim()) invalid('comment', 'Explain why the concession is rejected.');
      const rules = db.flow.approvals;
      const first = firstApproval(db, c.id);
      let level = 1;
      if (c.status === 'SecondApproval') {
        forbid(isSecondApprover(rules, u, c.siteId, first?.userId ?? null), 'A second approval must be given by another person the approval rules name.');
        level = 2;
      } else {
        forbid(c.status === 'Requested' && isManagerOf(u, c.siteId), 'Only a QC manager of the site can approve this concession.');
      }
      checkVersion(c, input.version, 'concession');
      const comment = input.comment?.trim() || null;
      const at = nowIso();
      db.flow.approvalRecords.push({ id: newId(), entityType: 'Concession', entityId: c.id, level, decision: approve ? 'Approved' : 'Rejected', result: null, userId: u.id, at, comment, superseded: false });
      c.version = newId();
      if (approve && level === 1 && rules.concession) {
        c.status = 'SecondApproval';
        ctx.audit('Concession', c.id, 'First approval', `Concession ${c.number} approved; waiting for a second approval.`, { siteId: c.siteId });
        notifyFlow(db, 'ConcessionWaiting', secondApprovers(db, c.siteId, u.id).map((x) => x.id), u, `/concessions/${c.id}`, (l) => fill(translate(l, 'flow.notify.concessionSecond'), c.number), () => `${c.itemNo} ${c.itemName} · ${c.deviation}`);
        return concessionDto(db, c, u);
      }
      c.status = approve ? 'Approved' : 'Rejected';
      c.decidedAt = at;
      c.decisionComment = comment;
      ctx.audit('Concession', c.id, approve ? 'Approved' : 'Rejected', `Concession ${c.number} ${approve ? 'approved' : 'rejected'}${comment ? `: ${comment}` : '.'}`, { siteId: c.siteId });
      notifyFlow(db, 'ConcessionDecided', [c.requestedById], u, `/concessions/${c.id}`, (l) => fill(translate(l, 'flow.notify.concessionDecided'), c.number, translate(l, `concession.status.${c.status}`)), () => c.deviation);
      return concessionDto(db, c, u);
    },
    withdrawConcession: async (id, version) => {
      const u = internal();
      const c = findConcession(id, u);
      forbid((c.status === 'Requested' || c.status === 'SecondApproval') && (c.requestedById === u.id || isManagerOf(u, c.siteId)), 'Only the person who asked, or a QC manager of the site, can withdraw this concession.');
      checkVersion(c, version, 'concession');
      c.status = 'Withdrawn';
      c.decidedAt = nowIso();
      c.version = newId();
      ctx.audit('Concession', c.id, 'Withdrawn', `Concession ${c.number} withdrawn.`, { siteId: c.siteId });
      return concessionDto(db, c, u);
    },

    getNcrs: async (query = {}) => {
      const u = internal();
      const p = page(ncrRows(query, u), query.page, query.pageSize);
      return { ...p, items: p.items.map((n) => ncrItem(db, n, u)) };
    },
    exportNcrs: async (query = {}) => {
      const u = internal();
      const rows = ncrRows(query, u).map((n) => {
        const i = ncrItem(db, n, u);
        return [i.number, i.siteCode, i.status, i.disposition, i.orderNo, i.itemNo, i.itemName, i.quantity, i.unit, i.location, i.heldSince, i.daysHeld, i.supplierName, i.description, i.createdAt.slice(0, 16).replace('T', ' ')];
      });
      const text = csv(['Number', 'Site', 'Status', 'Disposition', 'Order', 'Item no', 'Item name', 'Quantity', 'Unit', 'Location', 'Held since', 'Days held', 'Supplier', 'Description', 'Created (UTC)'], rows);
      return { blob: new Blob([text], { type: 'text/csv;charset=utf-8' }), fileName: `ncrs-${today()}.csv` };
    },
    getNcr: async (id) => {
      const u = internal();
      return ncrDto(db, findNcr(id, u), u);
    },
    createNcr: async (input) => {
      const u = internal();
      forbid(canCreate(u), 'You cannot raise NCRs.');
      const now = nowIso();
      const n: MockNcr = {
        id: newId(), number: '', siteId: '', inspectionId: null, defectId: null, supplierId: null, orderNo: '', itemNo: '', itemName: '', quantity: 0, unit: 'pcs', location: '', heldSince: today(), description: '',
        status: 'Open', disposition: null, decisionComment: null, decidedAt: null, decidedById: null, concessionId: null, capaId: null, reinspectionId: null, closureComment: null, closedAt: null, closedById: null,
        sharedWithSupplierAt: null, createdAt: now, createdById: u.id, version: newId(), reviews: [],
      };
      let quantity = input.quantity ?? null;
      let description = input.description?.trim() ?? '';
      if (input.defectId) {
        const i = db.inspections.find((x) => x.defects.some((d) => d.id === input.defectId));
        const d = i?.defects.find((x) => x.id === input.defectId);
        if (!i || !d || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The defect was not found.');
        if (d.disposition !== 'Hold') invalid('defectId', 'An NCR is raised for a defect on Hold.');
        const open = db.flow.ncrs.find((x) => x.defectId === d.id && x.status !== 'Closed');
        if (open) fail(409, 'Conflict', `This defect already has an open NCR (${open.number}).`);
        Object.assign(n, { defectId: d.id, inspectionId: i.id, siteId: i.siteId, supplierId: d.supplierId ?? i.supplierId, orderNo: i.orderNo, itemNo: i.itemNo, itemName: i.itemName, heldSince: input.heldSince || d.createdAt.slice(0, 10) });
        quantity ??= d.quantity;
        description ||= `${i.number}: ${d.description} (${d.severity}).`;
      } else if (input.inspectionId) {
        const i = db.inspections.find((x) => x.id === input.inspectionId);
        if (!i || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The inspection was not found.');
        Object.assign(n, { inspectionId: i.id, siteId: i.siteId, supplierId: i.supplierId, orderNo: i.orderNo, itemNo: i.itemNo, itemName: i.itemName, heldSince: input.heldSince || today() });
        quantity ??= i.lotSize;
      } else {
        if (!input.siteId) return invalid('siteId', 'Choose the site.');
        forbid(canSeeSite(u, input.siteId), 'You do not have access to this site.');
        n.siteId = input.siteId;
        n.heldSince = input.heldSince || today();
      }
      if (input.supplierId) n.supplierId = input.supplierId;
      if (input.orderNo?.trim()) n.orderNo = input.orderNo.trim();
      if (input.itemNo?.trim()) n.itemNo = input.itemNo.trim();
      if (input.itemName?.trim()) n.itemName = input.itemName.trim();
      if (!n.itemNo && !n.itemName) invalid('itemNo', 'Give the item.');
      if (!(quantity !== null && quantity > 0)) invalid('quantity', 'Give the quantity on hold.');
      if (!input.location?.trim()) invalid('location', 'Location is required.');
      if (!description) invalid('description', 'Description is required.');
      if (n.heldSince > today()) invalid('heldSince', 'The material cannot be held from a future date.');
      n.quantity = quantity!;
      n.unit = input.unit?.trim() || 'pcs';
      n.location = input.location.trim();
      n.description = description;
      n.number = nextNumber('NCR', db.flow.ncrs.map((x) => x.number));
      db.flow.ncrs.push(n);
      ctx.audit('Ncr', n.id, 'Created', `NCR ${n.number} raised: ${n.quantity} ${n.unit} on hold at ${n.location}.`, { siteId: n.siteId });
      if (n.inspectionId) ctx.audit('Inspection', n.inspectionId, 'NCR raised', `NCR ${n.number} raised for material on hold.`);
      return ncrDto(db, n, u);
    },
    updateNcr: async (id, input) => {
      const u = internal();
      const n = findNcr(id, u);
      forbid((n.status === 'Open' || n.status === 'InReview') && (n.createdById === u.id || isManagerOf(u, n.siteId)), 'This NCR cannot be changed now.');
      checkVersion(n, input.version, 'NCR');
      if (!(input.quantity > 0)) invalid('quantity', 'Give the quantity on hold.');
      if (!input.location?.trim()) invalid('location', 'Location is required.');
      if (!input.description?.trim()) invalid('description', 'Description is required.');
      if (!input.heldSince || input.heldSince > today()) invalid('heldSince', 'The material cannot be held from a future date.');
      Object.assign(n, { quantity: input.quantity, unit: input.unit?.trim() || n.unit, location: input.location.trim(), heldSince: input.heldSince, description: input.description.trim(), version: newId() });
      ctx.audit('Ncr', n.id, 'Updated', `NCR ${n.number} changed.`, { siteId: n.siteId });
      return ncrDto(db, n, u);
    },
    startNcrReview: async (id, version) => {
      const u = internal();
      const n = findNcr(id, u);
      forbid(n.status === 'Open' && isManagerOf(u, n.siteId), 'Only a QC manager of the site can send an open NCR to review.');
      checkVersion(n, version, 'NCR');
      const board = boardOf(db, n.siteId);
      if (board.length === 0) invalid('board', 'The site has no NCR review board. An administrator sets it up in Settings › NCR board.');
      n.reviews = board.map((m) => ({ id: newId(), role: m.role, userId: m.userId, recommendation: null, comment: null, respondedAt: null }));
      n.status = 'InReview';
      n.version = newId();
      ctx.audit('Ncr', n.id, 'Review started', `NCR ${n.number} sent to review by ${board.length} board member(s).`, { siteId: n.siteId });
      notifyFlow(db, 'NcrReview', board.map((m) => m.userId), u, `/ncr/${n.id}`, (l) => fill(translate(l, 'flow.notify.ncrReview'), n.number), () => `${n.itemNo} ${n.itemName} · ${n.quantity} ${n.unit} · ${n.location}`);
      return ncrDto(db, n, u);
    },
    recommendNcr: async (id, input) => {
      const u = internal();
      const n = findNcr(id, u);
      const mine = n.reviews.filter((r) => r.userId === u.id);
      forbid(n.status === 'InReview' && mine.length > 0, 'Only a member of the review board can recommend while the NCR is in review.');
      if (!NCR_DISPOSITIONS.includes(input.recommendation)) invalid('recommendation', 'Choose use as is, rework, scrap, return to supplier or sort.');
      for (const r of mine) Object.assign(r, { recommendation: input.recommendation, comment: input.comment?.trim() || null, respondedAt: nowIso() });
      n.version = newId();
      ctx.audit('Ncr', n.id, 'Recommended', `${mine.map((r) => r.role).join(', ')}: ${input.recommendation}${input.comment?.trim() ? ` – ${input.comment.trim()}` : ''}`, { siteId: n.siteId });
      return ncrDto(db, n, u);
    },
    decideNcr: async (id, input) => {
      const u = internal();
      const n = findNcr(id, u);
      forbid(n.status === 'InReview' && isManagerOf(u, n.siteId), 'Only a QC manager of the site can decide an NCR in review.');
      checkVersion(n, input.version, 'NCR');
      if (!NCR_DISPOSITIONS.includes(input.disposition)) invalid('disposition', 'Choose use as is, rework, scrap, return to supplier or sort.');
      if (input.disposition === 'UseAsIs' && db.flow.concessions.find((c) => c.id === n.concessionId)?.status !== 'Approved') invalid('disposition', 'Use as is needs an approved concession. Request one from this NCR first.');
      Object.assign(n, { status: 'Decided', disposition: input.disposition, decisionComment: input.comment?.trim() || null, decidedAt: nowIso(), decidedById: u.id, version: newId() });
      ctx.audit('Ncr', n.id, 'Decided', `NCR ${n.number} decided: ${input.disposition}${n.decisionComment ? ` – ${n.decisionComment}` : ''}`, { siteId: n.siteId });
      notifyFlow(db, 'NcrDecided', [...n.reviews.map((r) => r.userId), n.createdById], u, `/ncr/${n.id}`, (l) => fill(translate(l, 'flow.notify.ncrDecided'), n.number, translate(l, `disposition.${input.disposition}`)), () => n.decisionComment ?? n.description);
      return ncrDto(db, n, u);
    },
    closeNcr: async (id, input) => {
      const u = internal();
      const n = findNcr(id, u);
      forbid(n.status === 'Decided' && isManagerOf(u, n.siteId), 'Only a QC manager of the site can close a decided NCR.');
      checkVersion(n, input.version, 'NCR');
      Object.assign(n, { status: 'Closed', closureComment: input.comment?.trim() || null, closedAt: nowIso(), closedById: u.id, version: newId() });
      ctx.audit('Ncr', n.id, 'Closed', `NCR ${n.number} closed${n.closureComment ? `: ${n.closureComment}` : '.'}`, { siteId: n.siteId });
      return ncrDto(db, n, u);
    },
    shareNcr: async (id, input) => {
      const u = internal();
      const n = findNcr(id, u);
      forbid(isManagerOf(u, n.siteId) && !!n.supplierId && n.status !== 'Open', 'Only a QC manager of the site can share an NCR with its supplier, once it is in review.');
      checkVersion(n, input.version, 'NCR');
      n.sharedWithSupplierAt = input.shared ? nowIso() : null;
      n.version = newId();
      ctx.audit('Ncr', n.id, input.shared ? 'Shared with supplier' : 'Sharing withdrawn', `NCR ${n.number} ${input.shared ? 'shared with' : 'no longer shared with'} ${db.suppliers.find((s) => s.id === n.supplierId)?.name ?? 'the supplier'}.`, { siteId: n.siteId });
      if (input.shared) {
        const users = db.users.filter((x) => x.isExternal && x.supplierId === n.supplierId).map((x) => x.id);
        notifyFlow(db, 'NcrShared', users, u, `/ncr/${n.id}`, (l) => fill(translate(l, 'flow.notify.ncrShared'), n.number), () => `${n.itemNo} ${n.itemName}`);
      }
      return ncrDto(db, n, u);
    },
    raiseNcrCapa: async (id) => {
      const u = internal();
      const n = findNcr(id, u);
      forbid(isManagerOf(u, n.siteId) && !n.capaId, 'Only a QC manager of the site can raise a CAPA from this NCR.');
      const existing = n.defectId ? db.capas.find((c) => c.defectId === n.defectId && c.status !== 'Closed') : undefined;
      if (existing) n.capaId = existing.id;
      else {
        const capa = await capasApi(ctx).createCapa({
          defectId: n.defectId,
          inspectionId: n.defectId ? null : n.inspectionId,
          siteId: n.defectId || n.inspectionId ? null : n.siteId,
          supplierId: n.supplierId,
          title: `${n.number}: ${n.itemName || n.itemNo}`.slice(0, 200),
          problem: n.description,
        });
        n.capaId = capa.id;
      }
      n.version = newId();
      ctx.audit('Ncr', n.id, 'CAPA raised', `CAPA ${db.capas.find((c) => c.id === n.capaId)?.number ?? ''} linked to NCR ${n.number}.`, { siteId: n.siteId });
      return ncrDto(db, n, u);
    },
    requestNcrConcession: async (id, input) => {
      const u = internal();
      const n = findNcr(id, u);
      forbid((n.status === 'Open' || n.status === 'InReview') && canCreate(u), 'A concession can be requested while the NCR is open or in review.');
      const current = db.flow.concessions.find((c) => c.id === n.concessionId);
      if (current && ['Requested', 'SecondApproval', 'Approved'].includes(current.status)) fail(409, 'Conflict', 'This NCR already has a concession.');
      const c = newConcession(db, { ...input, ncrId: n.id, defectId: null, inspectionId: null }, u);
      saveConcession(ctx, c, u);
      n.concessionId = c.id;
      n.version = newId();
      ctx.audit('Ncr', n.id, 'Concession requested', `Concession ${c.number} requested for NCR ${n.number}.`, { siteId: n.siteId });
      return ncrDto(db, n, u);
    },
    reinspectNcr: async (id) => {
      const u = internal();
      const n = findNcr(id, u);
      const dto = ncrDto(db, n, u);
      forbid(dto.can.canReinspect, 'A re-inspection starts from a decided NCR with rework or sorting, linked to an inspection.');
      const original = db.inspections.find((x) => x.id === n.inspectionId)!;
      const re = startReinspection(ctx, original, u);
      n.reinspectionId = re.id;
      n.version = newId();
      ctx.audit('Ncr', n.id, 'Re-inspection started', `Re-inspection ${re.number} started for NCR ${n.number}.`, { siteId: n.siteId });
      return ncrDto(db, n, u);
    },

    getSupplierNcrs: async (query = {}) => {
      const sid = supplierOf();
      const rows = db.flow.ncrs.filter((n) => n.supplierId === sid && n.sharedWithSupplierAt).sort((a, b) => (b.sharedWithSupplierAt ?? '').localeCompare(a.sharedWithSupplierAt ?? ''));
      const p = page(rows, query.page, query.pageSize);
      return { ...p, items: p.items.map((n) => supplierNcr(db, n)) };
    },
    getSupplierNcr: async (id) => {
      const sid = supplierOf();
      const n = db.flow.ncrs.find((x) => x.id === id && x.supplierId === sid && x.sharedWithSupplierAt);
      if (!n) return fail(404, 'Not found', 'The NCR was not found.');
      return supplierNcr(db, n);
    },
  };
}

/**
 * Demo data like Seed/FlowSeed.cs: NCR boards, a re-inspection pair, a supplier on tightened
 * sampling, an inspection waiting for a second approval, concessions and NCRs in every status.
 */
export function seedFlowDemo(db: MockDb): void {
  if (db.flow.ncrs.length > 0) return;
  const email = (e: string) => db.users.find((x) => x.email === e);
  const mette = email('mette.holm@example.com');
  const jonas = email('jonas.berg@example.com');
  const freja = email('freja.lund@example.com');
  const anna = email('anna.kowalska@example.com');
  const piotr = email('piotr.nowak@example.com');
  const giulia = email('giulia.rossi@example.com');
  const sara = email('sara.dahl@example.com');
  if (!mette || !jonas || !freja || !anna || !piotr || !giulia || !sara) return;
  const now = Date.now();
  const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
  const dk = db.sites.find((s) => s.code === 'DK')!.id;
  const pl = db.sites.find((s) => s.code === 'PL')!.id;
  const it = db.sites.find((s) => s.code === 'IT')!.id;
  db.flow.boards = [
    { siteId: dk, members: [{ role: 'Quality', userId: mette.id }, { role: 'Production', userId: freja.id }, { role: 'Purchasing', userId: sara.id }] },
    { siteId: pl, members: [{ role: 'Quality', userId: anna.id }, { role: 'Production', userId: piotr.id }] },
  ];
  const audit = (type: string, id: Id, user: MockUser, at: string, action: string, text: string, siteId: Id) =>
    db.audit.push({ id: newId(), at, userId: user.id, userName: user.name, entityType: type, entityId: id, siteId, action, text, changes: [] });

  // 1. Re-inspection pair at Denmark.
  const failed = db.inspections
    .filter((i) => i.siteId === dk && i.status === 'Approved' && i.result === 'Fail' && !i.originalInspectionId && (i.approvedAt ?? '') < daysAgo(3))
    .sort((a, b) => (b.approvedAt ?? '').localeCompare(a.approvedAt ?? ''))[0];
  if (failed) {
    for (const d of failed.defects) if (d.disposition === 'Reject' || d.disposition === 'Accept') d.disposition = 'Rework';
    const start = new Date(Date.parse(failed.approvedAt!) + 86_400_000).toISOString();
    const year = new Date().getUTCFullYear();
    const seq = db.inspections.filter((i) => i.number.startsWith(`QC-${year}-`)).length + 1;
    const re: MockInspection = {
      ...structuredClone(failed),
      id: newId(),
      number: `QC-${year}-${String(seq).padStart(5, '0')}`,
      originalInspectionId: failed.id,
      switchStateId: null,
      switchCounted: false,
      createdAt: start,
      submittedAt: new Date(Date.parse(start) + 2 * 3_600_000).toISOString(),
      approvedAt: new Date(Date.parse(start) + 5 * 3_600_000).toISOString(),
      status: 'Approved',
      computedResult: 'Pass',
      result: 'Pass',
      overrideComment: null,
      returnComment: null,
      returnCount: 0,
      defects: [],
      photos: [],
      signatures: [],
      sharedWithSupplierAt: null,
      sharedWithSupplierById: null,
      version: newId(),
    };
    re.answers = re.answers.map((a) => ({ ...a, outcome: a.outcome === 'Fail' ? 'Pass' : a.outcome, answeredAt: start }));
    db.inspections.push(re);
    audit('Inspection', re.id, mette, start, 'Re-inspection started', `Re-inspection ${re.number} of ${failed.number} after rework.`, dk);
  }

  // 2. Baltic Rubber (S-1002) on tightened inspection for incoming goods.
  const weak = db.suppliers.find((s) => s.number === 'S-1002');
  if (weak) {
    const lots = db.inspections
      .filter((i) => i.supplierId === weak.id && i.inspectionTypeId === TYPE_IDS.Incoming && !i.originalInspectionId && i.status === 'Approved')
      .sort((a, b) => (a.approvedAt ?? '').localeCompare(b.approvedAt ?? ''))
      .slice(-5);
    const state: MockSwitchState = {
      id: newId(),
      supplierId: weak.id,
      productTypeId: lots[lots.length - 1]?.productTypeId ?? null,
      inspectionTypeId: TYPE_IDS.Incoming,
      severity: 'Tightened',
      discontinued: false,
      switchingScore: 0,
      recentLots: '',
      tightenedAccepted: 1,
      tightenedRejected: 0,
      lotCount: Math.max(6, lots.length + 1),
      lastLotAt: lots[lots.length - 1]?.approvedAt ?? daysAgo(4),
      version: newId(),
    };
    db.flow.states.push(state);
    const marks = [true, false, true, false, true];
    marks.forEach((accepted, k) => {
      const lot = lots[k];
      const at = lot?.approvedAt ?? daysAgo(30 - k * 5);
      const after: AqlSeverity = k >= 3 ? 'Tightened' : 'Normal';
      db.flow.events.push({ id: newId(), stateId: state.id, at, kind: 'Lot', inspectionId: lot?.id ?? null, inspectionNumber: lot?.number ?? null, accepted, severityBefore: k > 3 ? 'Tightened' : 'Normal', severityAfter: after, scoreAfter: 0, text: accepted ? 'Lot accepted.' : 'Lot not accepted.', userId: null });
      if (k === 3) {
        db.flow.events.push({ id: newId(), stateId: state.id, at: new Date(Date.parse(at) + 1000).toISOString(), kind: 'Switch', inspectionId: lot?.id ?? null, inspectionNumber: lot?.number ?? null, accepted: null, severityBefore: 'Normal', severityAfter: 'Tightened', scoreAfter: 0, text: '2 of the last 4 lots were not accepted.', userId: null });
      }
    });
  }

  // 3. Waiting for a second approval: the first approver changed the result to a better one.
  const waiting = db.inspections.filter((i) => i.siteId === dk && i.status === 'Submitted').sort((a, b) => (b.submittedAt ?? '').localeCompare(a.submittedAt ?? ''))[0];
  if (waiting) {
    const at = new Date(Math.min(Date.parse(waiting.submittedAt ?? daysAgo(0)) + 45 * 60_000, now - 5 * 60_000)).toISOString();
    if (waiting.computedResult === 'Pass') waiting.computedResult = 'ConditionalPass';
    waiting.result = 'Pass';
    waiting.overrideComment = 'Marks are on the packaging only; the parts themselves are fine.';
    waiting.status = 'SecondApproval';
    waiting.secondApprovalReasons = ['Override'];
    waiting.version = newId();
    db.flow.approvalRecords.push({ id: newId(), entityType: 'Inspection', entityId: waiting.id, level: 1, decision: 'Approved', result: 'Pass', userId: mette.id, at, comment: waiting.overrideComment, superseded: false });
    audit('Inspection', waiting.id, mette, at, 'First approval', `Inspection ${waiting.number} approved as Pass; waiting for a second approval (result changed to a better one).`, dk);
  }

  // 4. Concessions: one waiting at Poland, one approved at Denmark.
  const year = new Date().getUTCFullYear();
  const vistula = db.suppliers.find((s) => s.number === 'S-1004');
  const con = (n: number, c: Partial<MockConcession> & Pick<MockConcession, 'siteId' | 'requestedById' | 'createdAt'>): MockConcession => {
    const row: MockConcession = {
      id: newId(), number: `CON-${year}-${String(n).padStart(5, '0')}`, inspectionId: null, defectId: null, ncrId: null, supplierId: null, itemNo: '', itemName: '', lotNo: '', quantity: 0, unit: 'pcs',
      deviation: '', reason: '', validUntil: new Date(now + 30 * 86_400_000).toISOString().slice(0, 10), validQuantity: null, customerApprovalNeeded: false, customerReference: null,
      status: 'Requested', decisionComment: null, decidedAt: null, version: newId(), ...c,
    };
    db.flow.concessions.push(row);
    audit('Concession', row.id, db.users.find((x) => x.id === row.requestedById)!, row.createdAt, 'Requested', `Concession ${row.number} requested: ${row.deviation}`, row.siteId);
    return row;
  };
  con(1, {
    siteId: dk, requestedById: jonas.id, createdAt: daysAgo(9), supplierId: weak?.id ?? null, itemNo: 'OR-40-NBR', itemName: 'O-ring 40 mm NBR', lotNo: 'B-8812', quantity: 1200, validQuantity: 1200,
    deviation: 'Flash on the parting line up to 0.15 mm against 0.10 mm.', reason: 'Customer accepts the flash for this order; parts pass the leak test.', status: 'Approved',
    customerApprovalNeeded: true, customerReference: 'Customer e-mail', decidedAt: daysAgo(8), decisionComment: 'Approved for this lot only.',
  });
  const approved = db.flow.concessions[db.flow.concessions.length - 1]!;
  db.flow.approvalRecords.push(
    { id: newId(), entityType: 'Concession', entityId: approved.id, level: 1, decision: 'Approved', result: null, userId: mette.id, at: daysAgo(8.2), comment: 'Leak test passed on 50 parts.', superseded: false },
    { id: newId(), entityType: 'Concession', entityId: approved.id, level: 2, decision: 'Approved', result: null, userId: sara.id, at: daysAgo(8), comment: 'Approved for this lot only.', superseded: false },
  );
  con(2, {
    siteId: pl, requestedById: piotr.id, createdAt: daysAgo(1), supplierId: vistula?.id ?? null, itemNo: 'PU-FOAM-45', itemName: 'Polyurethane foam sheet 45 Shore 00', lotNo: 'L-24117', quantity: 320, validQuantity: 320,
    deviation: 'Hardness 41–43 Shore 00 against 45 ± 3 on one delivery.', reason: 'Used for packaging inserts where hardness is not critical; a new delivery takes three weeks.',
  });

  // 5. NCRs in every status.
  let seq = 0;
  const ncr = (c: Partial<MockNcr> & Pick<MockNcr, 'siteId' | 'createdById' | 'createdAt' | 'description' | 'location' | 'quantity'>): MockNcr => {
    seq += 1;
    const row: MockNcr = {
      id: newId(), number: `NCR-${year}-${String(seq).padStart(5, '0')}`, inspectionId: null, defectId: null, supplierId: null, orderNo: '', itemNo: '', itemName: '', unit: 'pcs', heldSince: c.createdAt.slice(0, 10),
      status: 'Open', disposition: null, decisionComment: null, decidedAt: null, decidedById: null, concessionId: null, capaId: null, reinspectionId: null, closureComment: null, closedAt: null, closedById: null,
      sharedWithSupplierAt: null, version: newId(), reviews: [], ...c,
    };
    db.flow.ncrs.push(row);
    audit('Ncr', row.id, db.users.find((x) => x.id === row.createdById)!, row.createdAt, 'Created', `NCR ${row.number} raised: ${row.description}`, row.siteId);
    return row;
  };
  const held = db.inspections
    .filter((i) => i.siteId === dk && i.status === 'Approved' && i.id !== failed?.id && !i.originalInspectionId && i.defects.length > 0)
    .sort((a, b) => (b.approvedAt ?? '').localeCompare(a.approvedAt ?? ''))[0];
  const heldDefect = held?.defects[0];
  if (heldDefect) heldDefect.disposition = 'Hold';
  ncr({
    siteId: dk, createdById: jonas.id, createdAt: daysAgo(1), inspectionId: held?.id ?? null, defectId: heldDefect?.id ?? null, supplierId: heldDefect?.supplierId ?? held?.supplierId ?? null,
    orderNo: held?.orderNo ?? '', itemNo: held?.itemNo ?? 'RS-40', itemName: held?.itemName ?? 'Rotary seal 40 mm', quantity: heldDefect ? Math.max(50, heldDefect.quantity * 50) : 400,
    location: 'Quarantine rack Q2', description: 'Parts on hold after the inspection found the defect; the rest of the lot waits in quarantine.',
  });
  ncr({
    siteId: pl, createdById: anna.id, createdAt: daysAgo(4), supplierId: vistula?.id ?? null, itemNo: 'PU-FOAM-45', itemName: 'Polyurethane foam sheet 45 Shore 00', quantity: 640, location: 'Warehouse B, bay 7',
    description: 'Second delivery with hardness at the lower limit; held until the board decides.', status: 'InReview', sharedWithSupplierAt: daysAgo(3),
    reviews: [
      { id: newId(), role: 'Quality', userId: anna.id, recommendation: 'ReturnToSupplier', comment: 'Second time this quarter; return and ask for a test report.', respondedAt: daysAgo(2) },
      { id: newId(), role: 'Production', userId: piotr.id, recommendation: null, comment: null, respondedAt: null },
    ],
  });
  ncr({
    siteId: dk, createdById: mette.id, createdAt: daysAgo(9), itemNo: 'GK-120', itemName: 'Die-cut gasket 120 mm', quantity: 900, location: 'Production hall, line 3',
    description: 'Burrs on the inner edge after the die was re-sharpened.', status: 'Decided', disposition: 'Rework', decisionComment: 'Rework on line 3, then re-inspect the lot.', decidedAt: daysAgo(7), decidedById: mette.id,
    reviews: [
      { id: newId(), role: 'Quality', userId: mette.id, recommendation: 'Rework', comment: 'Deburr by hand; 100 % visual check.', respondedAt: daysAgo(8) },
      { id: newId(), role: 'Production', userId: freja.id, recommendation: 'Rework', comment: 'Two operators can do it this week.', respondedAt: daysAgo(8) },
      { id: newId(), role: 'Purchasing', userId: sara.id, recommendation: null, comment: null, respondedAt: null },
    ],
  });
  ncr({
    siteId: it, createdById: giulia.id, createdAt: daysAgo(30), itemNo: 'AD-LINER-2', itemName: 'Adhesive gasket with release liner', quantity: 150, location: 'Dispatch area',
    description: 'Adhesive transferred to the liner after storage above 30 °C.', status: 'Closed', disposition: 'Scrap', decisionComment: 'Scrap the 150 pcs.', decidedAt: daysAgo(28), decidedById: giulia.id,
    closureComment: 'Scrapped; scrap note 2026-118.', closedAt: daysAgo(26), closedById: giulia.id,
    reviews: [{ id: newId(), role: 'Quality', userId: giulia.id, recommendation: 'Scrap', comment: 'Cannot be restored.', respondedAt: daysAgo(29) }],
  });
  db.audit.sort((a, b) => b.at.localeCompare(a.at));
}
