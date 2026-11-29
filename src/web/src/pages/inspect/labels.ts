import type { Defect, InspectionResult, InspectionStatus, Severity } from '../../api/types';
import type { Tone } from '../../lib/format';
import { useLookups } from '../../app/context';
import { useText } from '../../i18n';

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
