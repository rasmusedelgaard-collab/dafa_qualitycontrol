import { useT } from '../i18n';
import { Icon } from './Icon';

export interface ClearFiltersProps {
  /** Any filter differs from its default. Nothing is shown otherwise. */
  active: boolean;
  /** Puts every filter back to its default (the period too, where there is one). */
  onClear: () => void;
  /** Defaults to "Clear filters". */
  label?: string;
  className?: string;
}

/**
 * The "Clear filters" button of a filter row (round 3, batch A): a pill next to the filter chips,
 * shown only while a filter is set. Every register, the supplier pages and the dashboards use it,
 * so the reset looks and works the same everywhere.
 */
export function ClearFilters({ active, onClear, label, className }: ClearFiltersProps) {
  const t = useT();
  if (!active) return null;
  return (
    <button type="button" className={`clear-filters${className ? ` ${className}` : ''}`} onClick={onClear}>
      <Icon name="x" size={15} stroke={2.4} />
      {label ?? t('filter.clearAll')}
    </button>
  );
}
