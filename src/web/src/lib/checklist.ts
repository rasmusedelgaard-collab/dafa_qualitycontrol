// Release 4: the checklist rules shared by the demo mock and the inspection screen. They mirror
// InspectionRules on the server (answer outcomes, conditional logic, score, result, what is missing).
import type { AnswerOutcome, InspectionResult, InspectionScore, ItemRule, ItemType, ResultRule, RuleCondition, SamplingResult, SectionScore, SeverityCount, TemplateContent, TemplateItem } from '../api/types';

/** What the rules need to know of an answer. */
export interface AnswerFacts {
  outcome: AnswerOutcome;
  numberValue: number | null;
  choices: string[];
  comment?: string | null;
}

export const allItems = (c: TemplateContent) => c.sections.flatMap((s) => s.items);

/** Answered with a number. */
export const isNumeric = (t: ItemType) => t === 'Measurement' || t === 'Number' || t === 'Counter' || t === 'Rating' || t === 'Scale' || t === 'Slider';
/** Answered by choosing options. */
export const isChoice = (t: ItemType) => t === 'SingleChoice' || t === 'MultiChoice' || t === 'YesNo';
/** Graded on a scale: the score is in proportion to the value. */
export const isGraded = (t: ItemType) => t === 'Rating' || t === 'Scale' || t === 'Slider';
/** Has a right or wrong answer, so it can earn points. */
export const isScored = (t: ItemType) => t === 'PassFail' || isChoice(t) || isNumeric(t);
/** Answered with text (free text, a date or a time). */
export const isTextual = (t: ItemType) => t === 'Text' || t === 'Date' || t === 'Time';

/** The value range of a graded item. */
export function range(item: TemplateItem): [number, number] {
  switch (item.type) {
    case 'Rating':
      return [1, item.scaleMax ?? 5];
    case 'Scale':
      return [item.scaleMin ?? 1, item.scaleMax ?? 10];
    case 'Slider':
      return [item.scaleMin ?? 0, item.scaleMax ?? 10];
    default:
      return [0, 0];
  }
}

/** The step between values of a graded item. */
export const stepOf = (item: TemplateItem) => (item.type === 'Slider' ? item.step ?? 1 : 1);

/** The values a graded item can take, lowest first. */
export function steps(item: TemplateItem): number[] {
  const [min, max] = range(item);
  const step = stepOf(item);
  if (!(step > 0) || max < min) return [];
  const out: number[] = [];
  for (let n = 0; n <= 1000; n++) {
    const v = round(min + n * step, 6);
    if (v > max + 1e-9) break;
    out.push(v);
  }
  return out;
}

/** Rounds half away from zero, like the server. */
export function round(value: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(Math.abs(value) * f + 1e-9) / f;
  return value < 0 ? -r : r;
}

/** The outcome of an answer (InspectionRules.Evaluate). */
export function evaluate(item: TemplateItem, given: AnswerOutcome, number: number | null, text: string | null, choices: string[], hasPhoto: boolean, hasSignature: boolean): AnswerOutcome {
  if (given === 'NotApplicable') return 'NotApplicable';
  switch (item.type) {
    case 'PassFail':
      return given;
    case 'Measurement':
    case 'Number':
    case 'Counter':
      if (number === null || number === undefined) return 'None';
      return (item.min === null || item.min === undefined || number >= item.min) && (item.max === null || item.max === undefined || number <= item.max) ? 'Pass' : 'Fail';
    case 'Rating':
    case 'Scale':
    case 'Slider':
      if (number === null || number === undefined) return 'None';
      return item.passThreshold !== null && item.passThreshold !== undefined && number < item.passThreshold ? 'Fail' : 'Pass';
    case 'Text':
    case 'Date':
    case 'Time':
      return text?.trim() ? 'Pass' : 'None';
    case 'SingleChoice':
    case 'MultiChoice':
    case 'YesNo':
      if (choices.length === 0) return 'None';
      return item.choices.some((c) => c.isFail && choices.includes(c.id)) ? 'Fail' : 'Pass';
    case 'Info':
    case 'Photo':
      return hasPhoto ? 'Pass' : 'None';
    case 'Signature':
      return hasSignature ? 'Pass' : 'None';
    default:
      return given;
  }
}

/** Whether a rule's condition is met by its item's answer. */
export function matches(rule: ItemRule, a: AnswerFacts | undefined): boolean {
  if (!a || a.outcome === 'None') return false;
  const n = a.numberValue;
  switch (rule.when) {
    case 'Fail':
      return a.outcome === 'Fail';
    case 'Pass':
      return a.outcome === 'Pass';
    case 'NotApplicable':
      return a.outcome === 'NotApplicable';
    case 'Choice':
      return a.choices.some((c) => rule.choiceIds.includes(c));
    case 'Below':
      return n !== null && rule.value !== null && n < rule.value;
    case 'Above':
      return n !== null && rule.value !== null && n > rule.value;
    case 'Outside':
      return n !== null && ((rule.min !== null && n < rule.min) || (rule.max !== null && n > rule.max));
    default:
      return false;
  }
}

export interface ChecklistState {
  hiddenItems: Set<string>;
  hiddenSections: Set<string>;
  activeRules: { item: TemplateItem; rule: ItemRule }[];
  photoRequired: Set<string>;
  commentRequired: Set<string>;
}

export const isVisible = (s: ChecklistState, itemId: string) => !s.hiddenItems.has(itemId);

/**
 * Walks the checklist in order. An item a rule shows is hidden until that rule applies; a skipped
 * section hides its items. Rules only point forward, so one pass is enough.
 */
export function checklistState(content: TemplateContent, answers: ReadonlyMap<string, AnswerFacts>): ChecklistState {
  const state: ChecklistState = { hiddenItems: new Set(), hiddenSections: new Set(), activeRules: [], photoRequired: new Set(), commentRequired: new Set() };
  const targeted = new Set(allItems(content).flatMap((i) => (i.rules ?? []).flatMap((r) => r.showItemIds)));
  const shown = new Set<string>();
  for (const section of content.sections) {
    const sectionHidden = state.hiddenSections.has(section.id);
    for (const item of section.items) {
      if (sectionHidden || (targeted.has(item.id) && !shown.has(item.id))) {
        state.hiddenItems.add(item.id);
        continue;
      }
      const a = answers.get(item.id);
      if (item.photoRequired || (item.photoOnFail && a?.outcome === 'Fail')) state.photoRequired.add(item.id);
      for (const rule of item.rules ?? []) {
        if (!matches(rule, a)) continue;
        state.activeRules.push({ item, rule });
        rule.showItemIds.forEach((x) => shown.add(x));
        rule.skipSectionIds.filter((x) => x !== section.id).forEach((x) => state.hiddenSections.add(x));
        if (rule.requirePhoto) state.photoRequired.add(item.id);
        if (rule.requireComment) state.commentRequired.add(item.id);
      }
    }
  }
  return state;
}

/** The share of an item's points an answer earns (0 to 1). */
export function fraction(item: TemplateItem, a: AnswerFacts): number {
  if (isGraded(item.type) && a.numberValue !== null) {
    const [min, max] = range(item);
    return max <= min ? (a.outcome === 'Fail' ? 0 : 1) : Math.min(1, Math.max(0, (a.numberValue - min) / (max - min)));
  }
  return a.outcome === 'Pass' ? 1 : 0;
}

export const usesScore = (rule: ResultRule | undefined) => rule === 'Score' || rule === 'Both';

/** The weighted score in percent; null when nothing can be scored yet. */
export function score(content: TemplateContent, state: ChecklistState, answers: ReadonlyMap<string, AnswerFacts>): InspectionScore | null {
  const sections: SectionScore[] = [];
  let weighted = 0;
  let weights = 0;
  for (const section of content.sections) {
    if (state.hiddenSections.has(section.id)) continue;
    let earned = 0;
    let possible = 0;
    for (const item of section.items) {
      const a = answers.get(item.id);
      const points = item.points ?? 1;
      if (!isVisible(state, item.id) || points <= 0 || !isScored(item.type) || !a || a.outcome === 'None' || a.outcome === 'NotApplicable') continue;
      possible += points;
      earned += points * fraction(item, a);
    }
    if (possible <= 0) continue;
    const weight = section.weight ?? 1;
    const percent = (earned / possible) * 100;
    sections.push({ sectionId: section.id, earned: round(earned, 2), possible: round(possible, 2), percent: round(percent, 1), weight });
    if (weight > 0) {
      weighted += percent * weight;
      weights += weight;
    }
  }
  if (weights <= 0) return null;
  const pass = content.scoring?.passPercent ?? null;
  const total = round(weighted / weights, 1);
  return { percent: total, passPercent: pass, passed: pass === null || total >= pass, rule: content.scoring?.rule ?? 'Defects', sections };
}

export interface DefectLike {
  itemId: string | null;
  severity: string;
  quantity: number;
}

/** Nonconforming units per severity: logged defects plus failed visible items without a defect. */
export function counts(content: TemplateContent, state: ChecklistState, answers: ReadonlyMap<string, AnswerFacts>, defects: DefectLike[], sampling: SamplingResult): SeverityCount[] {
  const items = new Map(allItems(content).map((x) => [x.id, x]));
  return (['Critical', 'Major', 'Minor'] as const).map((severity) => {
    const logged = defects.filter((d) => d.severity === severity).reduce((n, d) => n + d.quantity, 0);
    let failed = 0;
    answers.forEach((a, id) => {
      if (a.outcome === 'Fail' && isVisible(state, id) && items.get(id)?.severity === severity && !defects.some((d) => d.itemId === id)) failed++;
    });
    const plan = sampling.plans.find((p) => p.severity === severity);
    return { severity, found: logged + failed, accept: plan?.accept ?? null, reject: plan?.reject ?? null };
  });
}

/** The result by defects (before Release 4). */
export function resultByDefects(c: SeverityCount[], sampling: SamplingResult): InspectionResult {
  const critical = c[0]!;
  if (critical.found > 0 && (critical.reject === null || critical.found >= critical.reject)) return 'Fail';
  if (sampling.method === 'Aql' && sampling.plans.length > 0) {
    if (c.some((x) => x.reject !== null && x.found >= x.reject)) return 'Fail';
  } else if (c[1]!.found > 0) return 'Fail';
  return c.some((x) => x.found > 0) ? 'ConditionalPass' : 'Pass';
}

/** The result by the checklist's rule: defects, score, or both. */
export function resultByRule(rule: ResultRule | undefined, byDefects: InspectionResult, s: InspectionScore | null): InspectionResult {
  const scorePasses = s === null || s.passed;
  if (rule === 'Score') return scorePasses ? 'Pass' : 'Fail';
  if (rule === 'Both') return scorePasses ? byDefects : 'Fail';
  return byDefects;
}

/** What still blocks submitting, in the server's sentences. */
export function missing(content: TemplateContent, state: ChecklistState, answers: ReadonlyMap<string, AnswerFacts>, itemsWithPhotos: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const visible = allItems(content).filter((i) => isVisible(state, i.id));
  const unanswered = visible.filter((i) => i.required && i.type !== 'Info' && (answers.get(i.id)?.outcome ?? 'None') === 'None');
  if (unanswered.length) out.push(unanswered.length === 1 ? `Answer "${unanswered[0]!.text.en}".` : `Answer ${unanswered.length} required items.`);
  const noPhoto = visible.filter((i) => state.photoRequired.has(i.id) && !itemsWithPhotos.has(i.id));
  if (noPhoto.length) out.push(noPhoto.length === 1 ? `Add a photo to "${noPhoto[0]!.text.en}".` : `Add photos to ${noPhoto.length} items.`);
  const noComment = visible.filter((i) => state.commentRequired.has(i.id) && !answers.get(i.id)?.comment?.trim());
  if (noComment.length) out.push(noComment.length === 1 ? `Add a comment to "${noComment[0]!.text.en}".` : `Add comments to ${noComment.length} items.`);
  return out;
}

/** Answers as facts by item id. */
export function factsOf(answers: { itemId: string; outcome: AnswerOutcome; numberValue: number | null; choices: string[]; comment?: string | null }[]): Map<string, AnswerFacts> {
  return new Map(answers.map((a) => [a.itemId, { outcome: a.outcome, numberValue: a.numberValue, choices: a.choices, comment: a.comment ?? null }]));
}

/**
 * Release 4 (C1): a Photo item from before Release 4 becomes an information item that needs a
 * photo when it was required; missing fields get their defaults (TemplateContent.Normalize).
 */
export function normalizeContent(content: TemplateContent): TemplateContent {
  for (const section of content.sections) {
    section.weight ??= 1;
    for (const item of section.items) {
      if (item.type === 'Photo') {
        item.type = 'Info';
        item.photoRequired = !!item.photoRequired || item.required;
        item.required = false;
        item.photoOnFail = false;
      }
      item.rules ??= [];
      item.points ??= 1;
    }
  }
  content.scoring ??= { rule: 'Defects', passPercent: null };
  return content;
}

// ----- The checklist editor's rules (Release 4, P10) -----

export const ruleId = () => `r${Math.random().toString(36).slice(2, 10)}`;

/** The conditions that suit an answer type (as the API checks them). */
export function conditionsFor(item: TemplateItem): RuleCondition[] {
  const t = item.type;
  if (t === 'PassFail') return ['Fail', 'Pass', 'NotApplicable'];
  if (t === 'YesNo') return ['Choice', 'Fail', 'Pass', 'NotApplicable'];
  if (isChoice(t)) return ['Choice', 'Fail', 'Pass'];
  if (t === 'Rating' || t === 'Scale' || t === 'Slider') return ['Below', 'Fail', 'Pass', 'Above', 'Outside'];
  if (isNumeric(t)) return ['Fail', 'Pass', 'Outside', 'Below', 'Above'];
  return isScored(t) ? ['Fail', 'Pass'] : [];
}

export const newRule = (item: TemplateItem): ItemRule => {
  const when = conditionsFor(item)[0] ?? 'Fail';
  return { id: ruleId(), when, choiceIds: [], value: null, min: null, max: null, showItemIds: [], requirePhoto: false, requireComment: false, notifyUserIds: [], notifyRoles: [], skipSectionIds: [] };
};

