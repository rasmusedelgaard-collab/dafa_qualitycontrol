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

describe('mock API reference data', () => {
  it('serves lookups filtered to the user\'s sites', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const lookups = await api.getLookups();
    expect(lookups.sites.map((s) => s.code)).toEqual(['DK']);
    expect(lookups.inspectionTypes).toHaveLength(4);
    expect(lookups.defectCategories.length).toBeGreaterThan(0);
  });

  it('only lets administrators change reference data', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    await expect(api.saveProductType(null, { code: 'X', name: { en: 'X' }, isActive: true, sortOrder: 0 })).rejects.toMatchObject({ status: 403 });
  });

  it('keeps product type codes unique and audits changes', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    await api.saveProductType(null, { code: 'NEW', name: { en: 'New' }, isActive: true, sortOrder: 0 });
    await expect(api.saveProductType(null, { code: 'NEW', name: { en: 'Again' }, isActive: true, sortOrder: 0 })).rejects.toMatchObject({ status: 400 });
    expect((await api.getAudit()).total).toBeGreaterThan(0);
  });

  it('updates a site rate and exchange rates', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const dk = (await api.getSites()).find((s) => s.code === 'DK')!;
    await api.updateSite(dk.id, { name: dk.name, legalEntity: dk.legalEntity, currency: dk.currency, hourlyRate: 500, isActive: true });
    await api.saveFxRates([{ currency: 'EUR', rateToDkk: 7.5 }]);
    const lookups = await api.getLookups();
    expect(lookups.sites.find((s) => s.code === 'DK')?.hourlyRate).toBe(500);
    expect(lookups.fxRates.find((r) => r.currency === 'EUR')?.rateToDkk).toBe(7.5);
  });
});

describe('mock API orders', () => {
  it('shows orders of the user\'s own site and finds a scanned code', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const page = await api.searchOrders({ pageSize: 100 });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((o) => o.siteCode === 'DK')).toBe(true);
    const order = page.items[0]!;
    expect(await api.lookupOrder(`PO:${order.orderNo.toLowerCase()}`)).toHaveLength(1);
    await api.devLogin(USERS.inspectorPl);
    expect(await api.lookupOrder(order.orderNo)).toHaveLength(0);
  });

  it('lets only administrators sync', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    await expect(api.syncOrders()).rejects.toMatchObject({ status: 403 });
    await api.devLogin(USERS.admin);
    const result = await api.syncOrders();
    expect(result.sites).toHaveLength(4);
    expect(result.summary).toContain('0 new');
  });
});
