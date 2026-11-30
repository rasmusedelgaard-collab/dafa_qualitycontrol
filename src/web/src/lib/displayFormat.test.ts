import { afterEach, describe, expect, it } from 'vitest';
import { canonicalAmount, displayAmount, formatNumber, parseDisplayAmount, setDisplayLanguage } from './displayFormat';

describe('numbers in the display language', () => {
  afterEach(() => setDisplayLanguage('en'));

  it('reads a decimal comma in Danish, Polish and Italian (an inspector typing 12,6 means 12.6)', () => {
    for (const lang of ['da', 'pl', 'it'] as const) {
      setDisplayLanguage(lang);
      expect(canonicalAmount('12,6', 3)).toBe('12.6');
      expect(parseDisplayAmount('12,6')).toBe(12.6);
    }
  });

  it('reads a decimal point in English', () => {
    expect(canonicalAmount('12.6', 3)).toBe('12.6');
    expect(canonicalAmount('1,250.5', 2)).toBe('1250.5');
  });

  it('groups thousands the local way', () => {
    expect(formatNumber(1250000.5, 1)).toBe('1,250,000.5');
    setDisplayLanguage('da');
    expect(formatNumber(1250000.5, 1)).toBe('1.250.000,5');
    expect(displayAmount('11.7')).toBe('11,7');
    setDisplayLanguage('pl');
    expect(formatNumber(1250000.5, 1)).toBe('1 250 000,5');
    expect(parseDisplayAmount('1 250,5')).toBe(1250.5);
  });
});
