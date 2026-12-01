import { useId, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { localStore } from '../lib/storage';
import { Icon } from './Icon';

/** Round 5: whether the filters are shown, one choice for every filter row, kept in this browser. */
const OPEN_KEY = 'dafa.filters.open';

function useFiltersOpen(): [boolean, () => void] {
  const [open, setOpen] = useState(() => localStore.get(OPEN_KEY) === '1');
  const toggle = () =>
    setOpen((o) => {
      if (o) localStore.remove(OPEN_KEY);
      else localStore.set(OPEN_KEY, '1');
      return !o;
    });
  return [open, toggle];
}

export interface FilterBarProps {
  /** How many of the folded filters are set; shown on the button while the filters are hidden. */
  active: number;
  /** The filters behind "Show all filters". */
  children: ReactNode;
  /**
   * Always shown next to the button: "Clear filters" (it stays visible while any filter is set,
   * folded or not) and anything else that belongs on the row, such as an export button.
   */
  aside?: ReactNode;
  /** Extra class of the row of folded filters (e.g. a page's own toolbar class). */
  className?: string;
}

/**
 * Round 5: the filter row of a register or dashboard. Only the page's main control (its search
 * field, or the period on a dashboard) stays in view; the other filters fold away behind
 * "Show all filters", which shows how many of them are set. Folded is the default; the choice is
 * remembered. The filters stay in the address (urlFilters), this only shows or hides them.
 */
export function FilterBar({ active, children, aside, className }: FilterBarProps) {
  const t = useT();
  const id = useId();
  const [open, toggle] = useFiltersOpen();
  const count = !open && active > 0 ? active : 0;
  return (
    <div className="filter-bar">
      <div className="filter-bar__row">
        <button
          type="button"
          className={`filter-toggle${count ? ' filter-toggle--on' : ''}`}
          aria-expanded={open}
          aria-controls={id}
          aria-label={count ? t('filter.showAllCount', { n: count }) : undefined}
          onClick={toggle}
        >
          <Icon name="filter" size={15} stroke={2.2} />
          {open ? t('filter.hide') : t('filter.showAll')}
          {count ? (
            <span className="filter-toggle__count" aria-hidden="true">
              {count}
            </span>
          ) : null}
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={15} stroke={2.2} />
        </button>
        {aside}
      </div>
      <div id={id} className={`toolbar filter-bar__more${className ? ` ${className}` : ''}`} hidden={!open}>
        {children}
      </div>
    </div>
  );
}
