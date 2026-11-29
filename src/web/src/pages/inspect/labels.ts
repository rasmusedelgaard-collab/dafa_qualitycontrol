import type { InspectionResult, InspectionStatus } from '../../api/types';
import type { Tone } from '../../lib/format';

export const STATUS_TONE: Record<InspectionStatus, Tone> = {
  Draft: 'gray',
  InProgress: 'blue',
  Submitted: 'amber',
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
