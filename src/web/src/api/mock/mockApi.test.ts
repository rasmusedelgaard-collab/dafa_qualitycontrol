import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { createMockApi } from './mockApi';
import { auditScreenEarliest } from './auditLog';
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
    // The screen shows the last 30 days only (Release 4): the two sign-ins and the recent demo CAPAs.
    const audit = await api.getAudit();
    const earliest = Date.parse(auditScreenEarliest() + 'T00:00:00Z');
    expect(audit.items.every((a) => Date.parse(a.at) >= earliest)).toBe(true);
    expect(audit.items.filter((a) => a.entityType === 'User').map((a) => a.action)).toEqual(['Signed in', 'Signed in']);
    // Older entries are kept: an earlier "from" is moved up to the window, the export has them all
    // (the "Created" entries of the five demo CAPAs, like CapaSeed.cs).
    expect((await api.getAudit({ from: '2000-01-01' })).total).toBe(audit.total);
    const csv = new TextDecoder().decode(await (await api.exportAudit({ entityType: 'Capa' })).blob.arrayBuffer());
    expect(csv.split('\r\n').filter((line) => line.includes(';Created;'))).toHaveLength(5);
    expect(audit.items.filter((a) => a.entityType === 'Capa').length).toBeLessThan(5);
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

describe('mock API checklists', () => {
  const FINAL = '1b000000-0000-4000-8000-000000000003';
  const draft = () => ({
    name: 'Gasket final',
    description: null,
    inspectionTypeIds: [FINAL],
    productTypeIds: [],
    sampling: { method: 'Aql' as const, fixedSampleSize: null, samplePercent: null, aqlLevel: 'II' as const, aqlTightened: false, aqlCritical: null, aqlMajor: 2.5, aqlMinor: 4 },
    content: { sections: [{ id: '', title: { en: 'Visual' }, items: [{ id: '', type: 'PassFail' as const, text: { en: 'No cracks' }, help: null, required: true, photoOnFail: false, severity: 'Major' as const, nominal: null, min: null, max: null, unit: null, choices: [] }] }] },
  });

  it('matches product-specific checklists first', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const match = await api.matchTemplates(FINAL, 'profile');
    expect(match[0]?.name).toBe('Final inspection – extruded profiles');
  });

  it('publishes, versions and retires', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const t = await api.createTemplate(draft());
    expect(t.content.sections[0]?.items[0]?.id).not.toBe('');
    await api.publishTemplate(t.id);
    await expect(api.updateTemplate(t.id, draft())).rejects.toMatchObject({ status: 409 });
    const v2 = await api.newTemplateVersion(t.id);
    expect(v2.version).toBe(2);
    await api.publishTemplate(v2.id);
    expect((await api.getTemplate(t.id)).status).toBe('Retired');
  });

  it('previews ISO sampling', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const r = await api.previewSampling(1000, draft().sampling);
    expect(r.sampleSize).toBe(80);
    expect(r.plans.find((p) => p.severity === 'Major')).toMatchObject({ accept: 5, reject: 6 });
  });
});

describe('mock API inspections', () => {
  const FINAL = '1b000000-0000-4000-8000-000000000003';
  it('runs an inspection from order to approval', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(FINAL, order.productTypeCode))[0]!;
    let i = await api.createInspection({ inspectionTypeId: FINAL, templateId: template.id, orderId: order.id, lotSize: 1000 });
    expect(i.number).toMatch(/^QC-\d{4}-00001$/);
    expect(i.sampleSize).toBe(80);
    i = await api.answer(i.id, 'width', { numberValue: 12.5 });
    expect(i.computedResult).toBe('ConditionalPass');
    i = await api.answer(i.id, 'shape', { outcome: 'Fail' });
    expect(i.computedResult).toBe('Fail');
    await expect(api.submitInspection(i.id, i.version)).rejects.toMatchObject({ status: 400 });
    await expect(api.approveInspection(i.id, { version: i.version })).rejects.toMatchObject({ status: 403 });
  });
});

describe('mock API notifications', () => {
  const INCOMING = '1b000000-0000-4000-8000-000000000001';
  const ready = async (api: ReturnType<typeof createMockApi>) => {
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(INCOMING, null))[0]!;
    let i = await api.createInspection({ inspectionTypeId: INCOMING, templateId: template.id, orderId: order.id });
    for (const itemId of ['coa', 'label', 'packaging']) i = await api.answer(i.id, itemId, { outcome: 'Pass' });
    return api.answer(i.id, 'hardness', { numberValue: 70 });
  };
  const about = async (api: ReturnType<typeof createMockApi>, id: string) => (await api.getNotifications()).items.filter((n) => n.link === `/inspections/${id}`);

  it('tells the other party in their language and never the actor', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    let i = await ready(api);
    i = await api.submitInspection(i.id, i.version);
    expect(await about(api, i.id)).toEqual([]);

    await api.devLogin(USERS.managerDk);
    const [waiting] = await about(api, i.id);
    expect(waiting).toMatchObject({ kind: 'InspectionSubmitted', title: `${i.number} afventer din godkendelse`, read: false });
    i = await api.returnInspection(i.id, { version: i.version, comment: 'Tilføj batch.' });

    await api.devLogin(USERS.inspectorDk);
    const [returned] = await about(api, i.id);
    expect(returned).toMatchObject({ kind: 'InspectionReturned', title: `${i.number} er sendt tilbage til dig` });
    expect(returned?.text).toContain('Tilføj batch.');
    i = await api.submitInspection(i.id, i.version);

    await api.devLogin(USERS.admin);
    i = await api.approveInspection(i.id, { version: i.version, result: 'Fail', comment: 'Wrong batch.' });
    expect(await about(api, i.id)).toEqual([]);
    const mails = (await api.getOutbox()).filter((m) => m.subject.includes(i.number));
    expect(mails.map((m) => m.to).sort()).toEqual(['jonas.berg@example.com', 'jonas.berg@example.com', 'mette.holm@example.com', 'mette.holm@example.com', 'mette.holm@example.com']);
    expect(mails.find((m) => m.subject === `DAFA Quality: ${i.number} er afvist`)?.body).toContain('Åbn inspektionen: /inspections/');

    await api.devLogin(USERS.inspectorDk);
    expect((await about(api, i.id)).map((n) => n.kind).sort()).toEqual(['InspectionApproved', 'InspectionReturned']);
    await api.devLogin(USERS.managerDk);
    expect((await about(api, i.id)).map((n) => n.kind).sort()).toEqual(['InspectionFailed', 'InspectionSubmitted', 'InspectionSubmitted']);
  });
});
