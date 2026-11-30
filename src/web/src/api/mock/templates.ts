// Checklist template endpoints of the mock: same rules as TemplateService (drafts, publish retires
// the previous version, one draft per family, admin-only changes, ISO 2859-1 sampling).
import type { Api } from '../api';
import type { Id, SamplingResult, SamplingSettings, Severity, Template, TemplateContent, TemplateInput, TemplateItem, TemplateSummary, Text } from '../types';
import { AQL_VALUES, samplingPlan } from '../../lib/aql';
import { newId, nowIso, type MockDb } from './db';
import { fail, invalid, type MockContext } from './mockApi';
import { PRODUCT_TYPE_IDS, TYPE_IDS } from './seedReference';

const SEVERITIES: Severity[] = ['Critical', 'Major', 'Minor'];

export function computeSampling(s: SamplingSettings, lotSize: number): SamplingResult {
  const lot = Math.max(0, lotSize);
  const result: SamplingResult = { method: s.method, lotSize: lot, sampleSize: null, plans: [] };
  if (s.method === 'Fixed') result.sampleSize = Math.min(Math.max(1, s.fixedSampleSize ?? 1), Math.max(lot, 1));
  else if (s.method === 'Percent') result.sampleSize = Math.min(Math.max(1, Math.ceil((lot * (s.samplePercent ?? 0)) / 100)), Math.max(lot, 1));
  else if (s.method === 'Hundred') result.sampleSize = Math.max(lot, 1);
  else if (s.method === 'Aql') {
    for (const [severity, aql] of [['Critical', s.aqlCritical], ['Major', s.aqlMajor], ['Minor', s.aqlMinor]] as const) {
      if (aql === null || !AQL_VALUES.includes(aql)) continue;
      const p = samplingPlan(Math.max(lot, 1), s.aqlLevel, aql, s.aqlTightened);
      result.plans.push({ severity, aql, codeLetter: p.codeLetter, sampleSize: p.sampleSize, accept: p.accept, reject: p.reject });
    }
    // One sample: the largest major/minor plan; critical is zero-acceptance on that sample.
    const normal = result.plans.filter((p) => p.severity !== 'Critical');
    if (normal.length) {
      const n = Math.max(...normal.map((p) => p.sampleSize));
      for (const p of result.plans) if (p.severity === 'Critical') Object.assign(p, { sampleSize: n, accept: 0, reject: 1 });
    }
    result.sampleSize = result.plans.length ? Math.max(...result.plans.map((p) => p.sampleSize)) : null;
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

function clean(db: MockDb, input: TemplateInput, publishing: boolean): TemplateContent {
  if (!input.name?.trim()) invalid('name', 'Name is required.');
  if (input.inspectionTypeIds.some((id) => !db.inspectionTypes.some((t) => t.id === id))) invalid('inspectionTypeIds', 'Unknown inspection type.');
  if (input.productTypeIds.some((id) => !db.productTypes.some((t) => t.id === id))) invalid('productTypeIds', 'Unknown product type.');
  if (publishing && input.inspectionTypeIds.length === 0) invalid('inspectionTypeIds', 'Choose at least one inspection type.');
  validateSampling(input.sampling, publishing);
  const sections = input.content?.sections ?? [];
  if (publishing && !sections.some((s) => s.items.length > 0)) invalid('content', 'Add at least one item before publishing.');
  return {
    sections: sections.map((s, si) => {
      if (!s.title?.en?.trim()) invalid(`content.sections.${si}.title.en`, 'Section title (English) is required.');
      return {
        id: s.id || shortId(),
        title: cleanText(s.title),
        items: s.items.map((item, ii): TemplateItem => {
          const f = `content.sections.${si}.items.${ii}`;
          if (!item.text?.en?.trim()) invalid(`${f}.text.en`, 'Question (English) is required.');
          if (!SEVERITIES.includes(item.severity)) invalid(`${f}.severity`, 'Severity must be Critical, Major or Minor.');
          const measured = item.type === 'Measurement' || item.type === 'Number';
          if (item.type === 'Measurement') {
            if (item.min === null && item.max === null) invalid(`${f}.min`, 'Give a lower or an upper limit.');
            if (item.min !== null && item.max !== null && item.min > item.max) invalid(`${f}.max`, 'The upper limit must be at least the lower limit.');
          }
          const choosing = item.type === 'SingleChoice' || item.type === 'MultiChoice';
          if (choosing && item.choices.length < 2) invalid(`${f}.choices`, 'Give at least two choices.');
          if (choosing && item.choices.some((c) => !c.text.en.trim())) invalid(`${f}.choices`, 'Every choice needs an English text.');
          return {
            id: item.id || shortId(),
            type: item.type,
            text: cleanText(item.text),
            help: item.help?.en?.trim() ? cleanText(item.help) : null,
            required: item.required,
            photoOnFail: item.photoOnFail,
            severity: item.severity,
            nominal: item.type === 'Measurement' ? item.nominal : null,
            min: measured ? item.min : null,
            max: measured ? item.max : null,
            unit: measured ? (item.unit ?? '').trim().slice(0, 16) : null,
            choices: choosing ? item.choices.map((c) => ({ id: c.id || shortId(), text: cleanText(c.text), isFail: c.isFail })) : [],
          };
        }),
      };
    }),
  };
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
          item('photo', 'Photo', tx('Photo of the packed goods', 'Foto af de pakkede varer', 'Zdjęcie zapakowanego towaru', 'Foto della merce imballata'), { severity: 'Minor', required: false }),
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
    content: structuredClone(content),
    createdAt: nowIso(),
    publishedAt: nowIso(),
    publishedByName: adminName,
  });
  return [
    make('Incoming goods – raw materials', TYPE_IDS.Incoming, [], aql, incoming),
    make('Final inspection – extruded profiles', TYPE_IDS.Final, [PRODUCT_TYPE_IDS.PROFILE], aql, final),
    make('Final inspection – general', TYPE_IDS.Final, [], aql, final),
    make('In-line check', TYPE_IDS.InLine, [], { ...aql, method: 'Fixed', fixedSampleSize: 5, aqlCritical: null, aqlMajor: null, aqlMinor: null }, inLine),
  ];
}
