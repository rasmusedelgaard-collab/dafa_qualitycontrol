import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useT } from '../i18n';
import { Icon } from './Icon';

export interface SearchSelectOption {
  value: string;
  label: string;
  /** Second line, e.g. a supplier number. Also searched. */
  hint?: string;
}

export interface SearchSelectProps {
  /** Name of the filter ("Supplier"); the trigger reads "Supplier: All" or "Supplier: Vistula Foam". */
  label: string;
  options: SearchSelectOption[];
  /** One value, several (a link can repeat a parameter: "N selected") or none. */
  value: string | string[] | undefined;
  onChange: (value: string) => void;
  /** Label of the empty choice; omit to have none. */
  allLabel?: string;
  /**
   * `chip` (default): a pill-shaped filter "Label: value".
   * `icon`: a small filter button for a table heading (dot when a value is chosen).
   * `field`: a form control like a select, full width, for a Field (pass the Field's props).
   */
  variant?: 'chip' | 'icon' | 'field';
  /** `field` only: the Field's id and aria props, and the text shown while nothing is chosen. */
  id?: string;
  placeholder?: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
  /** The search box appears from this many options (default 7); 0 always, Infinity never. */
  searchFrom?: number;
  className?: string;
  /** Opens the list towards the right edge (heading filters in the last columns). */
  alignEnd?: boolean;
  disabled?: boolean;
}

const norm = (s: string) => s.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * The one select of the app's filters (Release 4): a button that opens a list with a search box,
 * so long lists (suppliers, owners, product types) narrow as the user types. Keyboard: arrows,
 * Home/End, Enter to choose, Escape to close; typing in the box filters, accents ignored.
 */
export function SearchSelect({ label, options, value, onChange, allLabel, variant = 'chip', searchFrom = 7, className, alignEnd, disabled, id: fieldId, placeholder, ...aria }: SearchSelectProps) {
  const t = useT();
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [flip, setFlip] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const values = (Array.isArray(value) ? value : value ? [value] : []).filter((v) => v !== '');
  const known = values.length === 1 ? options.find((o) => o.value === values[0]) : undefined;
  const many = values.length > 1 || (values.length === 1 && !known);
  const shown = many ? t('filter.selected', { n: values.length }) : (known?.label ?? allLabel ?? '');
  const searchable = options.length >= searchFrom;

  const choices = useMemo(() => {
    const q = norm(text.trim());
    const all: SearchSelectOption[] = allLabel !== undefined ? [{ value: '', label: allLabel }, ...options] : options;
    if (!q) return all;
    return all.filter((o) => o.value !== '' && (norm(o.label).includes(q) || (o.hint ? norm(o.hint).includes(q) : false)));
  }, [allLabel, options, text]);

  const close = (focusTrigger: boolean) => {
    setOpen(false);
    setText('');
    if (focusTrigger) triggerRef.current?.focus();
  };

  const choose = (o: SearchSelectOption) => {
    close(true);
    if (!(values.length === 1 && values[0] === o.value) || many) onChange(o.value);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Open: focus the search box (or the list), start on the chosen option, keep the list on screen.
  useLayoutEffect(() => {
    if (!open) return;
    const start = Math.max(
      0,
      choices.findIndex((o) => (values.length === 1 ? o.value === values[0] : o.value === '')),
    );
    setActive(start);
    (inputRef.current ?? listRef.current)?.focus({ preventScroll: true });
    const rect = popRef.current?.getBoundingClientRect();
    setFlip(!!rect && rect.right > window.innerWidth - 8);
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const onKey = (e: KeyboardEvent) => {
    const last = choices.length - 1;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(last, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Home' && !searchable) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End' && !searchable) {
      e.preventDefault();
      setActive(last);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = choices[active];
      if (o) choose(o);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const on = values.length > 0;
  let trigger: ReactNode;
  if (variant === 'icon') {
    trigger = (
      <button
        ref={triggerRef}
        type="button"
        className={`th-filter${on ? ' th-filter--on' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={on ? `${t('filter.filterBy', { name: label })}: ${shown}` : t('filter.filterBy', { name: label })}
        title={on ? `${label}: ${shown}` : t('filter.filterBy', { name: label })}
        disabled={disabled}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <Icon name="filter" size={12} stroke={2.2} />
      </button>
    );
  } else if (variant === 'field') {
    trigger = (
      <button
        ref={triggerRef}
        id={fieldId}
        type="button"
        className={`select ssel__field${aria['aria-invalid'] ? ' select--invalid' : ''}${on ? '' : ' ssel__field--empty'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-invalid={aria['aria-invalid']}
        aria-describedby={aria['aria-describedby']}
        disabled={disabled}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="ssel__text">{on ? shown : (placeholder ?? shown)}</span>
      </button>
    );
  } else {
    trigger = (
      <button
        ref={triggerRef}
        type="button"
        className={`chip ssel__chip${on ? ' chip--on' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${shown}`}
        disabled={disabled}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="ssel__text">
          {label}: {shown}
        </span>
      </button>
    );
  }

  return (
    <div className={`ssel${variant === 'icon' ? ' ssel--icon' : variant === 'field' ? ' ssel--field' : ''}${className ? ` ${className}` : ''}`} ref={boxRef}>
      {trigger}
      {open ? (
        <div ref={popRef} className={`ssel__pop${alignEnd || flip ? ' ssel__pop--end' : ''}`} onKeyDown={onKey}>
          {searchable ? (
            <div className="ssel__search">
              <Icon name="search" size={14} />
              <input
                ref={inputRef}
                type="text"
                className="ssel__input"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={choices[active] ? `${id}-o${active}` : undefined}
                aria-label={t('filter.searchIn', { name: label })}
                placeholder={t('filter.typeToFilter')}
                value={text}
                autoComplete="off"
                onChange={(e) => {
                  setText(e.target.value);
                  setActive(0);
                }}
              />
            </div>
          ) : null}
          <ul ref={listRef} id={listId} role="listbox" aria-label={label} className="ssel__list" tabIndex={searchable ? -1 : 0} aria-activedescendant={!searchable && choices[active] ? `${id}-o${active}` : undefined}>
            {choices.length === 0 ? (
              <li className="ssel__empty" role="presentation">
                {t('filter.noMatch')}
              </li>
            ) : (
              choices.map((o, i) => {
                const selected = o.value === '' ? values.length === 0 : !many && values[0] === o.value;
                return (
                  <li
                    key={o.value || '__all'}
                    id={`${id}-o${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={selected}
                    className={`ssel__opt${i === active ? ' ssel__opt--active' : ''}${o.value === '' ? ' ssel__opt--all' : ''}`}
                    onMouseMove={() => setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(o)}
                  >
                    <span className="ssel__label">
                      {o.label}
                      {o.hint ? <span className="ssel__hint">{o.hint}</span> : null}
                    </span>
                    {selected ? <Icon name="check" size={14} stroke={2.4} /> : null}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
