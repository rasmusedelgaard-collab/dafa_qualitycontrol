import type { ItemType, TemplateInput, TemplateStatus } from '../../api/types';

export const STATUS_TONE: Record<TemplateStatus, 'green' | 'amber' | 'gray'> = { Published: 'green', Draft: 'amber', Retired: 'gray' };
export const SAMPLING_LABEL: Record<string, string> = { None: 'No sampling', Fixed: 'Fixed sample', Percent: 'Percent of lot', Hundred: '100 %', Aql: 'AQL (ISO 2859-1)' };

export const ITEM_TYPE_LABEL: Record<ItemType, string> = {
  PassFail: 'Pass / fail',
  YesNo: 'Yes / no / N.A.',
  Measurement: 'Measurement (limits)',
  Number: 'Number',
  Counter: 'Counter',
  Rating: 'Star rating',
  Scale: 'Number scale',
  Slider: 'Colour slider',
  Text: 'Text',
  Date: 'Date',
  Time: 'Time',
  SingleChoice: 'Single choice',
  MultiChoice: 'Multiple choice',
  Signature: 'Signature',
  Info: 'Information / photo documentation',
  // Before Release 4 only; such items are shown as information items.
  Photo: 'Photo (old)',
};

export const emptyTemplate = (): TemplateInput => ({
  name: '',
  description: null,
  inspectionTypeIds: [],
  productTypeIds: [],
  sampling: { method: 'Aql', fixedSampleSize: null, samplePercent: null, aqlLevel: 'II', aqlTightened: false, aqlCritical: null, aqlMajor: 2.5, aqlMinor: 4 },
  content: { sections: [], scoring: { rule: 'Defects', passPercent: null } },
});
