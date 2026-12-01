// CAPAs in the mock, with the same rules as CapaService / CapaNotifier / CapaReminderJob.
import type { Api } from '../api';
import type {
  Capa,
  CapaActionInput,
  CapaActionKind,
  CapaListItem,
  CapaPermissions,
  CapaQuery,
  CapaStatus,
  Id,
  LanguageCode,
  Severity,
  Text,
} from '../types';
import { CAPA_ACTION_KINDS, SEVERITIES } from '../types';
import { canSeeSite, MAX_PAGE_SIZE, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { notifyCapaEscalated } from './supplierNotify';
import { channels } from './preferences';
import { canStartEightD, canStopEightD, disciplinesOf, notDone, stepList, type MockDiscipline } from './eightD';

export interface MockCapaAction {
  id: Id;
  kind: CapaActionKind;
  description: string;
  ownerId: Id;
  dueDate: string;
  completedAt: string | null;
  completedById: Id | null;
  completionNote: string | null;
  createdAt: string;
}

export interface MockCapa {
  id: Id;
  number: string;
  siteId: Id;
  inspectionId: Id | null;
  defectId: Id | null;
  supplierId: Id | null;
  title: string;
  problem: string;
  rootCause: string | null;
  severity: Severity;
  ownerId: Id;
  dueDate: string;
  status: CapaStatus;
  supplierEscalated: boolean;
  supplierEscalatedAt: string | null;
  supplierReference: string | null;
  supplierResponse?: string | null;
  supplierRespondedAt?: string | null;
  verificationNote: string | null;
  returnComment: string | null;
  closureComment: string | null;
  createdAt: string;
  createdById: Id;
  startedAt: string | null;
  submittedAt: string | null;
  closedAt: string | null;
  closedById: Id | null;
  updatedAt: string;
  version: Id;
  actions: MockCapaAction[];
  /** Release 4 (P07): worked as an 8D report, with its disciplines. */
  eightD?: boolean;
  disciplines?: MockDiscipline[];
}

/** Reminder window of the job (days before the due date). */
export const CAPA_DUE_SOON_DAYS = 3;

/** Today as yyyy-MM-dd (UTC), like the server. */
export const todayIso = (): string => new Date().toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Built-in supplier escalation process (same text as CapaService.DefaultEscalationText). */
export const DEFAULT_ESCALATION_TEXT: Text = {
  en: "1. Check that the defect is the supplier's responsibility (purchase order, drawing, agreed specification).\n2. Contact the supplier's quality contact by e-mail with the CAPA number, photos, quantities and the disposition.\n3. Ask for containment within 2 working days and a root cause analysis (8D) within 10 working days.\n4. Write the supplier's reference on the CAPA and mark it as escalated.\n5. Verify the supplier's actions on the next deliveries before closing the CAPA.",
  da: "1. Kontrollér, at fejlen er leverandørens ansvar (indkøbsordre, tegning, aftalt specifikation).\n2. Kontakt leverandørens kvalitetskontakt pr. e-mail med CAPA-nummer, fotos, antal og disponering.\n3. Bed om umiddelbare handlinger inden for 2 arbejdsdage og en årsagsanalyse (8D) inden for 10 arbejdsdage.\n4. Skriv leverandørens reference på CAPA'en, og markér den som eskaleret.\n5. Verificér leverandørens handlinger på de næste leverancer, før CAPA'en lukkes.",
  pl: '1. Sprawdź, czy wada leży po stronie dostawcy (zamówienie, rysunek, uzgodniona specyfikacja).\n2. Skontaktuj się e-mailem z osobą ds. jakości u dostawcy, podając numer CAPA, zdjęcia, ilości i decyzję.\n3. Poproś o działania natychmiastowe w ciągu 2 dni roboczych i analizę przyczyn (8D) w ciągu 10 dni roboczych.\n4. Wpisz numer referencyjny dostawcy w sprawie CAPA i oznacz ją jako eskalowaną.\n5. Przed zamknięciem sprawy CAPA sprawdź skuteczność działań dostawcy na kolejnych dostawach.',
  it: "1. Verifica che il difetto sia responsabilità del fornitore (ordine d'acquisto, disegno, specifica concordata).\n2. Contatta via e-mail il referente qualità del fornitore indicando il numero CAPA, foto, quantità e la decisione.\n3. Chiedi un contenimento entro 2 giorni lavorativi e un'analisi delle cause (8D) entro 10 giorni lavorativi.\n4. Riporta il riferimento del fornitore nella CAPA e segnala che è stata inoltrata al fornitore.\n5. Verifica le azioni del fornitore sulle consegne successive prima di chiudere la CAPA.",
};

// ----- Notifications (same kinds and texts as CapaNotifier.cs / NotificationTexts.cs) -----

type CapaEvent = 'assigned' | 'action' | 'due' | 'overdue' | 'actionDue' | 'actionOverdue' | 'submitted' | 'returned' | 'closed';

const KIND: Record<CapaEvent, string> = {
  assigned: 'CapaAssigned',
  action: 'CapaActionAssigned',
  due: 'CapaDueSoon',
  overdue: 'CapaOverdue',
  actionDue: 'CapaActionDueSoon',
  actionOverdue: 'CapaActionOverdue',
  submitted: 'CapaVerification',
  returned: 'CapaReturned',
  closed: 'CapaClosed',
};

const TEXTS: Record<LanguageCode, Record<string, string>> = {
  en: {
    'assigned.title': '{0}: you are responsible',
    'assigned.intro': '{0} made you responsible for this CAPA.',
    'action.title': '{0}: new action for you',
    'action.intro': '{0} gave you an action in this CAPA.',
    'due.title': '{0} is due on {1}',
    'due.intro': 'This CAPA is not closed yet and is due soon.',
    'overdue.title': '{0} is overdue',
    'overdue.intro': 'This CAPA was due on {1} and is not closed.',
    'actionDue.title': 'Action in {0} is due on {1}',
    'actionDue.intro': 'Your action is not done yet and is due soon.',
    'actionOverdue.title': 'Action in {0} is overdue',
    'actionOverdue.intro': 'This action was due on {1} and is not done.',
    'submitted.title': '{0} is waiting for verification',
    'submitted.intro': '{0} has completed the actions and asks you to verify that they are effective.',
    'returned.title': '{0} was sent back to you',
    'returned.intro': '{0} did not accept the verification. Please continue the work.',
    'closed.title': '{0} was closed',
    'closed.intro': '{0} verified the actions as effective and closed the CAPA.',
    open: 'Open the CAPA',
  },
  da: {
    'assigned.title': '{0}: du er ansvarlig',
    'assigned.intro': '{0} har gjort dig ansvarlig for denne CAPA.',
    'action.title': '{0}: ny handling til dig',
    'action.intro': '{0} har givet dig en handling i denne CAPA.',
    'due.title': '{0} har frist {1}',
    'due.intro': 'Denne CAPA er ikke lukket endnu, og fristen nærmer sig.',
    'overdue.title': '{0} har overskredet fristen',
    'overdue.intro': 'Fristen for denne CAPA var {1}, og den er ikke lukket.',
    'actionDue.title': 'Handling i {0} har frist {1}',
    'actionDue.intro': 'Din handling er ikke udført endnu, og fristen nærmer sig.',
    'actionOverdue.title': 'Handling i {0} har overskredet fristen',
    'actionOverdue.intro': 'Fristen for denne handling var {1}, og den er ikke udført.',
    'submitted.title': '{0} afventer verifikation',
    'submitted.intro': '{0} har gennemført handlingerne og beder dig verificere, at de er effektive.',
    'returned.title': '{0} er sendt tilbage til dig',
    'returned.intro': '{0} har ikke godkendt verifikationen. Fortsæt arbejdet.',
    'closed.title': '{0} er lukket',
    'closed.intro': "{0} har verificeret handlingerne som effektive og lukket CAPA'en.",
    open: "Åbn CAPA'en",
  },
  pl: {
    'assigned.title': '{0}: jesteś osobą odpowiedzialną',
    'assigned.intro': '{0} przypisuje Ci odpowiedzialność za tę sprawę CAPA.',
    'action.title': '{0}: nowe działanie dla Ciebie',
    'action.intro': '{0} przypisuje Ci działanie w tej sprawie CAPA.',
    'due.title': '{0}: termin {1}',
    'due.intro': 'Ta sprawa CAPA nie jest jeszcze zamknięta, a termin się zbliża.',
    'overdue.title': '{0}: termin minął',
    'overdue.intro': 'Termin tej sprawy CAPA upłynął {1}, a sprawa nie jest zamknięta.',
    'actionDue.title': 'Działanie w {0}: termin {1}',
    'actionDue.intro': 'Twoje działanie nie zostało jeszcze wykonane, a termin się zbliża.',
    'actionOverdue.title': 'Działanie w {0}: termin minął',
    'actionOverdue.intro': 'Termin tego działania upłynął {1}, a działanie nie zostało wykonane.',
    'submitted.title': '{0} czeka na weryfikację',
    'submitted.intro': 'Działania zostały zakończone przez: {0}. Sprawdź, czy są skuteczne.',
    'returned.title': '{0} została Ci odesłana',
    'returned.intro': 'Weryfikacja nie została zaakceptowana przez: {0}. Kontynuuj pracę.',
    'closed.title': '{0} została zamknięta',
    'closed.intro': 'Działania zostały uznane za skuteczne, a sprawa CAPA zamknięta przez: {0}.',
    open: 'Otwórz sprawę CAPA',
  },
  it: {
    'assigned.title': '{0}: sei il responsabile',
    'assigned.intro': '{0} ti ha nominato responsabile di questa CAPA.',
    'action.title': '{0}: nuova azione per te',
    'action.intro': "{0} ti ha assegnato un'azione in questa CAPA.",
    'due.title': '{0} scade il {1}',
    'due.intro': 'Questa CAPA non è ancora chiusa e la scadenza si avvicina.',
    'overdue.title': '{0} è scaduta',
    'overdue.intro': 'Questa CAPA scadeva il {1} e non è chiusa.',
    'actionDue.title': "Un'azione in {0} scade il {1}",
    'actionDue.intro': 'La tua azione non è ancora completata e la scadenza si avvicina.',
    'actionOverdue.title': "Un'azione in {0} è scaduta",
    'actionOverdue.intro': 'Questa azione scadeva il {1} e non è completata.',
    'submitted.title': '{0} è in attesa di verifica',
    'submitted.intro': "{0} ha completato le azioni e ti chiede di verificarne l'efficacia.",
    'returned.title': '{0} ti è stata rimandata indietro',
    'returned.intro': '{0} non ha accettato la verifica. Continua il lavoro.',
    'closed.title': '{0} è stata chiusa',
    'closed.intro': "{0} ha verificato l'efficacia delle azioni e ha chiuso la CAPA.",
    open: 'Apri la CAPA',
  },
};

const LOCALES: Record<LanguageCode, string> = { en: 'en-GB', da: 'da-DK', pl: 'pl-PL', it: 'it-IT' };

const formatDate = (lang: LanguageCode, date: string) => new Intl.DateTimeFormat(LOCALES[lang], { timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

const fill = (template: string, args: string[]) => template.replace(/\{(\d)\}/g, (m, n: string) => args[Number(n)] ?? m);

/**
 * One notification (and outbox e-mail) per recipient in their language; never to the actor; at most
 * once per dedup key and recipient. `{0}` is the actor (intro) or the number (title), `{1}` the date.
 */
function notify(db: MockDb, event: CapaEvent, c: MockCapa, recipients: Id[], actor: MockUser | null, opts: { date?: string; note?: string | null; dedup?: string } = {}): number {
  const link = `/capa/${c.id}`;
  let count = 0;
  for (const id of new Set(recipients)) {
    const user = db.users.find((x) => x.id === id && x.active);
    if (!user || user.id === actor?.id) continue;
    const key = opts.dedup ? `${opts.dedup}:${user.id}` : undefined;
    if (key && db.notifications.some((n) => n.dedupKey === key)) continue;
    const wants = channels(user, KIND[event]);
    if (!wants.inApp && !wants.email) continue;
    const lang = user.language;
    const date = opts.date ? formatDate(lang, opts.date) : '';
    const t = (k: string) => TEXTS[lang][k] ?? TEXTS.en[k] ?? k;
    const title = fill(t(`${event}.title`), [c.number, date]);
    const intro = fill(t(`${event}.intro`), [actor?.name ?? '', date]);
    const body = [intro, c.title, opts.note ? `“${opts.note}”` : ''].filter(Boolean).join(' ');
    // In-app off: a hidden, read row still keeps the dedup key, so the reminder is not sent again.
    if (wants.inApp || key) db.notifications.push({ id: newId(), userId: user.id, createdAt: nowIso(), kind: KIND[event], title, text: body, link, read: !wants.inApp, dedupKey: key, hidden: !wants.inApp });
    if (wants.email && user.email) {
      db.outbox.unshift({ id: newId(), createdAt: nowIso(), to: user.email, subject: `DAFA Quality: ${title}`, body: [title, '', intro, '', c.title, ...(opts.note ? ['', opts.note] : []), '', `${t('open')}: ${link}`].join('\n'), htmlBody: null, sentAt: null, lastError: null });
    }
    count += 1;
  }
  return count;
}

const siteManagers = (db: MockDb, siteId: Id): Id[] =>
  db.users.filter((x) => x.active && !x.isExternal && x.roles.includes('QcManager') && x.siteIds.includes(siteId)).map((x) => x.id);

/** The owner, the site's QC managers (when Settings › General says so) and the extra recipients. */
function overdueRecipients(db: MockDb, c: MockCapa): Id[] {
  const s = db.notificationAdmin;
  const extra = s.overdueExtraUserIds.filter((id) => db.users.some((u) => u.id === id && u.active && !u.isExternal));
  return [c.ownerId, ...(s.overdueToSiteManagers ? siteManagers(db, c.siteId) : []), ...extra];
}

/** The hourly reminder job (CapaReminderJob): due within 3 days, overdue (with escalation to the site's QC managers). */
export function runCapaReminders(db: MockDb, today: string = todayIso()): string {
  const soon = addDays(today, CAPA_DUE_SOON_DAYS);
  let dueSoon = 0;
  let overdue = 0;
  let actionsDueSoon = 0;
  let actionsOverdue = 0;
  for (const c of db.capas) {
    if (c.status === 'Closed' || c.dueDate > soon) continue;
    if (c.dueDate < today) {
      if (notify(db, 'overdue', c, overdueRecipients(db, c), null, { date: c.dueDate, dedup: `capa-overdue:${c.id}:${c.dueDate}` }) > 0) overdue += 1;
    } else if (c.status !== 'Verification' && notify(db, 'due', c, [c.ownerId], null, { date: c.dueDate, dedup: `capa-due:${c.id}:${c.dueDate}` }) > 0) {
      dueSoon += 1;
    }
  }
  for (const c of db.capas) {
    if (c.status !== 'Open' && c.status !== 'InProgress') continue;
    for (const a of c.actions) {
      if (a.completedAt || a.dueDate > soon) continue;
      if (a.dueDate < today) {
        if (notify(db, 'actionOverdue', c, [a.ownerId, c.ownerId], null, { date: a.dueDate, dedup: `capa-action-overdue:${a.id}:${a.dueDate}` }) > 0) actionsOverdue += 1;
      } else if (notify(db, 'actionDue', c, [a.ownerId], null, { date: a.dueDate, dedup: `capa-action-due:${a.id}:${a.dueDate}` }) > 0) {
        actionsDueSoon += 1;
      }
    }
  }
  return `CAPAs: ${dueSoon} due soon, ${overdue} overdue. Actions: ${actionsDueSoon} due soon, ${actionsOverdue} overdue.`;
}

// ----- Rules (CapaService) -----

const isManager = (c: MockCapa, u: MockUser) => canSeeSite(u, c.siteId) && (u.roles.includes('QcManager') || u.roles.includes('Admin'));
const isOwner = (c: MockCapa, u: MockUser) => c.ownerId === u.id;
const working = (c: MockCapa) => c.status === 'Open' || c.status === 'InProgress';

export function capaPermissions(c: MockCapa, u: MockUser): CapaPermissions {
  return {
    canEdit: c.status !== 'Closed' && (isManager(c, u) || (isOwner(c, u) && c.status !== 'Verification')),
    canAssign: c.status !== 'Closed' && isManager(c, u),
    canEditActions: working(c) && (isManager(c, u) || isOwner(c, u)),
    canStart: c.status === 'Open' && (isManager(c, u) || isOwner(c, u)),
    canSubmit: working(c) && (isManager(c, u) || isOwner(c, u)),
    canVerify: c.status === 'Verification' && isManager(c, u),
    canDelete: c.status === 'Open' && isManager(c, u) && c.actions.every((a) => !a.completedAt),
  };
}

const isOverdue = (c: MockCapa, today: string) => c.status !== 'Closed' && c.dueDate < today;

function canOwn(db: MockDb, userId: Id, siteId: Id): boolean {
  const u = db.users.find((x) => x.id === userId && x.active && !x.isExternal);
  return !!u && (u.roles.includes('Admin') || u.roles.includes('Management') || u.siteIds.includes(siteId));
}

const KIND_ORDER: Record<CapaActionKind, number> = { Containment: 0, Corrective: 1, Preventive: 2 };

export function toCapaDto(db: MockDb, c: MockCapa, u: MockUser, today: string = todayIso()): Capa {
  const name = (id: Id | null) => db.users.find((x) => x.id === id)?.name ?? '';
  const { actions, createdById, closedById, disciplines: _d, ...rest } = c;
  void _d;
  return {
    ...rest,
    siteCode: db.sites.find((s) => s.id === c.siteId)?.code ?? '',
    inspectionNumber: db.inspections.find((i) => i.id === c.inspectionId)?.number ?? null,
    defectDescription: db.inspections.flatMap((i) => i.defects).find((d) => d.id === c.defectId)?.description ?? null,
    supplierName: db.suppliers.find((s) => s.id === c.supplierId)?.name ?? null,
    supplierResponse: c.supplierResponse ?? null,
    supplierRespondedAt: c.supplierRespondedAt ?? null,
    ownerName: name(c.ownerId),
    overdue: isOverdue(c, today),
    createdByName: name(createdById),
    closedByName: closedById ? name(closedById) : null,
    actions: [...actions]
      .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.createdAt.localeCompare(b.createdAt))
      .map(({ completedById, ...a }) => ({
        ...a,
        ownerName: name(a.ownerId),
        done: !!a.completedAt,
        overdue: !a.completedAt && c.status !== 'Closed' && a.dueDate < today,
        completedByName: completedById ? name(completedById) : null,
      })),
    history: db.audit.filter((a) => a.entityType === 'Capa' && a.entityId === c.id).map((a) => ({ at: a.at, userName: a.userName, action: a.action, text: a.text })),
    eightD: !!c.eightD,
    disciplines: c.eightD ? disciplinesOf(db, c, u, today) : [],
    can: { ...capaPermissions(c, u), canStartEightD: canStartEightD(c, u), canStopEightD: canStopEightD(c, u) },
  };
}

function toListItem(db: MockDb, c: MockCapa, today: string): CapaListItem {
  return {
    id: c.id,
    number: c.number,
    title: c.title,
    siteId: c.siteId,
    siteCode: db.sites.find((s) => s.id === c.siteId)?.code ?? '',
    status: c.status,
    severity: c.severity,
    ownerId: c.ownerId,
    ownerName: db.users.find((x) => x.id === c.ownerId)?.name ?? '',
    dueDate: c.dueDate,
    overdue: isOverdue(c, today),
    inspectionId: c.inspectionId,
    inspectionNumber: db.inspections.find((i) => i.id === c.inspectionId)?.number ?? null,
    defectId: c.defectId,
    supplierId: c.supplierId,
    supplierName: db.suppliers.find((s) => s.id === c.supplierId)?.name ?? null,
    supplierEscalated: c.supplierEscalated,
    actionsTotal: c.actions.length,
    actionsOpen: c.actions.filter((a) => !a.completedAt).length,
    createdAt: c.createdAt,
    closedAt: c.closedAt,
  };
}

type CapasApi = Pick<
  Api,
  | 'getCapas'
  | 'exportCapas'
  | 'getCapa'
  | 'createCapa'
  | 'updateCapa'
  | 'deleteCapa'
  | 'startCapa'
  | 'submitCapa'
  | 'closeCapa'
  | 'returnCapa'
  | 'addCapaAction'
  | 'updateCapaAction'
  | 'completeCapaAction'
  | 'deleteCapaAction'
  | 'getSupplierEscalationText'
  | 'saveSupplierEscalationText'
>;

const short = (text: string) => (text.length <= 80 ? text : `${text.slice(0, 77)}...`);

export function capasApi(ctx: MockContext): CapasApi {
  const { db } = ctx;
  const internal = () => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'CAPAs are internal.');
    return u;
  };
  const find = (id: Id, u: MockUser) => {
    const c = db.capas.find((x) => x.id === id);
    if (!c || !canSeeSite(u, c.siteId)) return fail(404, 'Not found', 'The CAPA was not found.');
    return c;
  };
  const forbid = (cond: boolean, message: string) => {
    if (!cond) fail(403, 'Forbidden', message);
  };
  const checkVersion = (c: MockCapa, version: Id) => {
    if (version !== c.version) fail(409, 'Conflict', 'Someone else changed this CAPA. Reload to see the latest version.');
  };
  const touch = (c: MockCapa) => {
    c.updatedAt = nowIso();
    c.version = newId();
  };
  const checkDue = (field: string, due: string, current: string | null) => {
    if (due === current) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) invalid(field, 'Give the due date as yyyy-MM-dd.');
    if (due < todayIso()) invalid(field, 'The due date cannot be in the past.');
    if (due > addDays(todayIso(), 731)) invalid(field, 'The due date can be at most two years ahead.');
  };
  const nameOf = (id: Id) => db.users.find((x) => x.id === id)?.name ?? '?';

  const filtered = (query: CapaQuery, u: MockUser) => {
    const today = todayIso();
    const statuses = (query.status ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const q = query.q?.trim().toLowerCase() ?? '';
    return db.capas
      .filter((c) => canSeeSite(u, c.siteId))
      .filter((c) => (!query.siteId || c.siteId === query.siteId) && (statuses.length === 0 || statuses.includes(c.status)))
      .filter((c) => (!query.ownerId || c.ownerId === query.ownerId) && (!query.severity || c.severity === query.severity))
      .filter((c) => !query.mine || c.ownerId === u.id || c.actions.some((a) => a.ownerId === u.id && !a.completedAt))
      .filter((c) => !query.overdue || isOverdue(c, today))
      .filter((c) => (!query.supplierId || c.supplierId === query.supplierId) && (!query.inspectionId || c.inspectionId === query.inspectionId) && (!query.defectId || c.defectId === query.defectId))
      .filter((c) => (!query.from || c.createdAt.slice(0, 10) >= query.from) && (!query.to || c.createdAt.slice(0, 10) <= query.to))
      .filter((c) => !q || [c.number, c.title, c.problem, db.inspections.find((i) => i.id === c.inspectionId)?.number ?? ''].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => Number(a.status === 'Closed') - Number(b.status === 'Closed') || a.dueDate.localeCompare(b.dueDate) || b.createdAt.localeCompare(a.createdAt));
  };

  const findAction = (c: MockCapa, actionId: Id) => c.actions.find((a) => a.id === actionId) ?? fail(404, 'Not found', 'The action was not found.');

  const applyAction = (c: MockCapa, a: MockCapaAction, input: CapaActionInput, isNew: boolean) => {
    const kind = input.kind ?? (isNew ? 'Corrective' : a.kind);
    if (!CAPA_ACTION_KINDS.includes(kind)) invalid('kind', 'Kind must be Containment, Corrective or Preventive.');
    const description = (input.description ?? '').trim();
    if (!description) invalid('description', 'Description is required.');
    if (description.length > 2000) invalid('description', 'Description can be at most 2000 characters.');
    const ownerId = input.ownerId ?? (isNew ? c.ownerId : a.ownerId);
    if ((isNew || ownerId !== a.ownerId) && !canOwn(db, ownerId, c.siteId)) invalid('ownerId', 'Choose a person who works at the site.');
    const due = input.dueDate ?? (isNew ? c.dueDate : a.dueDate);
    if (isNew || due !== a.dueDate) checkDue('dueDate', due, isNew ? null : a.dueDate);
    Object.assign(a, { kind, description, ownerId, dueDate: due });
  };

  const csvCell = (v: string | number | null | undefined) => {
    const x = String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(x) ? `'${x}` : x;
    return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };

  return {
    getCapas: async (query = {}) => {
      const u = internal();
      const rows = filtered(query, u);
      const page = Math.max(1, query.page ?? 1);
      const size = Math.min(MAX_PAGE_SIZE, Math.max(1, query.pageSize ?? 50));
      const today = todayIso();
      return { items: rows.slice((page - 1) * size, page * size).map((c) => toListItem(db, c, today)), total: rows.length, page, pageSize: size };
    },

    exportCapas: async (query = {}) => {
      const u = internal();
      const today = todayIso();
      const head = ['Number', 'Site', 'Title', 'Status', 'Severity', 'Responsible', 'Due date', 'Overdue', 'Inspection', 'Supplier', 'Escalated to supplier', 'Actions', 'Open actions', 'Root cause', 'Created (UTC)', 'Closed (UTC)'];
      const lines = filtered(query, u).map((c) => {
        const i = toListItem(db, c, today);
        return [i.number, i.siteCode, i.title, i.status, i.severity, i.ownerName, i.dueDate, i.overdue ? 'Yes' : 'No', i.inspectionNumber, i.supplierName, i.supplierEscalated ? 'Yes' : 'No', i.actionsTotal, i.actionsOpen, c.rootCause, c.createdAt.slice(0, 16).replace('T', ' '), c.closedAt?.slice(0, 16).replace('T', ' ')]
          .map(csvCell)
          .join(';');
      });
      const csv = '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
      return { blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName: `capas-${todayIso()}.csv` };
    },

    getCapa: async (id) => {
      const u = internal();
      return toCapaDto(db, find(id, u), u);
    },

    createCapa: async (input) => {
      const u = internal();
      forbid(u.roles.includes('QcManager') || u.roles.includes('Admin'), 'Only QC managers can raise a CAPA.');
      let siteId: Id;
      let inspectionId: Id | null = null;
      let defectId: Id | null = null;
      let supplierId: Id | null = null;
      let severity: Severity = 'Major';
      let defaultTitle: string | null = null;
      let defaultProblem: string | null = null;
      if (input.defectId) {
        const i = db.inspections.find((x) => x.defects.some((d) => d.id === input.defectId));
        const d = i?.defects.find((x) => x.id === input.defectId);
        if (!i || !d || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The defect was not found.');
        // One open CAPA per defect; a closed one does not stop a new CAPA (a recurrence).
        const open = db.capas.find((c) => c.defectId === d.id && c.status !== 'Closed');
        if (open) fail(409, 'Conflict', `This defect already has an open CAPA (${open.number}).`);
        siteId = i.siteId;
        inspectionId = i.id;
        defectId = d.id;
        supplierId = d.supplierId;
        severity = d.severity;
        defaultTitle = d.description.slice(0, 200);
        defaultProblem = `${i.number}: ${[i.orderNo, i.itemNo, i.itemName].filter(Boolean).join(' · ')}. ${d.description} (${d.quantity} pcs, ${d.severity}, ${d.disposition}).`;
      } else if (input.inspectionId) {
        const i = db.inspections.find((x) => x.id === input.inspectionId);
        if (!i || !canSeeSite(u, i.siteId)) return fail(404, 'Not found', 'The inspection was not found.');
        siteId = i.siteId;
        inspectionId = i.id;
        supplierId = i.supplierId;
        defaultProblem = `${i.number}: ${[i.orderNo, i.itemNo, i.itemName].filter(Boolean).join(' · ')}.`;
      } else {
        if (!input.siteId) return invalid('siteId', 'Choose the site.');
        forbid(canSeeSite(u, input.siteId), 'You do not have access to this site.');
        if (!db.sites.some((s) => s.id === input.siteId && s.isActive)) invalid('siteId', 'Choose the site.');
        siteId = input.siteId;
      }
      const title = input.title?.trim() || defaultTitle || '';
      const problem = input.problem?.trim() || defaultProblem || '';
      if (!title) invalid('title', 'Title is required.');
      if (title.length > 200) invalid('title', 'Title can be at most 200 characters.');
      if (!problem) invalid('problem', 'Problem description is required.');
      if (input.severity) {
        if (!SEVERITIES.includes(input.severity)) invalid('severity', 'Severity must be Critical, Major or Minor.');
        severity = input.severity;
      }
      const ownerId = input.ownerId ?? u.id;
      if (!canOwn(db, ownerId, siteId)) invalid('ownerId', 'Choose a responsible person who works at the site.');
      const dueDate = input.dueDate ?? addDays(todayIso(), 30);
      checkDue('dueDate', dueDate, null);
      if (input.supplierId) {
        if (!db.suppliers.some((s) => s.id === input.supplierId)) invalid('supplierId', 'The supplier was not found.');
        supplierId = input.supplierId;
      }
      const year = new Date().getUTCFullYear();
      const prefix = `CAPA-${year}-`;
      const last = Math.max(0, ...db.capas.filter((c) => c.number.startsWith(prefix)).map((c) => Number(c.number.slice(prefix.length))));
      const now = nowIso();
      const c: MockCapa = {
        id: newId(),
        number: `${prefix}${String(last + 1).padStart(5, '0')}`,
        siteId,
        inspectionId,
        defectId,
        supplierId,
        title,
        problem,
        rootCause: null,
        severity,
        ownerId,
        dueDate,
        status: 'Open',
        supplierEscalated: false,
        supplierEscalatedAt: null,
        supplierReference: null,
        verificationNote: null,
        returnComment: null,
        closureComment: null,
        createdAt: now,
        createdById: u.id,
        startedAt: null,
        submittedAt: null,
        closedAt: null,
        closedById: null,
        updatedAt: now,
        version: newId(),
        actions: [],
      };
      db.capas.push(c);
      const inspection = db.inspections.find((i) => i.id === inspectionId);
      ctx.audit('Capa', c.id, 'Created', `CAPA ${c.number} raised${inspection ? ` from ${defectId ? 'a defect on' : 'inspection'} ${inspection.number}` : ''}: ${short(c.title)}. Responsible ${nameOf(ownerId)}, due ${dueDate}.`);
      if (inspection) ctx.audit('Inspection', inspection.id, 'CAPA raised', `CAPA ${c.number} raised: ${short(c.title)}.`);
      notify(db, 'assigned', c, [c.ownerId], u);
      return toCapaDto(db, c, u);
    },

    updateCapa: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      const can = capaPermissions(c, u);
      forbid(can.canEdit, 'This CAPA cannot be changed now.');
      checkVersion(c, input.version);
      const title = (input.title ?? '').trim();
      const problem = (input.problem ?? '').trim();
      if (!title) invalid('title', 'Title is required.');
      if (!problem) invalid('problem', 'Problem description is required.');
      if (input.severity && !SEVERITIES.includes(input.severity)) invalid('severity', 'Severity must be Critical, Major or Minor.');
      const ownerId = input.ownerId ?? c.ownerId;
      const dueDate = input.dueDate ?? c.dueDate;
      if (ownerId !== c.ownerId || dueDate !== c.dueDate) forbid(can.canAssign, 'Only a QC manager of the site can change the responsible person or the due date.');
      if (ownerId !== c.ownerId && !canOwn(db, ownerId, c.siteId)) invalid('ownerId', 'Choose a responsible person who works at the site.');
      checkDue('dueDate', dueDate, c.dueDate);
      if (input.supplierId && input.supplierId !== c.supplierId && !db.suppliers.some((s) => s.id === input.supplierId)) invalid('supplierId', 'The supplier was not found.');
      if (input.supplierEscalated && !input.supplierId) invalid('supplierEscalated', 'Choose the supplier before escalating to them.');
      // Like CapaService: escalating, or escalating to another supplier, counts as a new escalation.
      const escalatedNow = input.supplierEscalated && (!c.supplierEscalated || (input.supplierId ?? null) !== c.supplierId);
      const oldOwner = c.ownerId;
      const rootCause = input.rootCause?.trim() || null;
      const changed = [title !== c.title && 'title', problem !== c.problem && 'problem', rootCause !== c.rootCause && 'root cause', dueDate !== c.dueDate && `due date ${c.dueDate} → ${dueDate}`].filter(Boolean);
      Object.assign(c, {
        title,
        problem,
        rootCause,
        severity: input.severity ?? c.severity,
        ownerId,
        dueDate,
        supplierId: input.supplierId ?? null,
        supplierEscalated: input.supplierEscalated,
        supplierEscalatedAt: input.supplierEscalated ? (escalatedNow ? nowIso() : (c.supplierEscalatedAt ?? nowIso())) : null,
        supplierReference: input.supplierReference?.trim() || null,
      });
      touch(c);
      if (changed.length) ctx.audit('Capa', c.id, 'Changed', `CAPA ${c.number}: ${changed.join(', ')} changed.`);
      if (escalatedNow) {
        ctx.audit('Capa', c.id, 'Escalated to supplier', `CAPA ${c.number} escalated to the supplier ${db.suppliers.find((s) => s.id === c.supplierId)?.name ?? ''}.`);
        notifyCapaEscalated(db, c, u);
      }
      if (ownerId !== oldOwner) {
        ctx.audit('Capa', c.id, 'Assigned', `CAPA ${c.number}: responsible changed from ${nameOf(oldOwner)} to ${nameOf(ownerId)}.`);
        notify(db, 'assigned', c, [ownerId], u);
      }
      return toCapaDto(db, c, u);
    },

    deleteCapa: async (id) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canDelete, 'Only an open CAPA without completed actions can be deleted.');
      db.capas = db.capas.filter((x) => x.id !== id);
      ctx.audit('Capa', id, 'Deleted', `CAPA ${c.number} deleted: ${short(c.title)}.`);
    },

    startCapa: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canStart, 'This CAPA cannot be started now.');
      checkVersion(c, input.version);
      c.status = 'InProgress';
      c.startedAt ??= nowIso();
      touch(c);
      ctx.audit('Capa', c.id, 'Started', `CAPA ${c.number} in progress.`);
      return toCapaDto(db, c, u);
    },

    submitCapa: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canSubmit, 'This CAPA cannot be sent to verification now.');
      checkVersion(c, input.version);
      if (!c.rootCause?.trim()) invalid('rootCause', 'Describe the root cause first.');
      if (!c.actions.some((a) => a.kind !== 'Containment')) invalid('actions', 'Add at least one corrective or preventive action.');
      const open = c.actions.filter((a) => !a.completedAt).length;
      if (open > 0) invalid('actions', open === 1 ? 'One action is not done yet.' : `${open} actions are not done yet.`);
      if (c.eightD) {
        // Release 4 (P07): D1–D7 of the 8D report are done before verification.
        const left = notDone(c, 7);
        if (left.length > 0) invalid('eightD', `Finish the 8D report first: ${stepList(left)} not done.`);
      }
      const now = nowIso();
      c.status = 'Verification';
      c.startedAt ??= now;
      c.submittedAt = now;
      c.verificationNote = input.comment?.trim() || null;
      touch(c);
      ctx.audit('Capa', c.id, 'Sent to verification', `CAPA ${c.number} sent to verification${c.verificationNote ? `: ${c.verificationNote}` : '.'}`);
      notify(db, 'submitted', c, siteManagers(db, c.siteId), u, { note: c.verificationNote });
      return toCapaDto(db, c, u);
    },

    closeCapa: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canVerify, 'Only a QC manager of the site can close this CAPA.');
      checkVersion(c, input.version);
      const comment = input.comment?.trim();
      if (!comment) return invalid('comment', 'Verification of effectiveness is required.');
      if (c.eightD && notDone(c, 8).length > 0) invalid('eightD', `Finish the 8D report first: ${stepList(notDone(c, 8))} not done.`);
      c.status = 'Closed';
      c.closureComment = comment;
      c.closedAt = nowIso();
      c.closedById = u.id;
      touch(c);
      ctx.audit('Capa', c.id, 'Closed', `CAPA ${c.number} verified as effective and closed: ${comment}`);
      notify(db, 'closed', c, [c.ownerId, c.createdById], u, { note: comment });
      return toCapaDto(db, c, u);
    },

    returnCapa: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canVerify, 'Only a QC manager of the site can send this CAPA back.');
      checkVersion(c, input.version);
      const comment = input.comment?.trim();
      if (!comment) return invalid('comment', 'Comment is required.');
      c.status = 'InProgress';
      c.returnComment = comment;
      touch(c);
      ctx.audit('Capa', c.id, 'Returned', `CAPA ${c.number} sent back from verification: ${comment}`);
      notify(db, 'returned', c, [c.ownerId], u, { note: comment });
      return toCapaDto(db, c, u);
    },

    addCapaAction: async (id, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canEditActions, 'The actions of this CAPA cannot be changed now.');
      if (c.actions.length >= 50) invalid('actions', 'A CAPA can have at most 50 actions.');
      const a: MockCapaAction = { id: newId(), kind: 'Corrective', description: '', ownerId: c.ownerId, dueDate: c.dueDate, completedAt: null, completedById: null, completionNote: null, createdAt: nowIso() };
      applyAction(c, a, input, true);
      c.actions.push(a);
      touch(c);
      ctx.audit('Capa', c.id, 'Action added', `CAPA ${c.number}: ${a.kind} action "${short(a.description)}" for ${nameOf(a.ownerId)}, due ${a.dueDate}.`);
      notify(db, 'action', c, [a.ownerId], u, { dedup: `capa-action-assigned:${a.id}:${a.ownerId}` });
      return toCapaDto(db, c, u);
    },

    updateCapaAction: async (id, actionId, input) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canEditActions, 'The actions of this CAPA cannot be changed now.');
      const a = findAction(c, actionId);
      const oldOwner = a.ownerId;
      applyAction(c, a, input, false);
      touch(c);
      ctx.audit('Capa', c.id, 'Action changed', `CAPA ${c.number}: action "${short(a.description)}" changed.`);
      if (a.ownerId !== oldOwner) notify(db, 'action', c, [a.ownerId], u, { dedup: `capa-action-assigned:${a.id}:${a.ownerId}` });
      return toCapaDto(db, c, u);
    },

    completeCapaAction: async (id, actionId, input) => {
      const u = internal();
      const c = find(id, u);
      const a = findAction(c, actionId);
      forbid(working(c) && (isManager(c, u) || isOwner(c, u) || a.ownerId === u.id), 'This action cannot be changed now.');
      if (input.done) {
        a.completedAt = nowIso();
        a.completedById = u.id;
        a.completionNote = input.note?.trim() || null;
        ctx.audit('Capa', c.id, 'Action done', `CAPA ${c.number}: action "${short(a.description)}" done${a.completionNote ? `: ${a.completionNote}` : '.'}`);
      } else {
        a.completedAt = null;
        a.completedById = null;
        a.completionNote = null;
        ctx.audit('Capa', c.id, 'Action reopened', `CAPA ${c.number}: action "${short(a.description)}" is open again.`);
      }
      touch(c);
      return toCapaDto(db, c, u);
    },

    deleteCapaAction: async (id, actionId) => {
      const u = internal();
      const c = find(id, u);
      forbid(capaPermissions(c, u).canEditActions, 'The actions of this CAPA cannot be changed now.');
      const a = findAction(c, actionId);
      c.actions = c.actions.filter((x) => x.id !== a.id);
      touch(c);
      ctx.audit('Capa', c.id, 'Action removed', `CAPA ${c.number}: action "${short(a.description)}" removed.`);
      return toCapaDto(db, c, u);
    },

    getSupplierEscalationText: async () => {
      internal();
      return { text: db.capaEscalationText ?? DEFAULT_ESCALATION_TEXT };
    },

    saveSupplierEscalationText: async (text) => {
      ctx.requireRole('Admin');
      if (!text.en?.trim()) invalid('en', 'The English text is required.');
      const clean: Text = { en: text.en.trim(), da: text.da?.trim() || null, pl: text.pl?.trim() || null, it: text.it?.trim() || null };
      db.capaEscalationText = clean;
      ctx.audit('Settings', null, 'Supplier escalation text changed', 'The supplier escalation process text for CAPAs was changed.');
      return { text: clean };
    },
  };
}

/** Demo CAPAs in every status (same stories as the server's CapaSeed.cs, standalone). */
export function seedCapas(db: MockDb): MockCapa[] {
  const today = todayIso();
  const user = (name: string) => db.users.find((u) => u.name === name)!.id;
  const site = (code: string) => db.sites.find((s) => s.code === code)!.id;
  const supplier = (num: string) => db.suppliers.find((s) => s.number === num)?.id ?? null;
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const year = new Date().getUTCFullYear();
  let seq = 0;
  const capa = (siteId: Id, title: string, problem: string, severity: Severity, owner: string, creator: string, dueInDays: number, status: CapaStatus, createdDaysAgo: number, extra: Partial<MockCapa> = {}): MockCapa => {
    seq += 1;
    const created = daysAgo(createdDaysAgo);
    return {
      id: newId(),
      number: `CAPA-${year}-${String(seq).padStart(5, '0')}`,
      siteId,
      inspectionId: null,
      defectId: null,
      supplierId: null,
      title,
      problem,
      rootCause: null,
      severity,
      ownerId: user(owner),
      dueDate: addDays(today, dueInDays),
      status,
      supplierEscalated: false,
      supplierEscalatedAt: null,
      supplierReference: null,
      verificationNote: null,
      returnComment: null,
      closureComment: null,
      createdAt: created,
      createdById: user(creator),
      startedAt: status === 'Open' ? null : daysAgo(createdDaysAgo - 1),
      submittedAt: null,
      closedAt: null,
      closedById: null,
      updatedAt: created,
      version: newId(),
      actions: [],
      ...extra,
    };
  };
  const action = (kind: CapaActionKind, description: string, owner: string, dueInDays: number, doneDaysAgo?: number, note?: string): MockCapaAction => ({
    id: newId(),
    kind,
    description,
    ownerId: user(owner),
    dueDate: addDays(today, dueInDays),
    completedAt: doneDaysAgo === undefined ? null : daysAgo(doneDaysAgo),
    completedById: doneDaysAgo === undefined ? null : user(owner),
    completionNote: note ?? null,
    createdAt: daysAgo(30),
  });
  return [
    capa(site('DK'), 'Damaged sealing lip on rotary seals', 'Final inspection found nicks on the sealing lip of 40 mm rotary seals (12 of 200 sampled). Parts were put on hold.', 'Major', 'Mette Holm', 'Mette Holm', 10, 'InProgress', 6, {
      rootCause: 'Worn trimming knife on the deflashing station; the knife change interval was not followed on the night shift.',
      actions: [
        action('Containment', 'Sort the parts on hold and the finished-goods stock of the same week.', 'Jonas Berg', -3, 4, '1,800 pcs sorted, 37 rejected.'),
        action('Corrective', 'Replace the trimming knife and check the first 50 parts.', 'Freja Lund', 2),
        action('Preventive', 'Add the knife change to the shift checklist with a counter on the station.', 'Mette Holm', 9),
      ],
    }),
    capa(site('DK'), 'Wrong labels on outgoing pallets', 'Two pallets for the same customer were shipped with the label of another item number. Found by the customer at goods receipt.', 'Major', 'Jonas Berg', 'Mette Holm', 2, 'Open', 1),
    capa(site('PL'), 'Foam hardness below specification from supplier', 'Incoming inspection measured 38–41 Shore 00 against 45 ± 5 on three deliveries of polyurethane foam.', 'Major', 'Anna Kowalska', 'Anna Kowalska', 5, 'Verification', 20, {
      supplierId: supplier('S-1004'),
      supplierEscalated: true,
      supplierEscalatedAt: daysAgo(18),
      supplierReference: '8D-2025-117',
      rootCause: 'The supplier changed the catalyst batch without notice; curing time was too short for the new batch.',
      submittedAt: daysAgo(1),
      verificationNote: 'Last four deliveries measured 44–47 Shore 00.',
      actions: [
        action('Containment', 'Block the remaining stock of the three deliveries and use the safety stock.', 'Piotr Nowak', -15, 18),
        action('Corrective', 'Supplier to adjust curing time and send a test report with each delivery.', 'Anna Kowalska', -5, 6, 'Test reports received with the last four deliveries.'),
        action('Preventive', 'Add Shore hardness to the incoming checklist for this supplier for six months.', 'Anna Kowalska', -2, 3),
      ],
    }),
    capa(site('IT'), 'Adhesive residue on release liner', 'Customer complaint: adhesive transfers to the release liner on die-cut gaskets after storage.', 'Minor', 'Giulia Rossi', 'Giulia Rossi', -20, 'Closed', 45, {
      rootCause: 'Storage temperature above 30 °C in the summer months in the dispatch area.',
      submittedAt: daysAgo(22),
      closedAt: daysAgo(20),
      closedById: user('Giulia Rossi'),
      closureComment: 'No residue found on the last six weeks of production; dispatch area now air-conditioned.',
      actions: [
        action('Corrective', 'Move finished gaskets to the air-conditioned store.', 'Giulia Rossi', -30, 32),
        action('Preventive', 'Add a temperature logger to the dispatch area with an alarm at 28 °C.', 'Giulia Rossi', -25, 26),
      ],
    }),
    capa(site('CN'), 'Dimensional deviation on die-cut foam parts', 'In-line check found outer diameter 0.4 mm above tolerance on two production orders.', 'Major', 'Li Wei', 'Li Wei', -4, 'InProgress', 25, {
      actions: [action('Containment', '100 % check of the two orders before shipment.', 'Li Wei', -20, 22), action('Corrective', 'Re-make the cutting die with compensation for material shrinkage.', 'Li Wei', -6)],
    }),
  ];
}

/**
 * Demo build: links the Danish in-progress CAPA to the most severe, latest defect of the demo
 * history at DK, like CapaSeed.cs, so the CAPA screens show a source inspection and defect.
 */
export function linkDemoCapa(db: MockDb): void {
  const dk = db.sites.find((s) => s.code === 'DK')?.id;
  const capa = db.capas.find((c) => c.siteId === dk && c.status === 'InProgress' && !c.defectId);
  const rank: Record<Severity, number> = { Critical: 3, Major: 2, Minor: 1 };
  const found = db.inspections
    .filter((i) => i.siteId === dk)
    .flatMap((i) => i.defects.map((d) => ({ i, d })))
    .sort((a, b) => rank[b.d.severity] - rank[a.d.severity] || b.d.createdAt.localeCompare(a.d.createdAt))[0];
  if (!capa || !found) return;
  capa.defectId = found.d.id;
  capa.inspectionId = found.i.id;
  capa.supplierId = found.d.supplierId ?? found.i.supplierId;
  capa.severity = found.d.severity;
  capa.title = found.d.description.slice(0, 200);
  capa.problem = `Defect from the final inspection: ${found.d.description} (${found.d.quantity} pcs).`;
}
