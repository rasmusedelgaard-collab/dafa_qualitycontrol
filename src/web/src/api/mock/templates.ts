// Checklist template endpoints of the mock: same rules as TemplateService (drafts, publish retires
// the previous version, one draft per family, admin-only changes, ISO 2859-1 sampling).
import type { Api } from '../api';
import { ITEM_TYPES, RULE_ROLES, type AqlSeverity, type Id, type ItemRule, type ResultRule, type SamplingResult, type SamplingSettings, type Severity, type Template, type TemplateChoice, type TemplateContent, type TemplateInput, type TemplateItem, type TemplateSummary, type Text } from '../types';
import { isChoice, isGraded, isNumeric, isScored, normalizeContent, usesScore } from '../../lib/checklist';
import { AQL_VALUES, samplingPlan } from '../../lib/aql';
import { newId, nowIso, type MockDb } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { PRODUCT_TYPE_IDS, TYPE_IDS } from './seedReference';

const SEVERITIES: Severity[] = ['Critical', 'Major', 'Minor'];

export function computeSampling(s: SamplingSettings, lotSize: number, aqlSeverity?: AqlSeverity | null): SamplingResult {
  const lot = Math.max(0, lotSize);
  const result: SamplingResult = { method: s.method, lotSize: lot, sampleSize: null, plans: [] };
  if (s.method === 'Fixed') result.sampleSize = Math.min(Math.max(1, s.fixedSampleSize ?? 1), Math.max(lot, 1));
  else if (s.method === 'Percent') result.sampleSize = Math.min(Math.max(1, Math.ceil((lot * (s.samplePercent ?? 0)) / 100)), Math.max(lot, 1));
  else if (s.method === 'Hundred') result.sampleSize = Math.max(lot, 1);
  else if (s.method === 'Aql') {
    for (const [severity, aql] of [['Critical', s.aqlCritical], ['Major', s.aqlMajor], ['Minor', s.aqlMinor]] as const) {
      if (aql === null || !AQL_VALUES.includes(aql)) continue;
      const p = samplingPlan(Math.max(lot, 1), s.aqlLevel, aql, aqlSeverity ?? (s.aqlTightened ? 'Tightened' : 'Normal'));
      result.plans.push({ severity, aql, codeLetter: p.codeLetter, sampleSize: p.sampleSize, accept: p.accept, reject: p.reject });
    }
    // One sample: the largest major/minor plan; critical is zero-acceptance on that sample.
    const normal = result.plans.filter((p) => p.severity !== 'Critical');
    if (normal.length) {
      const n = Math.max(...normal.map((p) => p.sampleSize));
      for (const p of result.plans) if (p.severity === 'Critical') Object.assign(p, { sampleSize: n, accept: 0, reject: 1 });
    }
    result.sampleSize = result.plans.length ? Math.max(...result.plans.map((p) => p.sampleSize)) : null;
    result.severity = aqlSeverity ?? (s.aqlTightened ? 'Tightened' : 'Normal');
    result.switching = !!aqlSeverity;
  }
  return result;
}

function validateSampling(s: SamplingSettings, publishing: boolean) {
  if (s.method === 'Fixed' && !(s.fixedSampleSize && s.fixedSampleSize > 0 && s.fixedSampleSize <= 100000)) invalid('sampling.fixedSampleSize', 'Sample size must be between 1 and 100,000.');
  if (s.method === 'Percent' && !(s.samplePercent && s.samplePercent > 0 && s.samplePercent <= 100)) invalid('sampling.samplePercent', 'Percent must be above 0 and at most 100.');
  if (s.method === 'Aql') {
    for (const [field, value] of [['aqlCritical', s.aqlCritical], ['aqlMajor', s.aqlMajor], ['aqlMinor', s.aqlMinor]] as const) {
      if (value !== null && !AQL_VALUES.includes(value)) invalid(`sampling.${field}`, 'Choose an AQL value from the ISO 2859-1 table (0.010 to 10).');
    }
    if (publishing && s.aqlCritical === null && s.aqlMajor === null && s.aqlMinor === null) invalid('sampling.aqlMajor', 'Give at least one AQL value.');
  }
}

const shortId = () => newId().slice(-12);
const cleanText = (t: Text | null | undefined): Text => ({ en: (t?.en ?? '').trim(), da: t?.da?.trim() || null, pl: t?.pl?.trim() || null, it: t?.it?.trim() || null });

/** Yes and No, keeping the editor's texts and which answer fails (No by default), like TemplateService.YesNoChoices. */
export function yesNoChoices(given: TemplateChoice[]): TemplateChoice[] {
  const yes = given.find((c) => c.id === 'yes');
  const no = given.find((c) => c.id === 'no');
  const text = (c: TemplateChoice | undefined, fallback: Text) => (c?.text?.en?.trim() ? cleanText(c.text) : fallback);
  return [
    { id: 'yes', text: text(yes, { en: 'Yes', da: 'Ja', pl: 'Tak', it: 'Sì' }), isFail: yes?.isFail ?? false },
    { id: 'no', text: text(no, { en: 'No', da: 'Nej', pl: 'Nie', it: 'No' }), isFail: no?.isFail ?? (!yes || !yes.isFail) },
  ];
}

const RESULT_RULES: ResultRule[] = ['Defects', 'Score', 'Both'];

function clean(db: MockDb, input: TemplateInput, publishing: boolean): TemplateContent {
  if (!input.name?.trim()) invalid('name', 'Name is required.');
  if (input.inspectionTypeIds.some((id) => !db.inspectionTypes.some((t) => t.id === id))) invalid('inspectionTypeIds', 'Unknown inspection type.');
  if (input.productTypeIds.some((id) => !db.productTypes.some((t) => t.id === id))) invalid('productTypeIds', 'Unknown product type.');
  if (publishing && input.inspectionTypeIds.length === 0) invalid('inspectionTypeIds', 'Choose at least one inspection type.');
  validateSampling(input.sampling, publishing);
  const sections = input.content?.sections ?? [];
  if (publishing && !sections.some((s) => s.items.length > 0)) invalid('content', 'Add at least one item before publishing.');
  const scoring = input.content?.scoring ?? { rule: 'Defects', passPercent: null };
  if (!RESULT_RULES.includes(scoring.rule)) invalid('content.scoring.rule', 'Choose how the result is decided.');
  const scored = usesScore(scoring.rule);
  if (scored && !(scoring.passPercent !== null && scoring.passPercent >= 0 && scoring.passPercent <= 100)) invalid('content.scoring.passPercent', 'Give the pass mark in percent (0 to 100).');
  const used = new Set<string>();
  const positions: { field: string; section: number; order: number; item: TemplateItem }[] = [];
  const content: TemplateContent = {
    scoring: { rule: scoring.rule, passPercent: scored ? scoring.passPercent : null },
    sections: sections.map((s, si) => {
      if (!s.title?.en?.trim()) invalid(`content.sections.${si}.title.en`, 'Section title (English) is required.');
      const weight = s.weight ?? 1;
      if (!(weight >= 0 && weight <= 100)) invalid(`content.sections.${si}.weight`, 'Section weight must be between 0 and 100.');
      return {
        id: s.id || shortId(),
        title: cleanText(s.title),
        weight,
        items: s.items.map((item, ii): TemplateItem => {
          const f = `content.sections.${si}.items.${ii}`;
          const type = item.type;
          if (type === 'Photo') invalid(`${f}.type`, 'Photo is no longer an answer type. Every item can take photos; tick "Photo required" or use an information item.');
          if (!ITEM_TYPES.includes(type)) invalid(`${f}.type`, 'Unknown answer type.');
          if (!item.text?.en?.trim()) invalid(`${f}.text.en`, 'Question (English) is required.');
          if (!SEVERITIES.includes(item.severity)) invalid(`${f}.severity`, 'Severity must be Critical, Major or Minor.');
          const points = item.points ?? 1;
          if (!(points >= 0 && points <= 1000)) invalid(`${f}.points`, 'Points must be between 0 and 1000.');
          const specKey = type === 'Measurement' && item.specKey?.trim() ? item.specKey.trim().toUpperCase() : null;
          if (type === 'Measurement') {
            if (!specKey && item.min === null && item.max === null) invalid(`${f}.min`, "Give a lower or an upper limit, or take the limits from the product type's specification.");
            if (specKey && specKey.length > 32) invalid(`${f}.specKey`, 'The characteristic key can be at most 32 characters.');
          }
          const limited = type === 'Measurement' || type === 'Number' || type === 'Counter';
          if (limited && item.min !== null && item.max !== null && item.min > item.max) invalid(`${f}.max`, 'The upper limit must be at least the lower limit.');
          let scaleMin: number | null = null;
          let scaleMax: number | null = null;
          let step: number | null = null;
          let threshold: number | null = null;
          if (isGraded(type)) {
            if (type === 'Rating') {
              scaleMin = 1;
              scaleMax = item.scaleMax ?? 5;
              if (!(scaleMax >= 3 && scaleMax <= 10)) invalid(`${f}.scaleMax`, 'A rating has 3 to 10 stars.');
            } else if (type === 'Scale') {
              scaleMin = item.scaleMin ?? 1;
              scaleMax = item.scaleMax ?? 10;
              if (!(scaleMin >= 0 && scaleMin <= 1)) invalid(`${f}.scaleMin`, 'A scale starts at 0 or 1.');
              if (!(scaleMax > scaleMin && scaleMax - scaleMin <= 10)) invalid(`${f}.scaleMax`, 'A scale has 2 to 11 buttons (e.g. 1 to 10).');
            } else {
              scaleMin = item.scaleMin ?? 0;
              scaleMax = item.scaleMax ?? 10;
              step = item.step ?? 1;
              if (!(scaleMax > scaleMin && scaleMin >= -1000 && scaleMax <= 1000)) invalid(`${f}.scaleMax`, 'The slider needs a start below its end (between -1000 and 1000).');
              const n = (scaleMax - scaleMin) / step;
              if (!(step > 0 && n <= 100 && Math.abs(n - Math.round(n)) < 1e-9)) invalid(`${f}.step`, 'The step must divide the range into at most 100 steps.');
            }
            threshold = item.passThreshold ?? null;
            if (threshold !== null && (threshold < scaleMin || threshold > scaleMax)) invalid(`${f}.passThreshold`, 'The pass mark must be within the range.');
          }
          const choosing = type === 'SingleChoice' || type === 'MultiChoice';
          if (choosing && item.choices.length < 2) invalid(`${f}.choices`, 'Give at least two choices.');
          if (choosing && item.choices.length > 30) invalid(`${f}.choices`, 'Give at most 30 choices.');
          if (choosing && item.choices.some((c) => !c.text.en.trim())) invalid(`${f}.choices`, 'Every choice needs an English text.');
          let id = item.id || shortId();
          if (used.has(id)) id = shortId();
          used.add(id);
          const graded = type === 'Scale' || type === 'Slider';
          const cleanItem: TemplateItem = {
            id,
            type,
            text: cleanText(item.text),
            help: item.help?.en?.trim() ? cleanText(item.help) : null,
            required: type !== 'Info' && item.required,
            photoOnFail: type !== 'Info' && item.photoOnFail,
            photoRequired: !!item.photoRequired,
            severity: item.severity,
            nominal: type === 'Measurement' ? item.nominal : null,
            min: limited ? item.min : null,
            max: limited ? item.max : null,
            unit: limited ? (item.unit ?? '').trim().slice(0, 16) : null,
            specKey,
            scaleMin,
            scaleMax,
            step,
            passThreshold: threshold,
            lowLabel: graded && item.lowLabel?.en?.trim() ? cleanText(item.lowLabel) : null,
            highLabel: graded && item.highLabel?.en?.trim() ? cleanText(item.highLabel) : null,
            choices: choosing ? item.choices.map((c) => ({ id: c.id || shortId(), text: cleanText(c.text), isFail: c.isFail })) : type === 'YesNo' ? yesNoChoices(item.choices ?? []) : [],
            points: isScored(type) ? points : 0,
            rules: item.rules ?? [],
            howToCheck: item.howToCheck?.documentId ? { documentId: item.howToCheck.documentId, page: item.howToCheck.page } : null,
          };
          if (cleanItem.howToCheck) {
            const how = cleanItem.howToCheck;
            if (!(Number.isInteger(how.page) && how.page >= 1 && how.page <= 999)) invalid(`${f}.howToCheck`, 'Give a page between 1 and 999.');
            if (!db.docs.documents.some((d) => d.id === how.documentId && !d.retiredAt)) invalid(`${f}.howToCheck`, 'The instruction document was not found or is retired.');
          }
          positions.push({ field: f, section: si, order: positions.length, item: cleanItem });
          return cleanItem;
        }),
      };
    }),
  };
  cleanRules(db, content, positions);
  return content;
}

/** Checks and cleans the rules (TemplateService.ValidateRules): rules point forward and do something. */
function cleanRules(db: MockDb, content: TemplateContent, items: { field: string; section: number; order: number; item: TemplateItem }[]) {
  const position = new Map<string, number>();
  items.forEach((x) => position.has(x.item.id) || position.set(x.item.id, x.order));
  const sectionIndex = new Map<string, number>();
  content.sections.forEach((s, n) => sectionIndex.has(s.id) || sectionIndex.set(s.id, n));
  for (const { field, section, order, item } of items) {
    const given = item.rules ?? [];
    if (given.length > 10) invalid(`${field}.rules`, 'An item can have at most 10 rules.');
    item.rules = given.map((r, n): ItemRule => {
      const f = `${field}.rules.${n}`;
      const when = r.when;
      const fits = when === 'Fail' || when === 'Pass' || when === 'NotApplicable' ? isScored(item.type) : when === 'Choice' ? isChoice(item.type) : when === 'Below' || when === 'Above' || when === 'Outside' ? isNumeric(item.type) : false;
      if (!fits) invalid(`${f}.when`, "This condition does not fit the item's answer type.");
      const choiceIds = [...new Set(r.choiceIds ?? [])];
      if (when === 'Choice' && !(choiceIds.length > 0 && choiceIds.every((c) => item.choices.some((x) => x.id === c)))) invalid(`${f}.choiceIds`, 'Choose the answers that start the rule.');
      if ((when === 'Below' || when === 'Above') && (r.value === null || r.value === undefined)) invalid(`${f}.value`, 'Give the value to compare with.');
      if (when === 'Outside') {
        if (r.min === null && r.max === null) invalid(`${f}.min`, 'Give the range the answer should stay in.');
        if (r.min !== null && r.max !== null && r.min > r.max) invalid(`${f}.max`, 'The upper value must be at least the lower value.');
      }
      const show = [...new Set(r.showItemIds ?? [])];
      const skip = [...new Set(r.skipSectionIds ?? [])];
      const users = [...new Set(r.notifyUserIds ?? [])];
      const roles = [...new Set(r.notifyRoles ?? [])];
      if (!show.every((id) => (position.get(id) ?? -1) > order)) invalid(`${f}.showItemIds`, 'Follow-up questions must come after the question with the rule.');
      if (!skip.every((id) => (sectionIndex.get(id) ?? -1) > section)) invalid(`${f}.skipSectionIds`, 'Only later sections can be skipped.');
      if (!users.every((id) => db.users.some((u) => u.id === id && u.active && !u.isExternal))) invalid(`${f}.notifyUserIds`, 'Choose active DAFA users to notify.');
      if (users.length > 20) invalid(`${f}.notifyUserIds`, 'Notify at most 20 users.');
      if (!roles.every((x) => (RULE_ROLES as readonly string[]).includes(x))) invalid(`${f}.notifyRoles`, 'Unknown role.');
      if (show.length + skip.length + users.length + roles.length === 0 && !r.requirePhoto && !r.requireComment) invalid(f, 'Choose what the rule does.');
      return {
        id: r.id || shortId(),
        when,
        choiceIds: when === 'Choice' ? choiceIds : [],
        value: when === 'Below' || when === 'Above' ? r.value : null,
        min: when === 'Outside' ? r.min : null,
        max: when === 'Outside' ? r.max : null,
        showItemIds: show,
        requirePhoto: !!r.requirePhoto,
        requireComment: !!r.requireComment,
        notifyUserIds: users,
        notifyRoles: roles,
        skipSectionIds: skip,
      };
    });
  }
}

function summary(t: Template): TemplateSummary {
  const { content, sampling, ...rest } = t;
  return { ...rest, sampling: sampling.method, itemCount: content.sections.reduce((n, s) => n + s.items.length, 0) };
}

function normalizeSampling(s: SamplingSettings): SamplingSettings {
  const aql = s.method === 'Aql';
  return {
    method: s.method,
    fixedSampleSize: s.method === 'Fixed' ? s.fixedSampleSize : null,
    samplePercent: s.method === 'Percent' ? s.samplePercent : null,
    aqlLevel: aql ? s.aqlLevel : 'II',
    aqlTightened: aql && s.aqlTightened,
    aqlCritical: aql ? s.aqlCritical : null,
    aqlMajor: aql ? s.aqlMajor : null,
    aqlMinor: aql ? s.aqlMinor : null,
  };
}

type TemplatesApi = Pick<
  Api,
  'getTemplates' | 'getTemplate' | 'matchTemplates' | 'previewSampling' | 'createTemplate' | 'updateTemplate' | 'publishTemplate' | 'newTemplateVersion' | 'copyTemplate' | 'retireTemplate' | 'deleteTemplate' | 'deleteTemplateFamily'
>;

export function templatesApi(ctx: MockContext): TemplatesApi {
  const { db } = ctx;
  const reader = () => {
    const u = ctx.user();
    if (u.isExternal) fail(403, 'Forbidden', 'Checklists are internal.');
    return u;
  };
  const isAdmin = () => reader().roles.includes('Admin');
  const admin = () => ctx.requireRole('Admin');
  const find = (id: Id) => db.templates.find((t) => t.id === id) ?? fail(404, 'Not found', 'The checklist was not found.');
  const conflict = (detail: string): never => fail(409, 'Conflict', detail);
  const visible = () => (isAdmin() ? db.templates : db.templates.filter((t) => t.status === 'Published'));

  return {
    getTemplates: async () => {
      const admin = isAdmin();
      const used = (familyId: Id) => db.inspections.filter((i) => db.templates.find((t) => t.id === i.templateId)?.familyId === familyId).length;
      return [...visible()]
        .sort((a, b) => a.name.localeCompare(b.name) || b.version - a.version)
        .map((t) => (admin ? { ...summary(t), inspectionCount: used(t.familyId) } : summary(t)));
    },
    getTemplate: async (id) => visible().find((t) => t.id === id) ?? fail(404, 'Not found', 'The checklist was not found.'),
    matchTemplates: async (inspectionTypeId, productTypeCode) => {
      reader();
      const pid = productTypeCode ? db.productTypes.find((p) => p.code === productTypeCode.trim().toUpperCase())?.id : undefined;
      return db.templates
        .filter((t) => t.status === 'Published' && t.inspectionTypeIds.includes(inspectionTypeId))
        .filter((t) => t.productTypeIds.length === 0 || (!!pid && t.productTypeIds.includes(pid)))
        .sort((a, b) => (a.productTypeIds.length === 0 ? 1 : 0) - (b.productTypeIds.length === 0 ? 1 : 0) || a.name.localeCompare(b.name))
        .map(summary);
    },
    previewSampling: async (lotSize, sampling) => {
      reader();
      if (!(lotSize > 0 && lotSize <= 100_000_000)) invalid('lotSize', 'Lot size must be between 1 and 100,000,000.');
      validateSampling(sampling, false);
      return computeSampling(sampling, lotSize);
    },
    createTemplate: async (input) => {
      admin();
      const content = clean(db, input, false);
      const t: Template = {
        id: newId(),
        familyId: newId(),
        version: 1,
        status: 'Draft',
        name: input.name.trim(),
        description: input.description?.trim() || null,
        inspectionTypeIds: [...new Set(input.inspectionTypeIds)],
        productTypeIds: [...new Set(input.productTypeIds)],
        sampling: normalizeSampling(input.sampling),
        content,
        createdAt: nowIso(),
        publishedAt: null,
        publishedByName: null,
      };
      db.templates.push(t);
      ctx.audit('Template', t.id, 'Created', `Checklist '${t.name}' created.`);
      return t;
    },
    updateTemplate: async (id, input) => {
      admin();
      const t = find(id);
      if (t.status !== 'Draft') conflict('Only a draft can be changed. Start a new version to change a published checklist.');
      const content = clean(db, input, false);
      Object.assign(t, {
        name: input.name.trim(),
        description: input.description?.trim() || null,
        inspectionTypeIds: [...new Set(input.inspectionTypeIds)],
        productTypeIds: [...new Set(input.productTypeIds)],
        sampling: normalizeSampling(input.sampling),
        content,
      });
      ctx.audit('Template', t.id, 'Updated', `Checklist '${t.name}' v${t.version} draft saved.`);
      return t;
    },
    publishTemplate: async (id) => {
      const u = admin();
      const t = find(id);
      if (t.status !== 'Draft') conflict('Only a draft can be published.');
      clean(db, { ...t }, true);
      for (const p of db.templates) if (p.familyId === t.familyId && p.status === 'Published') p.status = 'Retired';
      t.status = 'Published';
      t.publishedAt = nowIso();
      t.publishedByName = u.name;
      ctx.audit('Template', t.id, 'Published', `Checklist '${t.name}' v${t.version} published.`);
      return t;
    },
    newTemplateVersion: async (id) => {
      admin();
      const source = find(id);
      const family = db.templates.filter((t) => t.familyId === source.familyId);
      if (family.some((t) => t.status === 'Draft')) conflict('This checklist already has a draft. Open the draft instead.');
      const draft: Template = { ...structuredClone(source), id: newId(), version: Math.max(...family.map((t) => t.version)) + 1, status: 'Draft', createdAt: nowIso(), publishedAt: null, publishedByName: null };
      db.templates.push(draft);
      return draft;
    },
    copyTemplate: async (id) => {
      admin();
      const source = find(id);
      const copy: Template = { ...structuredClone(source), id: newId(), familyId: newId(), version: 1, status: 'Draft', name: `Copy of ${source.name}`.slice(0, 200), createdAt: nowIso(), publishedAt: null, publishedByName: null };
      db.templates.push(copy);
      return copy;
    },
    retireTemplate: async (id) => {
      admin();
      const t = find(id);
      if (t.status !== 'Published') conflict('Only a published checklist can be retired.');
      t.status = 'Retired';
      ctx.audit('Template', t.id, 'Retired', `Checklist '${t.name}' v${t.version} retired.`);
      return t;
    },
    deleteTemplate: async (id) => {
      admin();
      const t = find(id);
      if (t.status !== 'Draft') conflict('Only a draft can be deleted. Retire a published checklist instead.');
      db.templates = db.templates.filter((x) => x.id !== id);
    },
    deleteTemplateFamily: async (id) => {
      admin();
      const t = find(id);
      const used = db.inspections.filter((i) => db.templates.find((x) => x.id === i.templateId)?.familyId === t.familyId).length;
      if (used > 0) conflict(`This checklist was used by ${used === 1 ? '1 inspection' : `${used} inspections`}, so it cannot be deleted. Retire it instead.`);
      const versions = db.templates.filter((x) => x.familyId === t.familyId).length;
      db.templates = db.templates.filter((x) => x.familyId !== t.familyId);
      ctx.audit('Template', t.id, 'Deleted', `Checklist '${t.name}' deleted with ${versions === 1 ? 'its only version' : `all ${versions} versions`} (never used by an inspection).`);
    },
  };
}

// ----- Demo checklists (same as the .NET demo seed) -----

const tx = (en: string, da: string, pl: string, it: string): Text => ({ en, da, pl, it });
function item(id: string, type: TemplateItem['type'], text: Text, extra: Partial<TemplateItem> = {}): TemplateItem {
  return { id, type, text, help: null, required: true, photoOnFail: false, severity: 'Major', nominal: null, min: null, max: null, unit: null, choices: [], ...extra };
}

export function seedTemplates(adminName: string): Template[] {
  const incoming: TemplateContent = {
    sections: [
      {
        id: 'docs',
        title: tx('Documents and labels', 'Dokumenter og etiketter', 'Dokumenty i etykiety', 'Documenti ed etichette'),
        items: [
          item('coa', 'PassFail', tx('Certificate of analysis received and matches the order', 'Analysecertifikat modtaget og svarer til ordren', 'Otrzymano świadectwo analizy zgodne z zamówieniem', "Certificato di analisi ricevuto e conforme all'ordine")),
          item('label', 'PassFail', tx('Labels show item number, batch and date', 'Etiketter viser varenummer, batch og dato', 'Etykiety zawierają numer, partię i datę', 'Le etichette riportano codice, lotto e data'), { severity: 'Minor', photoOnFail: true }),
        ],
      },
      {
        id: 'goods',
        title: tx('Goods', 'Varer', 'Towar', 'Merce'),
        items: [
          item('packaging', 'PassFail', tx('Packaging undamaged and dry', 'Emballage ubeskadiget og tør', 'Opakowanie nieuszkodzone i suche', 'Imballo integro e asciutto'), { photoOnFail: true }),
          item('hardness', 'Measurement', tx('Hardness', 'Hårdhed', 'Twardość', 'Durezza'), { nominal: 70, min: 65, max: 75, unit: 'Shore A' }),
          item('qty', 'Number', tx('Quantity received', 'Modtaget antal', 'Ilość przyjęta', 'Quantità ricevuta'), { severity: 'Minor', required: false }),
        ],
      },
    ],
  };
  const final: TemplateContent = {
    sections: [
      {
        id: 'dims',
        title: tx('Dimensions', 'Dimensioner', 'Wymiary', 'Dimensioni'),
        items: [
          item('width', 'Measurement', tx('Width', 'Bredde', 'Szerokość', 'Larghezza'), { nominal: 12, min: 11.7, max: 12.3, unit: 'mm', photoOnFail: true }),
          item('height', 'Measurement', tx('Height', 'Højde', 'Wysokość', 'Altezza'), { nominal: 8, min: 7.8, max: 8.2, unit: 'mm', photoOnFail: true }),
          item('shape', 'PassFail', tx('Profile shape matches the drawing', 'Profilform svarer til tegningen', 'Kształt profilu zgodny z rysunkiem', 'Forma del profilo conforme al disegno'), { severity: 'Critical', photoOnFail: true }),
        ],
      },
      {
        id: 'surface',
        title: tx('Surface and packing', 'Overflade og pakning', 'Powierzchnia i pakowanie', 'Superficie e imballo'),
        items: [
          item('surface', 'SingleChoice', tx('Surface', 'Overflade', 'Powierzchnia', 'Superficie'), {
            severity: 'Minor',
            photoOnFail: true,
            choices: [
              { id: 'ok', text: tx('Smooth, no marks', 'Glat, ingen mærker', 'Gładka, bez śladów', 'Liscia, senza segni'), isFail: false },
              { id: 'minor', text: tx('Small marks within limit sample', 'Små mærker inden for grænseprøve', 'Drobne ślady w granicach wzorca', 'Piccoli segni entro il campione limite'), isFail: false },
              { id: 'nok', text: tx('Scratches, bubbles or contamination', 'Ridser, bobler eller urenheder', 'Rysy, pęcherze lub zanieczyszczenia', 'Graffi, bolle o contaminazione'), isFail: true },
            ],
          }),
          item('pack', 'PassFail', tx('Packed and labelled as specified', 'Pakket og mærket som specificeret', 'Zapakowane i oznaczone zgodnie ze specyfikacją', 'Imballato ed etichettato come specificato'), { severity: 'Minor', photoOnFail: true }),
          item('photo', 'Info', tx('Photo of the packed goods', 'Foto af de pakkede varer', 'Zdjęcie zapakowanego towaru', 'Foto della merce imballata'), { severity: 'Minor', required: false, points: 0 }),
          item('sign', 'Signature', tx('Inspector signature', 'Inspektørens underskrift', 'Podpis kontrolera', 'Firma del controllore'), { severity: 'Minor' }),
        ],
      },
    ],
  };
  const inLine: TemplateContent = {
    sections: [
      {
        id: 'check',
        title: tx('Line check', 'Linjekontrol', 'Kontrola linii', 'Controllo linea'),
        items: [
          item('setup', 'PassFail', tx('Machine set-up sheet followed', 'Opstillingsark fulgt', 'Przestrzegano karty ustawień', 'Scheda di attrezzaggio rispettata')),
          item('temp', 'Measurement', tx('Vulcanisation temperature', 'Vulkaniseringstemperatur', 'Temperatura wulkanizacji', 'Temperatura di vulcanizzazione'), { nominal: 200, min: 190, max: 210, unit: '°C' }),
          item('note', 'Text', tx('Remarks', 'Bemærkninger', 'Uwagi', 'Note'), { severity: 'Minor', required: false }),
        ],
      },
    ],
  };
  const outgoing = outgoingShowcase();
  const aql: SamplingSettings = { method: 'Aql', fixedSampleSize: null, samplePercent: null, aqlLevel: 'II', aqlTightened: false, aqlCritical: 0.065, aqlMajor: 2.5, aqlMinor: 4.0 };
  const make = (name: string, typeId: Id, productTypeIds: Id[], sampling: SamplingSettings, content: TemplateContent): Template => ({
    id: newId(),
    familyId: newId(),
    version: 1,
    status: 'Published',
    name,
    description: null,
    inspectionTypeIds: [typeId],
    productTypeIds,
    sampling,
    content: normalizeContent(structuredClone(content)),
    createdAt: nowIso(),
    publishedAt: nowIso(),
    publishedByName: adminName,
  });
  return [
    make('Incoming goods – raw materials', TYPE_IDS.Incoming, [], aql, incoming),
    make('Final inspection – extruded profiles', TYPE_IDS.Final, [PRODUCT_TYPE_IDS.PROFILE], aql, final),
    make('Final inspection – general', TYPE_IDS.Final, [], aql, final),
    make('In-line check', TYPE_IDS.InLine, [], { ...aql, method: 'Fixed', fixedSampleSize: 5, aqlCritical: null, aqlMajor: null, aqlMinor: null }, inLine),
    make('Outgoing delivery – visual and packing audit', TYPE_IDS.Outgoing, [], { ...aql, method: 'Fixed', fixedSampleSize: 5, aqlCritical: null, aqlMajor: null, aqlMinor: null }, outgoing),
  ];
}

const rule = (id: string, extra: Partial<ItemRule>): ItemRule => ({ id, when: 'Fail', choiceIds: [], value: null, min: null, max: null, showItemIds: [], requirePhoto: false, requireComment: false, notifyUserIds: [], notifyRoles: [], skipSectionIds: [], ...extra });

/**
 * Release 4 showcase (TemplateSeed.OutgoingShowcase): the new answer types, conditional rules,
 * weighted scoring with a pass mark, and measurements bound to the product type's specification.
 */
export function outgoingShowcase(): TemplateContent {
  const yes = tx('Yes', 'Ja', 'Tak', 'Sì');
  const no = tx('No', 'Nej', 'Nie', 'No');
  return {
    scoring: { rule: 'Both', passPercent: 80 },
    sections: [
      {
        id: 'delivery',
        title: tx('Delivery', 'Levering', 'Dostawa', 'Consegna'),
        weight: 1,
        items: [
          item('complete', 'YesNo', tx('Is the delivery complete according to the packing list?', 'Er leveringen komplet i henhold til pakkelisten?', 'Czy dostawa jest kompletna zgodnie z listą pakowania?', 'La consegna è completa secondo la packing list?'), {
            choices: [
              { id: 'yes', text: yes, isFail: false },
              { id: 'no', text: no, isFail: true },
            ],
            rules: [rule('r-missing', { when: 'Choice', choiceIds: ['no'], showItemIds: ['missing'], requirePhoto: true, notifyRoles: ['QcManager'] })],
          }),
          item('missing', 'Text', tx('Which items or quantities are missing?', 'Hvilke varer eller mængder mangler?', 'Jakich pozycji lub ilości brakuje?', 'Quali articoli o quantità mancano?'), { severity: 'Minor', points: 0 }),
          item('pallets', 'Counter', tx('Number of pallets', 'Antal paller', 'Liczba palet', 'Numero di pallet'), { severity: 'Minor', min: 1, max: 40, unit: 'pal.' }),
          item('proddate', 'Date', tx('Production date on the label', 'Produktionsdato på etiketten', 'Data produkcji na etykiecie', "Data di produzione sull'etichetta"), { severity: 'Minor', points: 0 }),
          item('pickup', 'YesNo', tx('Does the customer collect the goods themselves?', 'Henter kunden selv varerne?', 'Czy klient odbiera towar sam?', 'Il cliente ritira la merce da sé?'), {
            severity: 'Minor',
            points: 0,
            choices: [
              { id: 'yes', text: yes, isFail: false },
              { id: 'no', text: no, isFail: false },
            ],
            rules: [rule('r-pickup', { when: 'Choice', choiceIds: ['yes'], skipSectionIds: ['transport'] })],
          }),
        ],
      },
      {
        id: 'appearance',
        title: tx('Appearance', 'Udseende', 'Wygląd', 'Aspetto'),
        weight: 2,
        items: [
          item('overall', 'Rating', tx('Overall appearance', 'Samlet udseende', 'Ogólny wygląd', 'Aspetto generale'), { scaleMin: 1, scaleMax: 5, passThreshold: 3, rules: [rule('r-overall', { when: 'Below', value: 3, showItemIds: ['seen'], requireComment: true })] }),
          item('seen', 'MultiChoice', tx('What did you see?', 'Hvad så du?', 'Co zauważono?', 'Cosa hai notato?'), {
            severity: 'Minor',
            points: 0,
            choices: [
              { id: 'scratch', text: tx('Scratches', 'Ridser', 'Rysy', 'Graffi'), isFail: false },
              { id: 'dent', text: tx('Dents or deformation', 'Buler eller deformation', 'Wgniecenia lub odkształcenia', 'Ammaccature o deformazioni'), isFail: false },
              { id: 'dirt', text: tx('Dirt or dust', 'Snavs eller støv', 'Brud lub kurz', 'Sporco o polvere'), isFail: false },
              { id: 'colour', text: tx('Colour deviation', 'Farveafvigelse', 'Odchylenie koloru', 'Differenza di colore'), isFail: false },
            ],
          }),
          item('clean', 'Slider', tx('Cleanliness of the goods', 'Varernes renhed', 'Czystość towaru', 'Pulizia della merce'), { severity: 'Minor', scaleMin: 0, scaleMax: 10, step: 1, passThreshold: 6, lowLabel: tx('Dirty', 'Snavset', 'Brudny', 'Sporco'), highLabel: tx('Clean', 'Ren', 'Czysty', 'Pulito') }),
          item('labels', 'Scale', tx('Print quality of the labels', 'Etiketternes printkvalitet', 'Jakość nadruku etykiet', 'Qualità di stampa delle etichette'), { severity: 'Minor', scaleMin: 1, scaleMax: 10, passThreshold: 6, lowLabel: tx('Unreadable', 'Ulæselig', 'Nieczytelna', 'Illeggibile'), highLabel: tx('Perfect', 'Perfekt', 'Doskonała', 'Perfetta') }),
        ],
      },
      {
        id: 'dims',
        title: tx('Dimensions', 'Dimensioner', 'Wymiary', 'Dimensioni'),
        weight: 2,
        items: [
          item('width', 'Measurement', tx('Width', 'Bredde', 'Szerokość', 'Larghezza'), { specKey: 'WIDTH', photoOnFail: true, nominal: 12, min: 11.7, max: 12.3, unit: 'mm' }),
          item('wall', 'Measurement', tx('Wall thickness', 'Godstykkelse', 'Grubość ścianki', 'Spessore della parete'), { specKey: 'WALL', photoOnFail: true, nominal: 2, min: 1.8, max: 2.2, unit: 'mm' }),
        ],
      },
      {
        id: 'transport',
        title: tx('Transport', 'Transport', 'Transport', 'Trasporto'),
        weight: 1,
        items: [
          item('truck', 'PassFail', tx('Truck clean, dry and without odour', 'Lastbil ren, tør og uden lugt', 'Ciężarówka czysta, sucha i bez zapachu', 'Camion pulito, asciutto e senza odori')),
          item('loadtime', 'Time', tx('Loading started at', 'Læsning startede kl.', 'Załadunek rozpoczęto o', 'Carico iniziato alle'), { severity: 'Minor', required: false, points: 0 }),
        ],
      },
      {
        id: 'docs',
        title: tx('Documentation', 'Dokumentation', 'Dokumentacja', 'Documentazione'),
        weight: 0,
        items: [
          item('overview', 'Info', tx('Overview photo of the loaded goods', 'Oversigtsfoto af de læssede varer', 'Zdjęcie poglądowe załadowanego towaru', "Foto d'insieme della merce caricata"), {
            severity: 'Minor',
            required: false,
            photoRequired: true,
            points: 0,
            help: tx('Take it from the back of the truck when loading is finished.', 'Tag det fra lastbilens bagende, når læsningen er færdig.', 'Zrób je od tyłu ciężarówki po zakończeniu załadunku.', "Scattala dal retro del camion a carico finito."),
          }),
        ],
      },
    ],
  };
}
