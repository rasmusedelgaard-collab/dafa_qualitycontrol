// Helpers of the answer controls (pages/inspect/AnswerInputs.tsx).

/** Where a value sits on its scale (0 to 1), for the red → amber → green colour. */
export const share = (value: number, min: number, max: number) => (max <= min ? 1 : Math.min(1, Math.max(0, (value - min) / (max - min))));

/** Red, amber or green, from the share of the scale (or below / at the pass mark when there is one). */
export function grade(value: number, min: number, max: number, passMark: number | null | undefined): 'red' | 'amber' | 'green' {
  if (passMark !== null && passMark !== undefined) {
    if (value < passMark) return share(value, min, passMark) < 0.5 ? 'red' : 'amber';
    return 'green';
  }
  const s = share(value, min, max);
  return s < 1 / 3 ? 'red' : s < 2 / 3 ? 'amber' : 'green';
}

const pad = (n: number) => String(n).padStart(2, '0');
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const nowHm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

