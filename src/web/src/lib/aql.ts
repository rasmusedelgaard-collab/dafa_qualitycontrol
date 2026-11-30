// ISO 2859-1 single sampling (Tables I, II-A, II-B). Same algorithm as Dafa.Quality.Core.Templates.Aql:
// the mock API and the template editor preview use it; the server computes the real plans.

export interface SamplingPlan {
  codeLetter: string;
  sampleSize: number;
  accept: number;
  reject: number;
}

export const AQL_VALUES = [0.01, 0.015, 0.025, 0.04, 0.065, 0.1, 0.15, 0.25, 0.4, 0.65, 1.0, 1.5, 2.5, 4.0, 6.5, 10];
export type AqlLevel = 'I' | 'II' | 'III';

const LETTERS = 'ABCDEFGHJKLMNPQRS';
const SAMPLE_SIZES = [2, 3, 5, 8, 13, 20, 32, 50, 80, 125, 200, 315, 500, 800, 1250, 2000, 3150];
const TABLE_I: [number, number, number, number][] = [
  [8, 0, 0, 1], [15, 0, 1, 2], [25, 1, 2, 3], [50, 2, 3, 4], [90, 2, 4, 5], [150, 3, 5, 6],
  [280, 4, 6, 7], [500, 5, 7, 8], [1200, 6, 8, 9], [3200, 7, 9, 10], [10000, 8, 10, 11],
  [35000, 9, 11, 12], [150000, 10, 12, 13], [500000, 11, 13, 14], [Infinity, 12, 14, 15],
];
type Cell = [number, number] | 'up' | 'down';
const NORMAL_RUN: Cell[] = [[0, 1], 'up', 'down', [1, 2], [2, 3], [3, 4], [5, 6], [7, 8], [10, 11], [14, 15], [21, 22]];
const TIGHTENED_RUN: Cell[] = [[0, 1], 'down', [1, 2], [2, 3], [3, 4], [5, 6], [8, 9], [12, 13], [18, 19]];

export function codeLetter(lotSize: number, level: AqlLevel = 'II'): string {
  const lot = Math.max(2, lotSize);
  const row = TABLE_I.find((r) => lot <= r[0])!;
  return LETTERS[level === 'I' ? row[1] : level === 'III' ? row[3] : row[2]]!;
}

export type AqlSeverityName = 'Normal' | 'Tightened' | 'Reduced';

/**
 * The plan for a lot, level, AQL and severity. Reduced (ISO 2859-1:1999 Table II-C) is the normal
 * table two code letters lower, with Re = Ac + 1, reported under the lot's own code letter.
 */
export function samplingPlan(lotSize: number, level: AqlLevel, aql: number, severity: boolean | AqlSeverityName = false): SamplingPlan {
  const column = AQL_VALUES.indexOf(aql);
  if (column < 0) throw new Error('AQL must be an ISO 2859-1 table value from 0.010 to 10.');
  const tightened = severity === true || severity === 'Tightened';
  const reduced = severity === 'Reduced';
  const letter = LETTERS.indexOf(codeLetter(lotSize, level));
  const shift = reduced ? 2 : 0;
  let row = Math.max(0, letter - shift);
  const startRow = row;
  const run = tightened ? TIGHTENED_RUN : NORMAL_RUN;
  const zeroColumn = tightened ? 16 : 14;
  const lastRow = tightened ? 16 : reduced ? 13 : 15;
  let direction = 0;
  for (let guard = 0; guard < 40; guard++) {
    const k = column + row - zeroColumn;
    const cell: Cell = k < 0 ? 'down' : k < run.length ? run[k]! : 'up';
    if (Array.isArray(cell)) {
      const code = reduced ? (row === startRow ? LETTERS[letter]! : LETTERS[Math.min(row + shift, LETTERS.length - 1)]!) : LETTERS[row]!;
      return { codeLetter: code, sampleSize: Math.min(SAMPLE_SIZES[row]!, Math.max(lotSize, 1)), accept: cell[0], reject: cell[1] };
    }
    let step = cell === 'up' ? -1 : 1;
    if (direction !== 0 && step !== direction) step = direction;
    if (row + step < 0 || row + step > lastRow) step = -step;
    direction = step;
    row += step;
  }
  throw new Error('No sampling plan found.');
}

/** Normal acceptance number one AQL step tighter for the same code letter (switching score); null for an arrow. */
export function acceptOneStepTighter(code: string, aql: number): number | null {
  const column = AQL_VALUES.indexOf(aql);
  const row = LETTERS.indexOf(code.charAt(0) || '?');
  if (column <= 0 || row < 0) return null;
  const k = column - 1 + row - 14;
  if (k < 0 || k >= NORMAL_RUN.length) return null;
  const cell = NORMAL_RUN[k]!;
  return Array.isArray(cell) ? cell[0] : null;
}
