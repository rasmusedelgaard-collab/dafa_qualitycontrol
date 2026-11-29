import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { createMockApi } from './mockApi';
import { USERS } from '../../test/renderApp';

describe('mock API foundation', () => {
  it('requires sign-in', async () => {
    const api = createMockApi();
    await expect(api.getMe()).rejects.toBeInstanceOf(ApiError);
  });

  it('limits an inspector to their own site', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const sites = await api.getSites();
    expect(sites.map((s) => s.code)).toEqual(['DK']);
  });

  it('lets management see all sites', async () => {
    const api = createMockApi();
    const me = await api.devLogin(USERS.management);
    expect(me.seesAllSites).toBe(true);
    expect(await api.getSites()).toHaveLength(4);
  });

  it('keeps the audit log for administrators', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    await expect(api.getAudit()).rejects.toMatchObject({ status: 403 });
    await api.devLogin(USERS.admin);
    await expect(api.getAudit()).resolves.toMatchObject({ total: 0 });
  });

  it('changes the language', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorPl);
    await api.setLanguage('it');
    expect((await api.getMe()).language).toBe('it');
  });
});
