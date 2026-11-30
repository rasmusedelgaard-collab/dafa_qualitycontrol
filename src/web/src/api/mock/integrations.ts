// Release 4, batch I in the demo: Settings › E-mail (P03), the reporting API keys (P11) and AI
// assistance (P24). Mirrors Core/Integration/*.cs. The demo never sends anything anywhere: e-mail is
// in test mode (outbox only) and the AI provider is the canned demo provider, marked as such.
import type { Api } from '../api';
import type { CapaActionKind, DefectTypeSuggestion, Id, LanguageCode, OutboxMessage, ReportingKey, RootCauseSuggestion } from '../types';
import { fail, invalid, type MockContext } from './mockApi';
import { canSeeSite, newId, nowIso, type MockDb, type MockOutboxMessage, type MockReportingKey } from './db';
import { capaPermissions } from './capas';
import { REPORTING_BASE_PATH, REPORTING_DATASETS, REPORTING_DEFAULT_PAGE_SIZE, REPORTING_MAX_PAGE_SIZE } from './reportingDatasets';

// ----- E-mail -----

export const MAX_ATTEMPTS = 5;
export const RETRY_MINUTES = [5, 15, 60, 240];

export function outboxDto(m: MockOutboxMessage): OutboxMessage {
  const attempts = m.attempts ?? 0;
  return {
    ...m,
    attempts,
    nextAttemptAt: m.nextAttemptAt ?? null,
    status: m.sentAt ? 'Sent' : attempts >= MAX_ATTEMPTS ? 'Failed' : attempts > 0 ? 'Retrying' : 'Waiting',
  };
}

/** One address, as the server's EmailAdminService.IsAddress. */
export function isAddress(value: string): boolean {
  return value.length > 0 && value.length <= 320 && !/[,; ]/.test(value) && /^[^@]+@[^@]+\.[^@]+$/.test(value);
}

type EmailApi = Pick<Api, 'getEmailStatus' | 'sendTestEmail' | 'retryEmail' | 'retryFailedEmails'>;

export function emailApi(ctx: MockContext): EmailApi {
  const { db } = ctx;
  const testMode = () => fail(409, 'Conflict', 'Test mode: e-mails stay in the outbox and are never sent, so there is nothing to send again.');
  return {
    getEmailStatus: async () => {
      ctx.requireRole('Admin');
      const rows = db.outbox.map(outboxDto);
      const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
      const lastFailed = rows.filter((m) => !m.sentAt && m.lastError).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      const sent = rows.filter((m) => m.sentAt).map((m) => m.sentAt as string);
      return {
        provider: 'Outbox',
        sender: null,
        authentication: null,
        tenantId: null,
        clientId: null,
        secretConfigured: false,
        saveToSentItems: false,
        problems: [],
        waiting: rows.filter((m) => m.status === 'Waiting').length,
        retrying: rows.filter((m) => m.status === 'Retrying').length,
        failed: rows.filter((m) => m.status === 'Failed').length,
        sentLast7Days: sent.filter((s) => s >= weekAgo).length,
        lastSentAt: sent.sort().at(-1) ?? null,
        lastError: lastFailed?.lastError ?? null,
        lastErrorAt: lastFailed?.createdAt ?? null,
        maxAttempts: MAX_ATTEMPTS,
        retryMinutes: [...RETRY_MINUTES],
        jobLastRunAt: null,
        jobLastResult: null,
      };
    },
    sendTestEmail: async (to) => {
      const u = ctx.requireRole('Admin');
      const address = (to ?? '').trim() || u.email;
      if (!isAddress(address)) invalid('to', (to ?? '').trim() ? 'Type one valid e-mail address.' : 'Your user has no e-mail address; type one.');
      const at = nowIso();
      const id = newId();
      db.outbox.unshift({
        id,
        createdAt: at,
        to: address,
        subject: 'DAFA Quality: test e-mail',
        body: `This is a test e-mail from DAFA Quality, sent by ${u.name} on ${at.slice(0, 16).replace('T', ' ')} UTC through test mode (outbox only).\n\nIf you can read this, e-mail notifications reach this address. Nothing else needs to be done.`,
        htmlBody: null,
        sentAt: null,
        lastError: null,
      });
      ctx.audit('System', null, 'Test e-mail', `Test e-mail to ${address} kept in the outbox (test mode).`);
      return { sent: false, queued: true, outboxId: id, message: 'Test mode: the e-mail is in the outbox and is not sent. Set up Microsoft Graph on the server to send e-mails (see the runbook).' };
    },
    retryEmail: async (id) => {
      ctx.requireRole('Admin');
      if (!db.outbox.some((m) => m.id === id)) fail(404, 'Not found', 'The e-mail was not found.');
      return testMode();
    },
    retryFailedEmails: async () => {
      ctx.requireRole('Admin');
      return testMode();
    },
  };
}

// ----- Reporting API keys -----

export const MAX_KEY_DAYS = 730;
export const MAX_ACTIVE_KEYS = 50;

/** FNV-1a: the demo only needs to show that the secret itself is not kept (the server stores SHA-256). */
function demoHash(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

function randomPart(length: number, alphabet: string): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function newReportingKey(): { prefix: string; secret: string } {
  const prefix = `dqr_${randomPart(8, 'abcdefghijkmnopqrstuvwxyz23456789')}`;
  return { prefix, secret: `${prefix}_${randomPart(43, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_')}` };
}

export function keyStatus(k: MockReportingKey, now = nowIso()): ReportingKey['status'] {
  return k.revokedAt ? 'Revoked' : k.expiresAt && k.expiresAt <= now ? 'Expired' : 'Active';
}

function keyDto(db: MockDb, k: MockReportingKey): ReportingKey {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    siteIds: [...k.siteIds],
    siteCodes: k.siteIds.map((id) => db.sites.find((s) => s.id === id)?.code ?? '?').sort(),
    createdAt: k.createdAt,
    createdByName: db.users.find((u) => u.id === k.createdById)?.name ?? '',
    expiresAt: k.expiresAt,
    revokedAt: k.revokedAt,
    lastUsedAt: k.lastUsedAt,
    status: keyStatus(k),
  };
}

type ReportingApi = Pick<Api, 'getReporting' | 'createReportingKey' | 'revokeReportingKey' | 'deleteReportingKey'>;

export function reportingApi(ctx: MockContext): ReportingApi {
  const { db } = ctx;
  const admin = () => {
    const u = ctx.user();
    if (!u.roles.includes('Admin')) fail(403, 'Forbidden', 'Only administrators manage reporting API keys.');
    return u;
  };
  const find = (id: Id) => db.integration.reportingKeys.find((k) => k.id === id) ?? fail(404, 'Not found', 'The key was not found.');
  return {
    getReporting: async () => {
      admin();
      return {
        basePath: REPORTING_BASE_PATH,
        defaultPageSize: REPORTING_DEFAULT_PAGE_SIZE,
        maxPageSize: REPORTING_MAX_PAGE_SIZE,
        datasets: REPORTING_DATASETS,
        keys: [...db.integration.reportingKeys].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((k) => keyDto(db, k)),
      };
    },
    createReportingKey: async (input) => {
      const u = admin();
      const name = (input.name ?? '').trim();
      const errors: Record<string, string[]> = {};
      const add = (field: string, message: string) => (errors[field] ??= []).push(message);
      if (!name) add('name', 'Name is required.');
      else if (name.length > 100) add('name', 'Name can be at most 100 characters.');
      if (input.expiresInDays !== null && (!Number.isInteger(input.expiresInDays) || input.expiresInDays < 1 || input.expiresInDays > MAX_KEY_DAYS)) add('expiresInDays', `A key is valid for 1 to ${MAX_KEY_DAYS} days.`);
      const siteIds = [...new Set(input.siteIds ?? [])];
      if (siteIds.some((id) => !db.sites.some((s) => s.id === id))) add('siteIds', 'Choose sites from the list.');
      if (name && db.integration.reportingKeys.some((k) => k.name === name && !k.revokedAt)) add('name', 'Another active key has this name.');
      if (db.integration.reportingKeys.filter((k) => !k.revokedAt).length >= MAX_ACTIVE_KEYS) add('name', `At most ${MAX_ACTIVE_KEYS} active keys; revoke one first.`);
      if (Object.keys(errors).length > 0) fail(400, 'Validation failed', 'Some fields are missing or invalid.', errors);
      const now = nowIso();
      const { prefix, secret } = newReportingKey();
      const key: MockReportingKey = {
        id: newId(),
        name,
        prefix,
        keyHash: demoHash(secret),
        siteIds,
        createdAt: now,
        createdById: u.id,
        expiresAt: input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * 86400000).toISOString(),
        revokedAt: null,
        lastUsedAt: null,
      };
      db.integration.reportingKeys.push(key);
      const scope = siteIds.length === 0 ? 'every site' : siteIds.map((id) => db.sites.find((s) => s.id === id)?.code ?? '?').join(', ');
      ctx.audit('ReportingApiKey', key.id, 'Key created', `Reporting API key "${name}" (${prefix}) made for ${scope}, ${key.expiresAt ? `valid until ${key.expiresAt.slice(0, 10)}` : 'without expiry'}.`);
      return { key: keyDto(db, key), secret };
    },
    revokeReportingKey: async (id) => {
      admin();
      const key = find(id);
      if (!key.revokedAt) {
        key.revokedAt = nowIso();
        ctx.audit('ReportingApiKey', key.id, 'Key revoked', `Reporting API key "${key.name}" (${key.prefix}) revoked; it no longer reads anything.`);
      }
      return keyDto(db, key);
    },
    deleteReportingKey: async (id) => {
      admin();
      const key = find(id);
      if (keyStatus(key) === 'Active') fail(409, 'Conflict', 'Revoke the key before you delete it.');
      db.integration.reportingKeys = db.integration.reportingKeys.filter((k) => k.id !== id);
      ctx.audit('ReportingApiKey', key.id, 'Key deleted', `Reporting API key "${key.name}" (${key.prefix}) removed from the list.`);
    },
  };
}

// ----- AI assistance (demo provider) -----

export const AI_ACCEPTED_ACTION = 'AI suggestion accepted';

const words = (name: string | null | undefined) =>
  (name ?? '')
    .toLowerCase()
    .split(/[ \-/,().]+/)
    .filter((w) => w.length >= 4);

const DEMO_REASON: Record<LanguageCode, (word: string) => string> = {
  en: (w) => `Demo suggestion: the description mentions "${w}".`,
  da: (w) => `Demo-forslag: beskrivelsen nævner "${w}".`,
  pl: (w) => `Propozycja demo: opis wspomina "${w}".`,
  it: (w) => `Suggerimento demo: la descrizione cita "${w}".`,
};

/** The canned demo match (AiAssistService.DemoDefects): defect types whose name words appear in the text. */
export function demoDefects(db: MockDb, text: string, lang: LanguageCode): DefectTypeSuggestion[] {
  const lower = text.toLowerCase();
  const categories = db.defectCategories.filter((c) => c.isActive);
  return categories
    .flatMap((c) => c.types.filter((t) => t.isActive).map((t) => ({ t, c })))
    .map(({ t, c }) => {
      const all = [...new Set([...words(t.name.en), ...words(t.name.da), ...words(t.name.pl), ...words(t.name.it), ...words(c.name.en)])];
      return { t, c, hits: all.filter((w) => lower.includes(w)) };
    })
    .filter((x) => x.hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length || a.t.sortOrder - b.t.sortOrder)
    .slice(0, 3)
    .map(({ t, c, hits }) => ({
      defectTypeId: t.id,
      code: t.code,
      name: t.name[lang] || t.name.en,
      categoryName: c.name[lang] || c.name.en,
      severity: t.defaultSeverity,
      reason: DEMO_REASON[lang](hits[0] ?? ''),
    }));
}

type DemoRoot = { whys: string[]; rootCause: string; actions: [string, string, string] };

const DEMO_ROOT: Record<LanguageCode, (title: string, what: string) => DemoRoot> = {
  en: (title, what) => ({
    whys: [
      `Why did "${title}" happen? Because the parts did not meet the specification at inspection.`,
      "Why? Because the supplier's process let the critical characteristic vary.",
      'Why? Because the characteristic is not measured during production at the supplier.',
      'Why? Because the control plan does not list the characteristic.',
      'Why? Because the control plan was not updated when the drawing changed.',
    ],
    rootCause: 'Demo example: the control plan was not updated after the drawing change, so the characteristic is not checked before shipment.',
    actions: [`Sort the stock and goods in transit of ${what}.`, 'Ask the supplier to update the control plan and measure the characteristic in the process.', 'Add the characteristic to the incoming inspection checklist whenever a drawing changes.'],
  }),
  da: (title, what) => ({
    whys: [
      `Hvorfor opstod "${title}"? Fordi delene ikke overholdt specifikationen ved kontrollen.`,
      'Hvorfor? Fordi leverandørens proces gav variation i den kritiske egenskab.',
      'Hvorfor? Fordi egenskaben ikke måles under produktionen hos leverandøren.',
      'Hvorfor? Fordi kontrolplanen ikke nævner egenskaben.',
      'Hvorfor? Fordi kontrolplanen ikke blev opdateret, da tegningen blev ændret.',
    ],
    rootCause: 'Demo-eksempel: kontrolplanen blev ikke opdateret efter tegningsændringen, så egenskaben kontrolleres ikke før afsendelse.',
    actions: [`Sortér lager og varer undervejs af ${what}.`, 'Bed leverandøren opdatere kontrolplanen og måle egenskaben i processen.', 'Tilføj egenskaben til modtagekontrollens tjekliste ved tegningsændringer.'],
  }),
  pl: (title, what) => ({
    whys: [
      `Dlaczego wystąpiło "${title}"? Ponieważ części nie spełniały specyfikacji podczas kontroli.`,
      'Dlaczego? Ponieważ proces dostawcy powodował zmienność krytycznej cechy.',
      'Dlaczego? Ponieważ cecha nie jest mierzona w trakcie produkcji u dostawcy.',
      'Dlaczego? Ponieważ plan kontroli nie obejmuje tej cechy.',
      'Dlaczego? Ponieważ planu kontroli nie zaktualizowano po zmianie rysunku.',
    ],
    rootCause: 'Przykład demo: plan kontroli nie został zaktualizowany po zmianie rysunku, więc cecha nie jest sprawdzana przed wysyłką.',
    actions: [`Posortuj zapasy i towar w drodze: ${what}.`, 'Poproś dostawcę o aktualizację planu kontroli i pomiar cechy w procesie.', 'Dodaj cechę do listy kontroli przyjęć przy zmianach rysunku.'],
  }),
  it: (title, what) => ({
    whys: [
      `Perché si è verificato "${title}"? Perché i pezzi non rispettavano la specifica all'ispezione.`,
      'Perché? Perché il processo del fornitore dava variazione sulla caratteristica critica.',
      'Perché? Perché la caratteristica non viene misurata durante la produzione del fornitore.',
      'Perché? Perché il piano di controllo non comprende la caratteristica.',
      'Perché? Perché il piano di controllo non è stato aggiornato dopo la modifica del disegno.',
    ],
    rootCause: "Esempio demo: il piano di controllo non è stato aggiornato dopo la modifica del disegno, quindi la caratteristica non viene verificata prima della spedizione.",
    actions: [`Selezionare le scorte e la merce in viaggio: ${what}.`, 'Chiedere al fornitore di aggiornare il piano di controllo e misurare la caratteristica in processo.', "Aggiungere la caratteristica alla checklist di accettazione alle modifiche del disegno."],
  }),
};

export function demoRootCause(title: string, item: string | null, lang: LanguageCode): RootCauseSuggestion {
  const d = DEMO_ROOT[lang](title, item?.trim() || title);
  const kinds: [CapaActionKind, CapaActionKind, CapaActionKind] = ['Containment', 'Corrective', 'Preventive'];
  return { whys: d.whys, rootCause: d.rootCause, actions: d.actions.map((description, i) => ({ kind: kinds[i as 0 | 1 | 2], description })), demo: true };
}

type AiApi = Pick<Api, 'getAiStatus' | 'suggestDefectTypes' | 'suggestRootCause' | 'recordAiAccepted' | 'getAiAdmin' | 'saveAiSettings' | 'testAi'>;

const MAX_TEXT = 2000;

export function aiApi(ctx: MockContext): AiApi {
  const { db } = ctx;
  const settings = () => db.integration.ai;
  const admin = () => {
    const u = ctx.user();
    if (!u.roles.includes('Admin')) fail(403, 'Forbidden', 'Only administrators change AI assistance.');
    return u;
  };
  const user = () => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'AI assistance is for DAFA users.');
    if (!settings().enabled) fail(409, 'Conflict', 'AI assistance is switched off.');
    return u;
  };
  const adminDto = () => {
    const s = settings();
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    return {
      provider: 'Demo' as const,
      configured: true,
      demo: true,
      endpoint: null,
      model: null,
      keyConfigured: false,
      problems: [],
      enabled: s.enabled,
      defectSuggestions: s.defectSuggestions,
      rootCauseSuggestions: s.rootCauseSuggestions,
      acceptedLast30Days: db.audit.filter((a) => a.action === AI_ACCEPTED_ACTION && a.at >= since).length,
    };
  };
  return {
    getAiStatus: async () => {
      const u = ctx.user();
      const s = settings();
      const on = !u.isExternal && s.enabled;
      return { enabled: on, defectSuggestions: on && s.defectSuggestions, rootCauseSuggestions: on && s.rootCauseSuggestions, demo: on };
    },
    suggestDefectTypes: async (input) => {
      const u = user();
      if (!settings().defectSuggestions) fail(409, 'Conflict', 'Defect type suggestions are switched off.');
      const text = (input.text ?? '').trim();
      if (text.length < 3) invalid('text', 'Describe the defect first (a few words).');
      if (text.length > MAX_TEXT) invalid('text', `At most ${MAX_TEXT} characters.`);
      const inspection = db.inspections.find((i) => i.id === input.inspectionId) ?? fail(404, 'Not found', 'The inspection was not found.');
      const logs = ['Inspector', 'ProductionUser', 'QcManager', 'Admin'].some((r) => u.roles.includes(r as never));
      if (!canSeeSite(u, inspection.siteId) || !logs) fail(403, 'Forbidden', 'You cannot log defects on this inspection.');
      return { suggestions: demoDefects(db, text, u.language), demo: true };
    },
    suggestRootCause: async (capaId, notes) => {
      const u = user();
      if (!settings().rootCauseSuggestions) fail(409, 'Conflict', 'Root-cause suggestions are switched off.');
      if ((notes ?? '').trim().length > MAX_TEXT) invalid('notes', `At most ${MAX_TEXT} characters.`);
      const capa = db.capas.find((c) => c.id === capaId) ?? fail(404, 'Not found', 'The CAPA was not found.');
      if (!canSeeSite(u, capa.siteId) || !capaPermissions(capa, u).canEdit) fail(403, 'Forbidden', 'You cannot change this CAPA.');
      const inspection = capa.inspectionId ? db.inspections.find((i) => i.id === capa.inspectionId) : undefined;
      return demoRootCause(capa.title, inspection ? `${inspection.itemNo} ${inspection.itemName}` : null, u.language);
    },
    recordAiAccepted: async (input) => {
      const u = user();
      const errors: Record<string, string[]> = {};
      if (!['defectType', 'rootCause', 'action'].includes(input.kind)) errors.kind = ['kind is defectType, rootCause or action.'];
      if (!['Inspection', 'Capa'].includes(input.entityType)) errors.entityType = ['entityType is Inspection or Capa.'];
      if (!input.text?.trim()) errors.text = ['Say what was accepted.'];
      if (Object.keys(errors).length > 0) fail(400, 'Validation failed', 'Some fields are missing or invalid.', errors);
      const record =
        input.entityType === 'Inspection'
          ? (db.inspections.find((i) => i.id === input.entityId) ?? fail(404, 'Not found', 'The inspection was not found.'))
          : (db.capas.find((c) => c.id === input.entityId) ?? fail(404, 'Not found', 'The CAPA was not found.'));
      if (!canSeeSite(u, record.siteId)) fail(403, 'Forbidden', 'You do not have access to this.');
      const what = input.kind === 'defectType' ? 'Defect type' : input.kind === 'rootCause' ? 'Root cause' : 'Action';
      const how = input.edited ? 'accepted after editing' : 'accepted as suggested';
      ctx.audit(input.entityType, input.entityId, AI_ACCEPTED_ACTION, `${what} ${how} on ${record.number} (demo suggestion): ${input.text.trim().slice(0, 500)}`, { siteId: record.siteId });
    },
    getAiAdmin: async () => {
      admin();
      return adminDto();
    },
    saveAiSettings: async (input) => {
      admin();
      const before = { ...settings() };
      const next = { enabled: !!input.enabled, defectSuggestions: !!input.defectSuggestions, rootCauseSuggestions: !!input.rootCauseSuggestions };
      const changes = (Object.keys(next) as (keyof typeof next)[])
        .filter((k) => before[k] !== next[k])
        .map((k) => ({ field: k === 'enabled' ? 'Enabled' : k === 'defectSuggestions' ? 'Defect type suggestions' : 'Root-cause suggestions', before: before[k] ? 'Yes' : 'No', after: next[k] ? 'Yes' : 'No' }));
      db.integration.ai = next;
      if (changes.length > 0) ctx.audit('Settings', null, 'AI assistance', `AI assistance ${next.enabled ? 'switched on' : 'switched off'} (demo provider).`, { changes });
      return adminDto();
    },
    testAi: async () => {
      admin();
      return { ok: true, milliseconds: 0, message: 'The AI service answered in 0 ms. (Demo provider: nothing was sent.)' };
    },
  };
}

/** Demo build: AI assistance with the demo provider is on, and two reporting keys show the list. */
export function seedIntegrationDemo(db: MockDb): void {
  db.integration.ai.enabled = true;
  const admin = db.users.find((u) => u.roles.includes('Admin'));
  if (!admin) return;
  const pl = db.sites.find((s) => s.code === 'PL');
  const day = 86400000;
  const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString();
  db.integration.reportingKeys.push(
    { id: newId(), name: 'Power BI – group quality report', prefix: 'dqr_k7m2pd4x', keyHash: demoHash('demo-1'), siteIds: [], createdAt: iso(-42), createdById: admin.id, expiresAt: iso(323), revokedAt: null, lastUsedAt: iso(-0.1) },
    { id: newId(), name: 'Poland site report (test)', prefix: 'dqr_a9vbw3ne', keyHash: demoHash('demo-2'), siteIds: pl ? [pl.id] : [], createdAt: iso(-90), createdById: admin.id, expiresAt: iso(275), revokedAt: iso(-30), lastUsedAt: iso(-31) },
  );
}
