import type { ItemType, TemplateInput, TemplateStatus } from '../../api/types';

export const STATUS_TONE: Record<TemplateStatus, 'green' | 'amber' | 'gray'> = { Published: 'green', Draft: 'amber', Retired: 'gray' };
export const SAMPLING_LABEL: Record<string, string> = { None: 'No sampling', Fixed: 'Fixed sample', Percent: 'Percent of lot', Hundred: '100 %', Aql: 'AQL (ISO 2859-1)' };

export const ITEM_TYPE_LABEL: Record<ItemType, string> = {
  PassFail: 'Pass / fail',
  Measurement: 'Measurement (limits)',
  Number: 'Number',
  Text: 'Text',
  SingleChoice: 'Single choice',
  MultiChoice: 'Multiple choice',
  Photo: 'Photo',
  Signature: 'Signature',
};

export const emptyTemplate = (): TemplateInput => ({
  name: '',
  description: null,
  inspectionTypeIds: [],
  productTypeIds: [],
  sampling: { method: 'Aql', fixedSampleSize: null, samplePercent: null, aqlLevel: 'II', aqlTightened: false, aqlCritical: null, aqlMajor: 2.5, aqlMinor: 4 },
  content: { sections: [] },
});
