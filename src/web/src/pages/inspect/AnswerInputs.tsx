// Release 4 (C2): answer controls made for a thumb on a phone. Every control has tap targets of at
// least 44 px, works with the keyboard and tells assistive technology what it is.
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Icon } from '../../components';
import { useT } from '../../i18n';
import { formatNumber } from '../../lib/displayFormat';
import { grade, nowHm, share, todayIso } from '../../lib/answerScale';

interface BaseProps {
  label: string;
  disabled?: boolean;
}

/** Star rating: one tap per star; tapping the chosen star again clears it. */
export function StarRating({ label, value, max, onChange, disabled }: BaseProps & { value: number | null; max: number; onChange: (v: number | null) => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const stars = Array.from({ length: max }, (_, n) => n + 1);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const current = value ?? 0;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(max, current + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(1, current - 1);
    else if (e.key === 'Home') next = 1;
    else if (e.key === 'End') next = max;
    if (next === null) return;
    e.preventDefault();
    onChange(next);
    ref.current?.querySelectorAll<HTMLButtonElement>('button')[next - 1]?.focus();
  };
  return (
    <div ref={ref} className="ans-stars" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {stars.map((n) => {
        const on = value !== null && n <= value;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={t('inspect.star', { n, max })}
            tabIndex={(value ?? 1) === n ? 0 : -1}
            className={`ans-star${on ? ' ans-star--on' : ''}`}
            disabled={disabled}
            onClick={() => onChange(value === n ? null : n)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 2.8l2.83 5.73 6.32.92-4.57 4.46 1.08 6.3L12 17.24l-5.66 2.97 1.08-6.3L2.85 9.45l6.32-.92z" />
            </svg>
          </button>
        );
      })}
      {value !== null ? <span className="ans-stars__value">{t('answer.outOf', { value, max })}</span> : null}
    </div>
  );
}

/** A number scale as a row of buttons (e.g. 1–10), coloured from red to green. */
export function ScaleButtons({ label, value, min, max, passMark, lowLabel, highLabel, onChange, disabled }: BaseProps & { value: number | null; min: number; max: number; passMark?: number | null; lowLabel?: string; highLabel?: string; onChange: (v: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const values = Array.from({ length: Math.max(0, max - min + 1) }, (_, n) => min + n);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const at = value === null ? -1 : values.indexOf(value);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(values.length - 1, at + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(0, at - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = values.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(values[next]!);
    ref.current?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  };
  return (
    <div className="ans-scale">
      <div ref={ref} className="ans-scale__row" role="radiogroup" aria-label={label} onKeyDown={onKeyDown} style={{ ['--n' as string]: values.length }}>
        {values.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            tabIndex={(value ?? min) === v ? 0 : -1}
            className={`ans-scale__btn ans-grade--${grade(v, min, max, passMark)}`}
            disabled={disabled}
            onClick={() => onChange(value === v ? null : v)}
          >
            {v}
          </button>
        ))}
      </div>
      <EndLabels low={lowLabel} high={highLabel} />
    </div>
  );
}

function EndLabels({ low, high }: { low?: string; high?: string }) {
  if (!low && !high) return null;
  return (
    <div className="ans-ends" aria-hidden="true">
      <span>{low}</span>
      <span>{high}</span>
    </div>
  );
}

/**
 * A slider on a red → amber → green track. It snaps to its steps; drag it, tap anywhere on the
 * track or on a step mark, or use the arrow keys (Page Up/Down jump by a tenth). The value is saved
 * when the thumb is let go.
 */
export function ColourSlider({ label, value, min, max, step, passMark, lowLabel, highLabel, onChange, disabled }: BaseProps & { value: number | null; min: number; max: number; step: number; passMark?: number | null; lowLabel?: string; highLabel?: string; onChange: (v: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  // The last value sent, so quick key presses build on each other before the save comes back.
  const [pending, setPending] = useState<{ from: number | null; to: number } | null>(null);
  const live = pending && pending.from === value ? pending.to : value;
  const send = (v: number) => {
    if (v === live) return;
    setPending({ from: value, to: v });
    onChange(v);
  };
  const count = Math.max(1, Math.round((max - min) / step));
  const snap = (v: number) => Math.min(max, Math.max(min, Number((min + Math.round((v - min) / step) * step).toFixed(6))));
  const shown = drag ?? live;
  const at = (clientX: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r || r.width === 0) return min;
    return snap(min + ((clientX - r.left) / r.width) * (max - min));
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag(at(e.clientX));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag !== null) setDrag(at(e.clientX));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const v = at(e.clientX);
    setDrag(null);
    send(v);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const current = live ?? min;
    const big = step * Math.max(1, Math.round(count / 10));
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowUp'
        ? current + (live === null ? 0 : step)
        : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
          ? current - step
          : e.key === 'PageUp'
            ? current + big
            : e.key === 'PageDown'
              ? current - big
              : e.key === 'Home'
                ? min
                : e.key === 'End'
                  ? max
                  : null;
    if (next === null) return;
    e.preventDefault();
    send(snap(next));
  };
  const pos = shown === null ? null : share(shown, min, max) * 100;
  const marks = count <= 20 ? Array.from({ length: count + 1 }, (_, n) => snap(min + n * step)) : [];
  const tone = shown === null ? null : grade(shown, min, max, passMark);
  return (
    <div className={`ans-slider${disabled ? ' ans-slider--disabled' : ''}`}>
      <div className="ans-slider__top">
        <span className={`ans-slider__value${tone ? ` ans-grade--${tone}` : ''}`} aria-hidden="true">
          {shown === null ? '–' : formatNumber(shown, 3)}
        </span>
      </div>
      <div
        ref={track}
        className="ans-slider__track"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={live ?? undefined}
        aria-valuetext={live === null ? undefined : `${formatNumber(live, 3)}${lowLabel || highLabel ? ` (${[lowLabel, highLabel].filter(Boolean).join(' – ')})` : ''}`}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        <div className="ans-slider__rail" />
        {pos !== null ? <div className="ans-slider__thumb" style={{ left: `${pos}%` }} /> : null}
      </div>
      {marks.length ? (
        <div className="ans-slider__marks" aria-hidden="true">
          {marks.map((m) => (
            <button key={m} type="button" tabIndex={-1} className={`ans-slider__mark${m === live ? ' ans-slider__mark--on' : ''}`} style={{ left: `${share(m, min, max) * 100}%` }} disabled={disabled} onClick={() => send(m)}>
              {count <= 10 || m === min || m === max || (m - min) % (step * 5) === 0 ? formatNumber(m, 3) : ''}
            </button>
          ))}
        </div>
      ) : null}
      <EndLabels low={lowLabel} high={highLabel} />
    </div>
  );
}

/** A counter: − and + buttons around a whole number that can also be typed. */
export function CounterInput({ label, value, unit, onChange, disabled }: BaseProps & { value: number | null; unit?: string | null; onChange: (v: number | null) => void }) {
  const t = useT();
  const [text, setText] = useState(value === null ? '' : String(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value === null ? '' : String(value));
  }
  const floor = 0;
  const set = (v: number) => onChange(Math.max(floor, Math.round(v)));
  const commit = () => {
    const n = text.trim() === '' ? null : Number(text.replace(/\s/g, ''));
    if (n === null) {
      if (value !== null) onChange(null);
    } else if (Number.isFinite(n) && n !== value) set(n);
    else setText(value === null ? '' : String(value));
  };
  const current = value ?? 0;
  return (
    <div className="ans-counter">
      <button type="button" className="ans-counter__btn" aria-label={`${t('inspect.less')}: ${label}`} disabled={disabled || current <= floor} onClick={() => set(current - 1)}>
        <Icon name="minus" />
      </button>
      <input
        className="input ans-counter__input"
        inputMode="numeric"
        aria-label={label}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())}
      />
      <button type="button" className="ans-counter__btn" aria-label={`${t('inspect.more')}: ${label}`} disabled={disabled} onClick={() => set(current + 1)}>
        <Icon name="plus" />
      </button>
      {unit ? <span className="muted">{unit}</span> : null}
    </div>
  );
}

/** A date (native picker) with a one-tap "Today". */
export function DateAnswer({ label, value, onChange, disabled }: BaseProps & { value: string | null; onChange: (v: string | null) => void }) {
  const t = useT();
  return (
    <div className="ans-when">
      <input type="date" className="input ans-when__input" aria-label={label} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} />
      <button type="button" className="btn btn--secondary ans-when__btn" disabled={disabled} onClick={() => onChange(todayIso())}>
        {t('inspect.today')}
      </button>
    </div>
  );
}

/** A time of day (native picker) with a one-tap "Now". */
export function TimeAnswer({ label, value, onChange, disabled }: BaseProps & { value: string | null; onChange: (v: string | null) => void }) {
  const t = useT();
  return (
    <div className="ans-when">
      <input type="time" className="input ans-when__input" aria-label={label} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} />
      <button type="button" className="btn btn--secondary ans-when__btn" disabled={disabled} onClick={() => onChange(nowHm())}>
        {t('inspect.now')}
      </button>
    </div>
  );
}

/** Multiple choice as large toggle chips. */
export function ChoiceChips({ label, options, value, onChange, disabled }: BaseProps & { options: { id: string; label: string; fail?: boolean }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="ans-chips" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button key={o.id} type="button" aria-pressed={on} className={`ans-chip${on ? ' ans-chip--on' : ''}${on && o.fail ? ' ans-chip--fail' : ''}`} disabled={disabled} onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}>
            {on ? <Icon name="check" /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
