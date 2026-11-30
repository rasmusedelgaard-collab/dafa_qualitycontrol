// Release 4 (P07): the 8D report on a CAPA in the mock, with the same rules as EightDService.
import type { Api } from '../api';
import type { CapaDiscipline, DisciplineStatus, Id, LanguageCode } from '../types';
import { DISCIPLINE_STATUSES } from '../types';
import { canSeeSite, newId, nowIso, type MockDb, type MockUser } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { addDays, capaPermissions, todayIso, toCapaDto, type MockCapa } from './capas';
import { notifyFlow } from './flow';
import { placeholderPdf } from './reportPdf';

export interface MockDiscipline {
  id: Id;
  step: number;
  ownerId: Id | null;
  dueDate: string | null;
  status: DisciplineStatus;
  text: string | null;
  teamUserIds: Id[];
  completedAt: string | null;
  completedById: Id | null;
  updatedAt: string;
}

export const EIGHT_D_STEPS = 8;

/** English names (audit texts and the PDF of the demo). */
export const DISCIPLINE_NAMES = ['D1 Team', 'D2 Problem description', 'D3 Containment', 'D4 Root cause', 'D5 Corrective actions', 'D6 Implementation and verification', 'D7 Prevent recurrence', 'D8 Recognise the team'];

const isManager = (c: MockCapa, u: MockUser) => canSeeSite(u, c.siteId) && (u.roles.includes('QcManager') || u.roles.includes('Admin'));
const working = (c: MockCapa) => c.status === 'Open' || c.status === 'InProgress';

export const canStartEightD = (c: MockCapa, u: MockUser) => !c.eightD && working(c) && capaPermissions(c, u).canEdit;
export const canStopEightD = (c: MockCapa, u: MockUser) => !!c.eightD && working(c) && isManager(c, u) && (c.disciplines ?? []).every((d) => d.status !== 'Done');
/** Text and status: CAPA owner, QC manager or the discipline's owner; D8 also during verification. */
export const canEditDiscipline = (c: MockCapa, d: MockDiscipline, u: MockUser) =>
  !!c.eightD && (working(c) || (c.status === 'Verification' && d.step === EIGHT_D_STEPS)) && canSeeSite(u, c.siteId) && (isManager(c, u) || c.ownerId === u.id || d.ownerId === u.id);
/** Owner, due date and team: the CAPA's owner or a QC manager. */
export const canAssignDiscipline = (c: MockCapa, u: MockUser) => !!c.eightD && working(c) && capaPermissions(c, u).canEdit;

/** Steps 1 … upTo not done yet. */
export const notDone = (c: MockCapa, upTo: number): number[] =>
  Array.from({ length: upTo }, (_, n) => n + 1).filter((step) => !(c.disciplines ?? []).some((d) => d.step === step && d.status === 'Done'));
export const stepList = (steps: number[]) => steps.map((s) => `D${s}`).join(', ');

export function disciplinesOf(db: MockDb, c: MockCapa, u: MockUser, today: string = todayIso()): CapaDiscipline[] {
  const name = (id: Id | null) => (id ? (db.users.find((x) => x.id === id)?.name ?? null) : null);
  return [...(c.disciplines ?? [])]
    .sort((a, b) => a.step - b.step)
    .map((d) => ({
      id: d.id,
      step: d.step,
      ownerId: d.ownerId,
      ownerName: name(d.ownerId),
      dueDate: d.dueDate,
      status: d.status,
      text: d.text,
      teamUserIds: [...d.teamUserIds],
      teamNames: d.teamUserIds.map((id) => name(id)).filter((n): n is string => !!n),
      overdue: d.status !== 'Done' && c.status !== 'Closed' && !!d.dueDate && d.dueDate < today,
      completedAt: d.completedAt,
      completedByName: name(d.completedById),
      canEdit: canEditDiscipline(c, d, u),
      canAssign: canAssignDiscipline(c, u),
    }));
}

/** The 8D disciplines with the defaults of EightDService.StartAsync. */
export function newDisciplines(c: MockCapa, today: string = todayIso()): MockDiscipline[] {
  const due = (days: number) => {
    const d = addDays(today, days);
    return c.dueDate >= today && d > c.dueDate ? c.dueDate : d;
  };
  return Array.from({ length: EIGHT_D_STEPS }, (_, n) => {
    const step = n + 1;
    return {
      id: newId(),
      step,
      ownerId: c.ownerId,
      dueDate: step <= 2 ? due(2) : step === 3 ? due(3) : step === 4 ? due(14) : c.dueDate >= today ? c.dueDate : today,
      status: 'NotStarted' as DisciplineStatus,
      text: step === 2 ? c.problem : step === 4 ? c.rootCause : null,
      teamUserIds: step === 1 ? [c.ownerId] : [],
      completedAt: null,
      completedById: null,
      updatedAt: nowIso(),
    };
  });
}

const TITLE: Record<LanguageCode, string> = {
  en: '{0}: you own {1} of the 8D report',
  da: '{0}: du er ansvarlig for {1} i 8D-rapporten',
  pl: '{0}: odpowiadasz za {1} raportu 8D',
  it: '{0}: sei responsabile di {1} del rapporto 8D',
};
const BODY: Record<LanguageCode, string> = {
  en: '{0} made you responsible for {1} of the 8D report.',
  da: '{0} har gjort dig ansvarlig for {1} i 8D-rapporten.',
  pl: '{0} wyznaczył(a) Cię jako odpowiedzialną osobę za {1} raportu 8D.',
  it: '{0} ti ha reso responsabile di {1} del rapporto 8D.',
};
const fill = (s: string, ...args: string[]) => s.replace(/\{(\d)\}/g, (m, n: string) => args[Number(n)] ?? m);

type EightDApi = Pick<Api, 'startEightD' | 'stopEightD' | 'updateDiscipline' | 'downloadCapaReport'>;

export function eightDApi(ctx: MockContext): EightDApi {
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
  const canOwn = (userId: Id, siteId: Id) => {
    const x = db.users.find((y) => y.id === userId && y.active && !y.isExternal);
    return !!x && (x.roles.includes('Admin') || x.roles.includes('Management') || x.siteIds.includes(siteId));
  };

  return {
    startEightD: async (id, version) => {
      const u = internal();
      const c = find(id, u);
      forbid(canStartEightD(c, u), "Only the CAPA's owner or a QC manager of the site can start an 8D report while the CAPA is open or in progress.");
      checkVersion(c, version);
      c.eightD = true;
      c.disciplines = newDisciplines(c);
      touch(c);
      ctx.audit('Capa', c.id, '8D started', `CAPA ${c.number} is worked as an 8D report.`);
      return toCapaDto(db, c, u);
    },

    stopEightD: async (id, version) => {
      const u = internal();
      const c = find(id, u);
      forbid(canStopEightD(c, u), 'Only a QC manager of the site can switch the 8D report off, and only while no discipline is done.');
      checkVersion(c, version);
      c.eightD = false;
      c.disciplines = [];
      touch(c);
      ctx.audit('Capa', c.id, '8D removed', `The 8D report of CAPA ${c.number} was switched off.`);
      return toCapaDto(db, c, u);
    },

    updateDiscipline: async (id, step, input) => {
      const u = internal();
      const c = find(id, u);
      const d = (c.disciplines ?? []).find((x) => x.step === step) ?? fail(404, 'Not found', 'The 8D discipline was not found.');
      forbid(canEditDiscipline(c, d, u), 'You cannot change this discipline now.');
      const text = input.text === undefined || input.text === null ? d.text : input.text.trim() || null;
      if ((text ?? '').length > 4000) invalid('text', 'The text can be at most 4000 characters.');
      const status = input.status ?? d.status;
      if (!DISCIPLINE_STATUSES.includes(status)) invalid('status', 'Choose not started, in progress or done.');
      const ownerChanged = !!input.ownerId && input.ownerId !== d.ownerId;
      const dueChanged = !!input.dueDate && input.dueDate !== d.dueDate;
      const team = input.teamUserIds ? [...new Set(input.teamUserIds)] : null;
      const teamChanged = step === 1 && !!team && team.join('|') !== d.teamUserIds.join('|');
      if (ownerChanged || dueChanged || teamChanged) forbid(canAssignDiscipline(c, u), "Only the CAPA's owner or a QC manager of the site can change the owner, due date or team.");
      if (ownerChanged && !canOwn(input.ownerId!, c.siteId)) invalid('ownerId', 'The owner must be an active DAFA user of the site.');
      if (dueChanged) {
        if (input.dueDate! < todayIso()) invalid('dueDate', 'The due date cannot be in the past.');
        if (input.dueDate! > addDays(todayIso(), 731)) invalid('dueDate', 'The due date can be at most two years ahead.');
      }
      if (teamChanged) {
        if (team!.length > 30) invalid('teamUserIds', 'A team can have at most 30 members.');
        if (team!.some((m) => !canOwn(m, c.siteId))) invalid('teamUserIds', 'Every team member must be an active DAFA user of the site.');
      }
      if (status === 'Done') {
        if (!text) invalid('text', 'Write what was done before marking the discipline done.');
        const members = step === 1 ? (teamChanged ? team! : d.teamUserIds) : [];
        if (step === 1 && members.length === 0) invalid('teamUserIds', 'Name the team before marking D1 done.');
        if (step === EIGHT_D_STEPS) {
          const open = notDone(c, 7);
          if (open.length > 0) invalid('status', `D8 is done when D1–D7 are done (${stepList(open)} not yet).`);
        }
      }
      const changes: string[] = [];
      if (text !== d.text) {
        d.text = text;
        changes.push('text');
        if (step === 4 && text) c.rootCause = text;
      }
      if (status !== d.status) {
        changes.push(`status ${d.status} → ${status}`);
        d.status = status;
        d.completedAt = status === 'Done' ? nowIso() : null;
        d.completedById = status === 'Done' ? u.id : null;
      }
      if (ownerChanged) {
        d.ownerId = input.ownerId!;
        changes.push('owner');
      }
      if (dueChanged) {
        d.dueDate = input.dueDate!;
        changes.push(`due ${input.dueDate}`);
      }
      if (teamChanged) {
        d.teamUserIds = team!;
        changes.push(`team (${team!.length})`);
      }
      if (changes.length === 0) return toCapaDto(db, c, u);
      d.updatedAt = nowIso();
      touch(c);
      const name = DISCIPLINE_NAMES[step - 1] ?? `D${step}`;
      ctx.audit('Capa', c.id, status === 'Done' && changes.some((x) => x.startsWith('status')) ? '8D discipline done' : '8D changed', `CAPA ${c.number}, ${name}: ${changes.join(', ')}.`);
      if (ownerChanged) {
        notifyFlow(db, 'CapaDisciplineAssigned', [input.ownerId!], u, `/capa/${c.id}`, (lang) => fill(TITLE[lang], c.number, `D${step}`), (lang) => `${fill(BODY[lang], u.name, `D${step}`)} ${c.title}`);
      }
      return toCapaDto(db, c, u);
    },

    downloadCapaReport: async (id, language) => {
      const u = internal();
      const c = find(id, u);
      const lines = [
        `${c.title}`,
        `Status: ${c.status} · Severity: ${c.severity} · Due: ${c.dueDate}`,
        `Problem: ${c.problem.slice(0, 90)}`,
        `Root cause: ${(c.rootCause ?? '-').slice(0, 90)}`,
        ...(c.eightD ? (c.disciplines ?? []).sort((a, b) => a.step - b.step).map((d) => `${DISCIPLINE_NAMES[d.step - 1]}: ${d.status} ${d.text ? `- ${d.text.slice(0, 60)}` : ''}`) : []),
        `Actions: ${c.actions.length} (${c.actions.filter((a) => !a.completedAt).length} open)`,
        'Demo mode: the full report is made by the server.',
      ];
      return { blob: placeholderPdf(`${c.number} (${language})`, lines), fileName: `${c.number}-${language}.pdf` };
    },
  };
}
