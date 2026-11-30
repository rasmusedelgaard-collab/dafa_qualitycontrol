import { afterEach, describe, expect, it } from 'vitest';
import { addDays, addMonths, daysBetween, formatDate, formatDateTime, isIsoDate } from './dates';
import { setDisplayLanguage } from './displayFormat';

describe('date arithmetic', () => {
  it('adds days across month, year and leap-day boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('is not shifted by daylight saving changes', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
  });

  it('clamps month arithmetic to the end of the month', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-30', 12)).toBe('2027-11-30');
    expect(addMonths('2027-03-15', -3)).toBe('2026-12-15');
  });

  it('validates ISO dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('28-02-2026')).toBe(false);
    expect(isIsoDate('')).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });
});

describe('formatting', () => {
  afterEach(() => setDisplayLanguage('en'));

  it('formats dates in English by default', () => {
    expect(formatDate('2026-12-15')).toBe('15 Dec 2026');
    expect(formatDate('2026-12-15T23:30:00Z')).toBe('15 Dec 2026');
    expect(formatDate(null)).toBe('–');
  });

  it('names the month in the display language', () => {
    setDisplayLanguage('da');
    expect(formatDate('2026-12-15')).toBe('15. dec. 2026');
    setDisplayLanguage('pl');
    expect(formatDate('2026-12-15')).toBe('15 gru 2026');
    setDisplayLanguage('it');
    expect(formatDate('2026-12-15')).toBe('15 dic 2026');
  });

  it('adds the local time to a moment', () => {
    expect(formatDateTime('2026-12-15T12:00:00')).toMatch(/^15 Dec 2026, 12:00$/);
    expect(formatDateTime('nonsense')).toBe('–');
  });
});
