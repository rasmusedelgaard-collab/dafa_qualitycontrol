import { describe, expect, it } from 'vitest';
import { codeLetter, samplingPlan } from './aql';

// Reference values from ISO 2859-1 Tables I and II-A/II-B (general level II unless stated).
describe('ISO 2859-1 sampling', () => {
  it('finds the code letter', () => {
    expect(codeLetter(8, 'II')).toBe('A');
    expect(codeLetter(100, 'II')).toBe('F');
    expect(codeLetter(1000, 'II')).toBe('J');
    expect(codeLetter(1000, 'I')).toBe('G');
    expect(codeLetter(1000, 'III')).toBe('K');
    expect(codeLetter(600000, 'II')).toBe('Q');
  });

  it.each([
    // lot, aql, n, Ac, Re (normal)
    [1000, 2.5, 80, 5, 6],
    [1000, 4.0, 80, 7, 8],
    [1000, 1.0, 80, 2, 3],
    [1000, 0.65, 80, 1, 2],
    [1000, 1.5, 80, 3, 4],
    [1000, 6.5, 80, 10, 11],
    [1000, 0.4, 125, 1, 2],
    [1000, 0.25, 50, 0, 1],
    [1000, 0.1, 125, 0, 1],
    [1000, 0.15, 80, 0, 1],
    [100, 2.5, 20, 1, 2],
    [100, 4.0, 20, 2, 3],
    [100, 1.0, 13, 0, 1],
    [5000, 2.5, 200, 10, 11],
    [5000, 4.0, 200, 14, 15],
    [5000, 0.65, 200, 3, 4],
    [500, 2.5, 50, 3, 4],
    [3000, 1.5, 125, 5, 6],
  ])('normal: lot %i at AQL %f gives n=%i Ac=%i Re=%i', (lot, aql, n, ac, re) => {
    expect(samplingPlan(lot, 'II', aql)).toMatchObject({ sampleSize: n, accept: ac, reject: re });
  });

  it.each([
    [1000, 2.5, 80, 3, 4],
    [1000, 1.0, 80, 1, 2],
    [1000, 4.0, 80, 5, 6],
    [5000, 1.0, 200, 3, 4],
  ])('tightened: lot %i at AQL %f gives n=%i Ac=%i Re=%i', (lot, aql, n, ac, re) => {
    expect(samplingPlan(lot, 'II', aql, true)).toMatchObject({ sampleSize: n, accept: ac, reject: re });
  });

  it('inspects every unit when the lot is smaller than the sample', () => {
    expect(samplingPlan(3, 'II', 0.65)).toMatchObject({ sampleSize: 3, accept: 0, reject: 1 });
  });
});
