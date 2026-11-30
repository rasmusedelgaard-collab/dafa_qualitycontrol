// Notifications to and from supplier users in the mock, like SupplierNotifier.cs (same texts).
import { translate } from '../../i18n';
import type { Id, LanguageCode } from '../types';
import { newId, nowIso, type MockDb, type MockUser } from './db';
import type { MockInspection } from './inspections';
import type { MockCapa } from './capas';
import { channels } from './preferences';

const TEXTS: Record<LanguageCode, Record<string, string>> = {
  en: {
    'shared.title': 'Inspection result {0}: {1}',
    'shared.intro': 'DAFA has shared the result of an inspection of your delivery with you.',
    'escalated.title': '{0}: DAFA asks for your corrective action',
    'escalated.intro': 'DAFA has escalated a quality issue to {0}. Please describe your containment and root cause and add your corrective actions in DAFA Quality.',
    'updated.title': '{0}: the supplier has answered',
    'updated.intro': '{0} from {1} updated the CAPA: {2}.',
    'what.response': 'their response',
    'what.reference': 'their reference',
    'what.action': 'a new action',
    'what.actionChanged': 'an action was changed',
    'what.done': 'an action is done',
    'what.reopened': 'an action is open again',
    'what.removed': 'an action was removed',
    'invite.title': 'You are invited to DAFA Quality',
    'invite.intro': '{0} has given you access to DAFA Quality for {1}. There you see the inspection results and the CAPAs that DAFA shares with {1}, and you can answer them.',
    'invite.how': 'Use the button to set up your sign-in. The link works once and expires on {0}.',
    'invite.button': 'Accept the invitation',
    open: 'Open in DAFA Quality',
  },
  da: {
    'shared.title': 'Inspektionsresultat {0}: {1}',
    'shared.intro': 'DAFA har delt resultatet af en inspektion af jeres levering med dig.',
    'escalated.title': '{0}: DAFA beder om jeres korrigerende handling',
    'escalated.intro': 'DAFA har eskaleret et kvalitetsproblem til {0}. Beskriv jeres umiddelbare handlinger og årsagen, og tilføj jeres korrigerende handlinger i DAFA Quality.',
    'updated.title': '{0}: leverandøren har svaret',
    'updated.intro': '{0} fra {1} har opdateret CAPA’en: {2}.',
    'what.response': 'deres svar',
    'what.reference': 'deres reference',
    'what.action': 'en ny handling',
    'what.actionChanged': 'en handling er ændret',
    'what.done': 'en handling er udført',
    'what.reopened': 'en handling er åben igen',
    'what.removed': 'en handling er fjernet',
    'invite.title': 'Du er inviteret til DAFA Quality',
    'invite.intro': '{0} har givet dig adgang til DAFA Quality for {1}. Her ser du de inspektionsresultater og CAPA’er, som DAFA deler med {1}, og du kan besvare dem.',
    'invite.how': 'Brug knappen til at oprette dit login. Linket virker én gang og udløber {0}.',
    'invite.button': 'Accepter invitationen',
    open: 'Åbn i DAFA Quality',
  },
  pl: {
    'shared.title': 'Wynik kontroli {0}: {1}',
    'shared.intro': 'DAFA udostępniła Ci wynik kontroli Twojej dostawy.',
    'escalated.title': '{0}: DAFA prosi o działania korygujące',
    'escalated.intro': 'DAFA przekazała problem jakościowy firmie {0}. Opisz działania natychmiastowe i przyczynę oraz dodaj działania korygujące w DAFA Quality.',
    'updated.title': '{0}: dostawca odpowiedział',
    'updated.intro': '{0} z firmy {1} zaktualizował(a) sprawę CAPA: {2}.',
    'what.response': 'odpowiedź dostawcy',
    'what.reference': 'numer referencyjny dostawcy',
    'what.action': 'nowe działanie',
    'what.actionChanged': 'zmieniono działanie',
    'what.done': 'działanie wykonane',
    'what.reopened': 'działanie ponownie otwarte',
    'what.removed': 'usunięto działanie',
    'invite.title': 'Zaproszenie do DAFA Quality',
    'invite.intro': '{0} udostępnił(a) Ci DAFA Quality dla firmy {1}. Zobaczysz tam wyniki kontroli i sprawy CAPA, które DAFA udostępnia firmie {1}, i możesz na nie odpowiadać.',
    'invite.how': 'Użyj przycisku, aby skonfigurować logowanie. Link działa jeden raz i wygasa {0}.',
    'invite.button': 'Przyjmij zaproszenie',
    open: 'Otwórz w DAFA Quality',
  },
  it: {
    'shared.title': "Risultato dell'ispezione {0}: {1}",
    'shared.intro': "DAFA ha condiviso con te il risultato di un'ispezione della tua consegna.",
    'escalated.title': '{0}: DAFA chiede la vostra azione correttiva',
    'escalated.intro': 'DAFA ha inoltrato un problema di qualità a {0}. Descrivete il contenimento e la causa e aggiungete le vostre azioni correttive in DAFA Quality.',
    'updated.title': '{0}: il fornitore ha risposto',
    'updated.intro': '{0} di {1} ha aggiornato la CAPA: {2}.',
    'what.response': 'la sua risposta',
    'what.reference': 'il suo riferimento',
    'what.action': 'una nuova azione',
    'what.actionChanged': "un'azione è stata modificata",
    'what.done': "un'azione è completata",
    'what.reopened': "un'azione è di nuovo aperta",
    'what.removed': "un'azione è stata rimossa",
    'invite.title': 'Sei invitato a DAFA Quality',
    'invite.intro': '{0} ti ha dato accesso a DAFA Quality per {1}. Lì vedi i risultati delle ispezioni e le CAPA che DAFA condivide con {1}, e puoi rispondere.',
    'invite.how': "Usa il pulsante per configurare l'accesso. Il link funziona una sola volta e scade il {0}.",
    'invite.button': "Accetta l'invito",
    open: 'Apri in DAFA Quality',
  },
};

export type SupplierUpdateWhat = 'response' | 'reference' | 'action' | 'actionChanged' | 'done' | 'reopened' | 'removed';

const text = (lang: LanguageCode, key: string, ...args: string[]) =>
  (TEXTS[lang][key] ?? TEXTS.en[key] ?? key).replace(/\{(\d)\}/g, (m, n: string) => args[Number(n)] ?? m);

const supplierName = (db: MockDb, id: Id | null) => db.suppliers.find((s) => s.id === id)?.name ?? '';

/** Active users of the supplier. */
export const supplierUsers = (db: MockDb, supplierId: Id | null): MockUser[] =>
  supplierId ? db.users.filter((u) => u.active && u.isExternal && u.supplierId === supplierId) : [];

function push(db: MockDb, user: MockUser, kind: string, title: string, intro: string, line: string, link: string): void {
  const wants = channels(user, kind);
  if (wants.inApp) db.notifications.push({ id: newId(), userId: user.id, createdAt: nowIso(), kind, title, text: [intro, line].filter(Boolean).join(' '), link, read: false });
  if (wants.email && user.email) {
    db.outbox.unshift({
      id: newId(),
      createdAt: nowIso(),
      to: user.email,
      subject: `DAFA Quality: ${title}`,
      body: [title, '', intro, '', line, '', `${text(user.language, 'open')}: ${link}`].join('\n'),
      htmlBody: null,
      sentAt: null,
      lastError: null,
    });
  }
}

/** The inspection was shared: every active user of its supplier. */
export function notifyInspectionShared(db: MockDb, i: MockInspection): number {
  const users = supplierUsers(db, i.supplierId);
  for (const user of users) {
    const lang = user.language;
    const result = translate(lang, `result.${i.result}`);
    push(db, user, 'InspectionShared', text(lang, 'shared.title', i.number, result), text(lang, 'shared.intro'), [i.orderNo, i.itemNo, i.itemName].filter(Boolean).join(' · '), `/inspections/${i.id}`);
  }
  return users.length;
}

/** The CAPA was escalated to a supplier: every active user of that supplier. */
export function notifyCapaEscalated(db: MockDb, c: MockCapa, actor: MockUser): number {
  const users = supplierUsers(db, c.supplierId).filter((u) => u.id !== actor.id);
  for (const user of users) {
    push(db, user, 'CapaEscalated', text(user.language, 'escalated.title', c.number), text(user.language, 'escalated.intro', supplierName(db, c.supplierId)), c.title, `/capa/${c.id}`);
  }
  return users.length;
}

/** A supplier user changed the CAPA: its owner (internal), in the owner's language. */
export function notifySupplierUpdated(db: MockDb, c: MockCapa, actor: MockUser, what: SupplierUpdateWhat): void {
  const owner = db.users.find((u) => u.id === c.ownerId && u.active);
  if (!owner || owner.id === actor.id) return;
  const lang = owner.language;
  push(db, owner, 'CapaSupplierUpdate', text(lang, 'updated.title', c.number), text(lang, 'updated.intro', actor.name, supplierName(db, actor.supplierId), text(lang, `what.${what}`)), c.title, `/capa/${c.id}`);
}

/** The invitation e-mail (outbox only; the user has no notifications before signing in). */
export function invitationEmail(db: MockDb, user: MockUser, inviter: MockUser, token: string, expiresAt: string): void {
  const lang = user.language;
  const company = supplierName(db, user.supplierId);
  const expires = new Intl.DateTimeFormat({ en: 'en-GB', da: 'da-DK', pl: 'pl-PL', it: 'it-IT' }[lang], { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(expiresAt));
  const title = text(lang, 'invite.title');
  const link = `/invite?token=${token}`;
  db.outbox.unshift({
    id: newId(),
    createdAt: nowIso(),
    to: user.email,
    subject: `DAFA Quality: ${title}`,
    body: [title, '', text(lang, 'invite.intro', inviter.name, company), '', text(lang, 'invite.how', expires), '', `${text(lang, 'invite.button')}: ${link}`].join('\n'),
    htmlBody: null,
    sentAt: null,
    lastError: null,
  });
}
