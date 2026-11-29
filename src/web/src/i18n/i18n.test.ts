import { describe, expect, it } from 'vitest';
import { da } from './da';
import { en } from './en';
import { it as italian } from './it';
import { pl } from './pl';
import { translate } from './index';

describe('translate', () => {
  it('uses the language and fills placeholders', () => {
    expect(translate('da', 'home.greeting', { name: 'Mette' })).toBe('Hej, Mette');
  });
  it('falls back to English for a missing key', () => {
    expect(translate('pl', 'app.name')).toBe(en['app.name']);
  });
  it('has every English key in the other languages, except the product name', () => {
    const keys = Object.keys(en).filter((k) => k !== 'app.name');
    for (const dict of [da, pl, italian]) {
      const missing = keys.filter((k) => !(k in dict));
      expect(missing).toEqual([]);
    }
  });
});
