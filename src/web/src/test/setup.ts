import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { loadAllLanguages } from '../i18n';

// The Danish, Polish and Italian texts are separate chunks in the app (Release 4, E1); the tests
// render in every language straight away, so they are loaded before any test runs.
await loadAllLanguages();

// Round 5: the filters fold away by default and the choice is remembered; every test starts folded.
afterEach(() => {
  try {
    localStorage.removeItem('dafa.filters.open');
  } catch {
    /* no storage */
  }
});
