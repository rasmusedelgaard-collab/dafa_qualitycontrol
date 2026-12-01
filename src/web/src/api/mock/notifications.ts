// Demo-mode copy of the server's inspection notifications (Core/Notifications/InspectionNotifier.cs):
// same recipients, kinds and wording in the recipient's language. E-mails go to the outbox as text.
import { pickText, translate } from '../../i18n';
import type { Answer, Id, ItemRule, LanguageCode, TemplateItem } from '../types';
import { answerText } from '../../lib/answerText';
import { newId, nowIso, type MockDb, type MockUser } from './db';
import type { MockInspection } from './inspections';
import { channels } from './preferences';

type EventKey = 'submitted' | 'returned' | 'approved' | 'failed';

const KIND: Record<EventKey, string> = {
  submitted: 'InspectionSubmitted',
  returned: 'InspectionReturned',
  approved: 'InspectionApproved',
  failed: 'InspectionFailed',
};

// Same texts as NotificationTexts.cs; {0} the inspection number or person, {1} the result.
const TEXTS: Record<LanguageCode, Record<string, string>> = {
  en: {
    'submitted.title': '{0} is waiting for your approval',
    'submitted.intro': '{0} has submitted an inspection for approval.',
    'returned.title': '{0} was sent back to you',
    'returned.intro': '{0} sent the inspection back. Please correct it and submit it again.',
    'approved.title': '{0} was approved',
    'approved.intro': '{0} approved the inspection with the result {1}.',
    'failed.title': '{0} failed',
    'failed.intro': 'The final result of this inspection is {0}.',
    'rule.title': '{0}: checklist alert',
    'rule.intro': '{0} answered "{1}": {2}. The checklist notifies you of this answer.',
    open: 'Open the inspection',
    approvals: 'All inspections waiting for approval',
  },
  da: {
    'submitted.title': '{0} afventer din godkendelse',
    'submitted.intro': '{0} har indsendt en inspektion til godkendelse.',
    'returned.title': '{0} er sendt tilbage til dig',
    'returned.intro': '{0} har sendt inspektionen tilbage. Ret den, og indsend den igen.',
    'approved.title': '{0} er godkendt',
    'approved.intro': '{0} har godkendt inspektionen med resultatet {1}.',
    'failed.title': '{0} er afvist',
    'failed.intro': 'Det endelige resultat af inspektionen er {0}.',
    'rule.title': '{0}: besked fra tjeklisten',
    'rule.intro': '{0} besvarede "{1}" med {2}. Tjeklisten beder om at give dig besked.',
    open: 'Åbn inspektionen',
    approvals: 'Alle inspektioner, der afventer godkendelse',
  },
  pl: {
    'submitted.title': '{0} czeka na Twoje zatwierdzenie',
    'submitted.intro': 'Kontrola została wysłana do zatwierdzenia przez: {0}.',
    'returned.title': '{0} została odesłana do poprawy',
    'returned.intro': 'Kontrola została odesłana przez: {0}. Popraw ją i wyślij ponownie.',
    'approved.title': '{0} została zatwierdzona',
    'approved.intro': 'Kontrola została zatwierdzona przez: {0}. Wynik: {1}.',
    'failed.title': '{0} – wynik negatywny',
    'failed.intro': 'Ostateczny wynik tej kontroli: {0}.',
    'rule.title': '{0}: alert z listy kontrolnej',
    'rule.intro': '{0} odpowiedział(a) na "{1}": {2}. Lista kontrolna prosi o powiadomienie Ciebie.',
    open: 'Otwórz kontrolę',
    approvals: 'Wszystkie kontrole czekające na zatwierdzenie',
  },
  it: {
    'submitted.title': '{0} è in attesa della tua approvazione',
    'submitted.intro': "{0} ha inviato un'ispezione per l'approvazione.",
    'returned.title': '{0} ti è stata rimandata indietro',
    'returned.intro': "{0} ha rimandato indietro l'ispezione. Correggila e inviala di nuovo.",
    'approved.title': '{0} è stata approvata',
    'approved.intro': "{0} ha approvato l'ispezione con esito {1}.",
    'failed.title': '{0}: esito non conforme',
    'failed.intro': "L'esito finale di questa ispezione è {0}.",
    'rule.title': '{0}: avviso della checklist',
    'rule.intro': '{0} ha risposto "{1}" con {2}. La checklist chiede di avvisarti.',
    open: "Apri l'ispezione",
    approvals: 'Tutte le ispezioni in attesa di approvazione',
  },
};

const text = (lang: LanguageCode, key: string, ...args: string[]) =>
  (TEXTS[lang][key] ?? TEXTS.en[key] ?? key).replace(/\{(\d)\}/g, (m, n: string) => args[Number(n)] ?? m);

function siteManagers(db: MockDb, siteId: Id): Id[] {
  return db.users.filter((x) => x.active && !x.isExternal && x.roles.includes('QcManager') && x.siteIds.includes(siteId)).map((x) => x.id);
}

function send(db: MockDb, event: EventKey, i: MockInspection, actor: MockUser, recipients: Id[], note: string | null) {
  const link = `/inspections/${i.id}`;
  for (const id of new Set(recipients)) {
    const user = db.users.find((x) => x.id === id && x.active);
    if (!user || user.id === actor.id) continue;
    const wants = channels(user, KIND[event]);
    if (!wants.inApp && !wants.email) continue;
    const lang = user.language;
    const result = translate(lang, `result.${i.result}`);
    const title = text(lang, `${event}.title`, i.number);
    const intro = event === 'failed' ? text(lang, 'failed.intro', result) : text(lang, `${event}.intro`, actor.name, result);
    let line = [i.orderNo, i.itemName].filter(Boolean).join(' · ');
    if (event === 'submitted') line += ` · ${translate(lang, 'inspect.result')}: ${result}`;
    const body = [intro, line, note ? `“${note}”` : ''].filter(Boolean).join(' ');
    if (wants.inApp) db.notifications.push({ id: newId(), userId: user.id, createdAt: nowIso(), kind: KIND[event], title, text: body, link, read: false });
    const site = db.sites.find((s) => s.id === i.siteId);
    const lines = [
      title,
      '',
      intro,
      '',
      `${translate(lang, 'inspect.order')}: ${i.orderNo || '–'}`,
      `${translate(lang, 'inspect.item')}: ${[i.itemNo, i.itemName].filter(Boolean).join(' ') || '–'}`,
      `${translate(lang, 'common.site')}: ${site ? `${site.code} – ${site.name}` : ''}`,
      `${translate(lang, 'inspect.result')}: ${result}`,
      ...(note ? ['', `${translate(lang, 'inspect.comment')}: ${note}`] : []),
      '',
      `${text(lang, 'open')}: ${link}`,
      ...(event === 'submitted' ? [`${text(lang, 'approvals')}: /approvals`] : []),
    ];
    if (wants.email && user.email) db.outbox.unshift({ id: newId(), createdAt: nowIso(), to: user.email, subject: `DAFA Quality: ${title}`, body: lines.join('\n'), htmlBody: null, sentAt: null, lastError: null });
  }
}

/** Submitted for approval: the site's QC managers. */
export function notifySubmitted(db: MockDb, i: MockInspection, actor: MockUser) {
  send(db, 'submitted', i, actor, siteManagers(db, i.siteId), null);
}

/** Returned: the inspector. */
export function notifyReturned(db: MockDb, i: MockInspection, actor: MockUser) {
  send(db, 'returned', i, actor, [i.inspectorId], i.returnComment);
}

/**
 * Final result Fail: the site's QC managers (when Settings › General says so) and the extra
 * recipients, except the inspector (who gets the approval).
 */
export function notifyFailed(db: MockDb, i: MockInspection, actor: MockUser) {
  const s = db.notificationAdmin;
  const managers = s.failedToSiteManagers ? siteManagers(db, i.siteId) : [];
  const extra = s.failedExtraUserIds.filter((id) => db.users.some((u) => u.id === id && u.active && !u.isExternal));
  send(db, 'failed', i, actor, [...managers, ...extra].filter((id) => id !== i.inspectorId), i.overrideComment);
}

/** Approved: the inspector; a failed result also goes to the other QC managers. */
export function notifyApproved(db: MockDb, i: MockInspection, actor: MockUser) {
  send(db, 'approved', i, actor, [i.inspectorId], i.overrideComment);
  if (i.result === 'Fail') notifyFailed(db, i, actor);
}

/**
 * Release 4 (P10): a checklist rule notifies the chosen users and the site's users with the chosen
 * roles (internal only, not the one who answered), each in their own language. Returns how many
 * were notified.
 */
export function notifyRule(db: MockDb, i: MockInspection, item: TemplateItem, rule: ItemRule, answer: Answer | null, actor: MockUser): number {
  const byRole = db.users.filter((u) => u.active && !u.isExternal && u.siteIds.includes(i.siteId) && rule.notifyRoles.some((r) => u.roles.includes(r as never))).map((u) => u.id);
  const link = `/inspections/${i.id}`;
  let sent = 0;
  for (const id of new Set([...rule.notifyUserIds, ...byRole])) {
    const user = db.users.find((x) => x.id === id && x.active && !x.isExternal);
    if (!user || user.id === actor.id) continue;
    sent++;
    const wants = channels(user, 'ChecklistAlert');
    if (!wants.inApp && !wants.email) continue;
    const lang = user.language;
    const title = text(lang, 'rule.title', i.number);
    const intro = text(lang, 'rule.intro', actor.name, pickText(item.text, lang), answerText(item, answer, lang));
    const line = [i.orderNo, i.itemName].filter(Boolean).join(' · ');
    if (wants.inApp) db.notifications.push({ id: newId(), userId: user.id, createdAt: nowIso(), kind: 'ChecklistAlert', title, text: [intro, line].filter(Boolean).join(' '), link, read: false });
    if (wants.email && user.email) {
      const body = [title, '', intro, '', `${translate(lang, 'inspect.order')}: ${i.orderNo || '–'}`, `${translate(lang, 'inspect.item')}: ${[i.itemNo, i.itemName].filter(Boolean).join(' ') || '–'}`, '', `${text(lang, 'open')}: ${link}`];
      db.outbox.unshift({ id: newId(), createdAt: nowIso(), to: user.email, subject: `DAFA Quality: ${title}`, body: body.join('\n'), htmlBody: null, sentAt: null, lastError: null });
    }
  }
  return sent;
}
