import { describe, expect, it } from 'vitest';
import type { ItemRule, SamplingResult, TemplateContent, TemplateItem } from '../api/types';
import { outgoingShowcase } from '../api/mock/templates';
import { checklistState, conditionsFor, counts, evaluate, factsOf, missing, normalizeContent, range, resultByDefects, resultByRule, score, steps, type AnswerFacts } from './checklist';
import { answerText } from './answerText';
import { grade } from './answerScale';

const item = (id: string, type: TemplateItem['type'], extra: Partial<TemplateItem> = {}): TemplateItem => ({
  id,
  type,
  text: { en: id, da: null, pl: null, it: null },
  help: null,
  required: true,
  photoOnFail: false,
  severity: 'Major',
  nominal: null,
  min: null,
  max: null,
  unit: null,
  choices: [],
  points: 1,
  rules: [],
  ...extra,
});
const rule = (extra: Partial<ItemRule>): ItemRule => ({ id: 'r', when: 'Fail', choiceIds: [], value: null, min: null, max: null, showItemIds: [], requirePhoto: false, requireComment: false, notifyUserIds: [], notifyRoles: [], skipSectionIds: [], ...extra });
const facts = (list: [string, Partial<AnswerFacts>][]) => new Map(list.map(([id, f]) => [id, { outcome: 'Pass' as const, numberValue: null, choices: [], ...f }]));
const noSampling: SamplingResult = { method: 'None', lotSize: 0, sampleSize: null, plans: [] };

describe('answer types map to pass and fail', () => {
  it('judges ratings, scales and sliders by their pass mark', () => {
    const rating = item('r', 'Rating', { scaleMax: 5, passThreshold: 3 });
    expect(evaluate(rating, 'None', 2, null, [], false, false)).toBe('Fail');
    expect(evaluate(rating, 'None', 3, null, [], false, false)).toBe('Pass');
    expect(evaluate(item('s', 'Slider', { scaleMin: 0, scaleMax: 10 }), 'None', 0, null, [], false, false)).toBe('Pass');
    expect(evaluate(rating, 'None', null, null, [], false, false)).toBe('None');
  });
  it('treats counters like numbers, dates and times like text, yes/no like a choice', () => {
    expect(evaluate(item('c', 'Counter', { min: 1, max: 40 }), 'None', 41, null, [], false, false)).toBe('Fail');
    expect(evaluate(item('d', 'Date'), 'None', null, '2026-11-30', [], false, false)).toBe('Pass');
    expect(evaluate(item('t', 'Time'), 'None', null, ' ', [], false, false)).toBe('None');
    const yesNo = item('y', 'YesNo', { choices: [{ id: 'yes', text: { en: 'Yes' }, isFail: false }, { id: 'no', text: { en: 'No' }, isFail: true }] });
    expect(evaluate(yesNo, 'None', null, null, ['no'], false, false)).toBe('Fail');
    expect(evaluate(yesNo, 'NotApplicable', null, null, [], false, false)).toBe('NotApplicable');
    expect(evaluate(item('i', 'Info'), 'None', null, null, [], true, false)).toBe('Pass');
  });
  it('knows the range and the steps of a graded item', () => {
    expect(range(item('r', 'Rating', { scaleMax: 7 }))).toEqual([1, 7]);
    expect(steps(item('s', 'Slider', { scaleMin: 0, scaleMax: 1, step: 0.25 }))).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(grade(1, 1, 5, 3)).toBe('red');
    expect(grade(2, 1, 5, 3)).toBe('amber');
    expect(grade(5, 1, 5, 3)).toBe('green');
  });
});

describe('conditional logic', () => {
  const content: TemplateContent = {
    sections: [
      { id: 'a', title: { en: 'A' }, items: [item('q', 'Rating', { scaleMax: 5, passThreshold: 3, rules: [rule({ when: 'Below', value: 3, showItemIds: ['why'], requireComment: true })] }), item('why', 'Text'), item('skip', 'PassFail', { rules: [rule({ when: 'NotApplicable', skipSectionIds: ['b'] })] })] },
      { id: 'b', title: { en: 'B' }, items: [item('b1', 'PassFail')] },
    ],
  };

  it('hides a follow-up until its rule applies, and then needs it and a comment', () => {
    let s = checklistState(content, facts([['q', { numberValue: 4 }]]));
    expect([...s.hiddenItems]).toEqual(['why']);
    s = checklistState(content, facts([['q', { outcome: 'Fail', numberValue: 2 }]]));
    expect(s.hiddenItems.size).toBe(0);
    expect([...s.commentRequired]).toEqual(['q']);
    const lines = missing(content, s, facts([['q', { outcome: 'Fail', numberValue: 2 }], ['skip', {}], ['b1', {}]]), new Set());
    expect(lines).toEqual(['Answer "why".', 'Add a comment to "q".']);
  });

  it('skips a later section, whose items are then neither required nor counted', () => {
    const answers = facts([['q', { numberValue: 4 }], ['skip', { outcome: 'NotApplicable' }], ['b1', { outcome: 'Fail' }]]);
    const s = checklistState(content, answers);
    expect([...s.hiddenSections]).toEqual(['b']);
    expect(s.hiddenItems.has('b1')).toBe(true);
    expect(counts(content, s, answers, [], noSampling).map((c) => c.found)).toEqual([0, 0, 0]);
    expect(missing(content, s, answers, new Set())).toEqual([]);
  });

  it('offers the conditions that suit the answer type', () => {
    expect(conditionsFor(item('p', 'PassFail'))).toEqual(['Fail', 'Pass', 'NotApplicable']);
    expect(conditionsFor(item('c', 'MultiChoice'))[0]).toBe('Choice');
    expect(conditionsFor(item('r', 'Rating'))[0]).toBe('Below');
    expect(conditionsFor(item('t', 'Text'))).toEqual([]);
  });
});

describe('weighted score and result rule', () => {
  const content: TemplateContent = {
    scoring: { rule: 'Both', passPercent: 80 },
    sections: [
      { id: 'a', title: { en: 'A' }, weight: 1, items: [item('a1', 'PassFail'), item('a2', 'PassFail')] },
      { id: 'b', title: { en: 'B' }, weight: 2, items: [item('b1', 'Rating', { scaleMax: 5, points: 2 }), item('b2', 'PassFail'), item('na', 'PassFail')] },
    ],
  };

  it('weights the sections and grades ratings in proportion, leaving N/A out', () => {
    const answers = facts([['a1', {}], ['a2', { outcome: 'Fail' }], ['b1', { numberValue: 4 }], ['b2', {}], ['na', { outcome: 'NotApplicable' }]]);
    const s = score(content, checklistState(content, answers), answers)!;
    // A: 1 of 2 = 50 %; B: (2 × 0.75 + 1) of 3 = 83.3 %; (50 × 1 + 83.3 × 2) / 3 = 72.2 %.
    expect(s.sections.map((x) => x.percent)).toEqual([50, 83.3]);
    expect(s.percent).toBe(72.2);
    expect(s.passed).toBe(false);
    expect(resultByRule('Both', 'Pass', s)).toBe('Fail');
    expect(resultByRule('Score', 'Fail', { ...s, passed: true })).toBe('Pass');
    expect(resultByRule('Defects', 'ConditionalPass', s)).toBe('ConditionalPass');
  });

  it('has no score before a scored item is answered', () => {
    expect(score(content, checklistState(content, new Map()), new Map())).toBeNull();
  });

  it('keeps the result by defects as before', () => {
    const c = counts(content, checklistState(content, new Map()), facts([['a2', { outcome: 'Fail' }]]), [], noSampling);
    expect(resultByDefects(c, noSampling)).toBe('Fail');
  });
});

describe('the demo showcase and older checklists', () => {
  it('turns a legacy photo item into an information item that needs a photo', () => {
    const content = normalizeContent({ sections: [{ id: 's', title: { en: 'S' }, items: [item('p', 'Photo', { required: true })] }] });
    expect(content.sections[0]!.items[0]).toMatchObject({ type: 'Info', photoRequired: true, required: false });
    expect(content.scoring).toEqual({ rule: 'Defects', passPercent: null });
  });

  it('shows the follow-up of an incomplete delivery and asks for a photo', () => {
    const content = outgoingShowcase();
    const answers = factsOf([{ itemId: 'complete', outcome: 'Fail', numberValue: null, choices: ['no'] }]);
    const s = checklistState(content, answers);
    expect(s.hiddenItems.has('missing')).toBe(false);
    expect(s.photoRequired.has('complete')).toBe(true);
    expect(s.hiddenItems.has('seen')).toBe(true);
  });

  it('writes answers as text in the reader language', () => {
    const content = outgoingShowcase();
    const all = content.sections.flatMap((x) => x.items);
    const find = (id: string) => all.find((x) => x.id === id)!;
    expect(answerText(find('overall'), { outcome: 'Fail', numberValue: 2, textValue: null, choices: [] }, 'da')).toBe('2 af 5');
    expect(answerText(find('complete'), { outcome: 'Fail', numberValue: null, textValue: null, choices: ['no'] }, 'pl')).toBe('Nie');
    expect(answerText(find('pallets'), { outcome: 'Pass', numberValue: 12, textValue: null, choices: [] }, 'en')).toBe('12 pal.');
    expect(answerText(find('truck'), { outcome: 'NotApplicable', numberValue: null, textValue: null, choices: [] }, 'en')).toBe('N/A');
  });
});
