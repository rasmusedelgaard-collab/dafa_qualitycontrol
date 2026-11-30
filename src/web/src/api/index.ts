import type { Api } from './api';
import { createHttpApi } from './client';
import { loadAllLanguages } from '../i18n';

export type ApiMode = 'mock' | 'real';

/** `VITE_API_MODE`; `npm run dev` defaults to mock, a production build to real. */
export const apiMode: ApiMode = __API_MODE__ === 'real' ? 'real' : 'mock';

/**
 * Creates the API the app talks to. The mock (and its seed data) is loaded with a dynamic
 * import behind a build-time constant, so a real-mode build does not contain it at all.
 */
export async function loadApi(): Promise<Api> {
  if (__API_MODE__ !== 'real') {
    // The mock writes notifications in each recipient's language, so it needs every dictionary.
    const [{ createMockApi }] = await Promise.all([import('./mock/mockApi'), loadAllLanguages()]);
    const accessCode = import.meta.env.VITE_MOCK_ACCESS_CODE || undefined;
    return createMockApi({ latencyMs: 180, rememberUser: true, accessCode, demoHistory: true });
  }
  return createHttpApi();
}

export { ApiError } from './api';
export type { Api } from './api';
