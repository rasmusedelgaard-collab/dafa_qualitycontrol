import type { Defect, Inspection, InspectionResult, InspectionStatus, Severity, Text } from '../../api/types';
import type { Tone } from '../../lib/format';
import { useLookups } from '../../app/context';
import { useText, type Translate } from '../../i18n';

export const STATUS_TONE: Record<InspectionStatus, Tone> = {
  Draft: 'gray',
  InProgress: 'blue',
  Submitted: 'amber',
  SecondApproval: 'amber',
  Returned: 'red',
  Approved: 'green',
  Closed: 'gray',
};

export const RESULT_TONE: Record<InspectionResult, Tone> = {
  None: 'gray',
  Pass: 'green',
  ConditionalPass: 'amber',
  Fail: 'red',
};

export const SEVERITY_TONE: Record<Severity, Tone> = { Critical: 'red', Major: 'amber', Minor: 'blue' };

/** Which defect the defect dialog shows: an existing one, or a new one (optionally on an item). */
export interface DefectTarget {
  defect?: Defect;
  itemId?: string;
}

/**
 * How a defect reads in the user's language: the catalogue name (translated), plus the
 * description when the user typed one. Without a typed text the stored description is the
 * English type name.
 */
export function useDefectLabel(): (d: { defectTypeId: string | null; description: string }) => string {
  const { defectCategories } = useLookups();
  const text = useText();
  return (d) => {
    const type = defectCategories.flatMap((c) => c.types).find((x) => x.id === d.defectTypeId);
    if (!type) return d.description;
    const name = text(type.name);
    return d.description && d.description !== type.name.en ? `${name}: ${d.description}` : name;
  };
}

/**
 * What still blocks submitting, in the user's language. The same rules as the API's `missing`
 * list (InspectionRules.Missing), which is in English: visible required items without an answer,
 * items that need a photo (always, when failed, or by a rule) and items a rule asks a comment for.
 * Hidden follow-ups and skipped sections do not count. The API's list stays the source of truth;
 * if the two ever disagree, the API's lines are shown.
 */
export function missingLines(i: Inspection, t: Translate, text: (x: Text) => string): string[] {
  const hidden = new Set(i.hiddenItemIds ?? []);
  const items = i.content.sections.flatMap((s) => s.items).filter((x) => !hidden.has(x.id));
  const answer = (id: string) => i.answers.find((a) => a.itemId === id);
  const out: string[] = [];
  const unanswered = items.filter((x) => x.required && x.type !== 'Info' && (answer(x.id)?.outcome ?? 'None') === 'None');
  if (unanswered.length === 1) out.push(t('inspect.missingAnswer', { text: text(unanswered[0]!.text) }));
  else if (unanswered.length > 1) out.push(t('inspect.missingAnswers', { n: unanswered.length }));
  const needPhoto = new Set(i.photoRequiredItemIds ?? items.filter((x) => x.photoOnFail && answer(x.id)?.outcome === 'Fail').map((x) => x.id));
  const noPhoto = items.filter((x) => needPhoto.has(x.id) && !i.photos.some((p) => p.itemId === x.id));
  if (noPhoto.length === 1) out.push(t('inspect.missingPhoto', { text: text(noPhoto[0]!.text) }));
  else if (noPhoto.length > 1) out.push(t('inspect.missingPhotos', { n: noPhoto.length }));
  const needComment = new Set(i.commentRequiredItemIds ?? []);
  const noComment = items.filter((x) => needComment.has(x.id) && !answer(x.id)?.comment?.trim());
  if (noComment.length === 1) out.push(t('inspect.missingComment', { text: text(noComment[0]!.text) }));
  else if (noComment.length > 1) out.push(t('inspect.missingComments', { n: noComment.length }));
  // Release 4 (D1): work instructions the inspector has not confirmed yet (while the inspection is open).
  if (i.status === 'InProgress' || i.status === 'Returned' || i.status === 'Draft') {
    for (const x of i.instructions ?? []) if (x.requiresRead && !x.readAt) out.push(t('doc.missingRead', { number: x.number, rev: x.revision, title: x.title }));
  }
  return out.length === i.missing.length ? out : i.missing;
}
