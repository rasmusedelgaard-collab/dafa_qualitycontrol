import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { USERS } from '../../test/renderApp';
import type { Api } from '../api';
import type { Id } from '../types';

const incoming = '1b000000-0000-4000-8000-000000000001';

/** An incoming-goods inspection by the user, answered and submitted (Pass). */
async function submitted(api: Api, userId: string) {
  await api.devLogin(userId);
  const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 1 })).items[0]!;
  const template = (await api.matchTemplates(incoming, null))[0]!;
  let i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id });
  for (const itemId of ['coa', 'label', 'packaging']) i = await api.answer(i.id, itemId, { outcome: 'Pass' });
  i = await api.answer(i.id, 'hardness', { numberValue: 70 });
  return api.submitInspection(i.id, i.version);
}

async function bell(api: Api, userId: string, inspectionId: Id) {
  await api.devLogin(userId);
  return (await api.getNotifications()).items.filter((n) => n.link === `/inspections/${inspectionId}`);
}

async function mails(api: Api, number: string) {
  await api.devLogin(USERS.admin);
  return (await api.getOutbox()).filter((m) => m.subject.includes(number));
}

describe('mock API: notification preferences (Release 4, B11)', () => {
  it('lists only the types that concern the user and refuses others', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const types = (await api.getNotificationPreferences()).map((p) => p.type);
    expect(types).toContain('inspectionReturned');
    expect(types).not.toContain('approvalWaiting');
    await expect(api.saveNotificationPreferences([{ type: 'approvalWaiting', inApp: false, email: false }])).rejects.toMatchObject({ status: 400 });
    await api.devLogin(USERS.supplierVistula);
    expect((await api.getNotificationPreferences()).map((p) => p.type)).toEqual(['inspectionShared', 'capaEscalated', 'selfInspectionAssigned', 'selfInspectionReviewed']);
  });

  it('sends in the app and by e-mail as each user chose', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.managerDk);
    await api.saveNotificationPreferences([{ type: 'approvalWaiting', inApp: false, email: true }]);
    const first = await submitted(api, USERS.inspectorDk);
    expect(await bell(api, USERS.managerDk, first.id)).toHaveLength(0);
    expect((await mails(api, first.number)).map((m) => m.to)).toContain('mette.holm@example.com');

    await api.devLogin(USERS.managerDk);
    await api.saveNotificationPreferences([{ type: 'approvalWaiting', inApp: true, email: false }]);
    const second = await submitted(api, USERS.inspectorDk);
    expect(await bell(api, USERS.managerDk, second.id)).toHaveLength(1);
    expect(await mails(api, second.number)).toHaveLength(0);
  });

  it('sends failed results to the recipients chosen in Settings › General', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    await api.saveNotificationSettings({ failedToSiteManagers: false, failedExtraUserIds: [USERS.management], overdueToSiteManagers: true, overdueExtraUserIds: [] });
    await expect(api.saveNotificationSettings({ failedToSiteManagers: true, failedExtraUserIds: [USERS.supplierVistula], overdueToSiteManagers: true, overdueExtraUserIds: [] })).rejects.toMatchObject({ status: 400 });
    let i = await submitted(api, USERS.inspectorPl);
    await api.devLogin(USERS.admin);
    i = await api.approveInspection(i.id, { version: i.version, result: 'Fail', comment: 'Certificate is missing.' });
    expect((await bell(api, USERS.managerPl, i.id)).some((n) => n.kind === 'InspectionFailed')).toBe(false);
    expect((await bell(api, USERS.management, i.id)).map((n) => n.kind)).toEqual(['InspectionFailed']);
    await api.devLogin(USERS.management);
    expect((await api.getNotificationPreferences()).map((p) => p.type)).toContain('inspectionFailed');
  });
});

describe('mock API: settings and master data (Release 4, B2–B8)', () => {
  it('lists items with search and paging and refuses manual items while they are synced', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const page = await api.getItems({ q: 'gasket', pageSize: 1 });
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(1);
    const item = await api.saveItem(null, { number: 'M-1', name: 'Manual item', productTypeCode: 'tape', unit: 'pcs', isActive: true });
    expect(item.productTypeCode).toBe('TAPE');
    await expect(api.saveItem(null, { number: 'M-1', name: 'Again', productTypeCode: null, unit: 'pcs', isActive: true })).rejects.toMatchObject({ status: 400 });
    const sync = await api.saveMasterDataSync({ items: 'Sql', productTypes: 'None', suppliers: 'None', customers: 'None', scheduleHours: 24 });
    expect(sync.status.find((s) => s.entity === 'Items')?.notConfigured).toMatch(/MasterData:Sql:ConnectionString/);
    await expect(api.saveItem(null, { number: 'M-2', name: 'Y', productTypeCode: null, unit: 'pcs', isActive: true })).rejects.toMatchObject({ status: 409 });
    // The demo cannot reach the ERP: the run is recorded as failed, with the reason.
    const after = await api.syncMasterData('Items');
    expect(after.status.find((s) => s.entity === 'Items')).toMatchObject({ ok: false });
    await api.devLogin(USERS.inspectorDk);
    await expect(api.getItems()).rejects.toMatchObject({ status: 403 });
  });

  it('never returns a Power BI secret and validates the ids', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    await expect(api.savePowerBi({ tenantId: 'x', clientId: '', workspaceId: '', datasetId: '', itemsQuery: '', productTypesQuery: '', suppliersQuery: '', customersQuery: '' })).rejects.toMatchObject({ status: 400 });
    const saved = await api.savePowerBi({ tenantId: 'contoso.onmicrosoft.com', clientId: '11111111-2222-4333-8444-555555555555', workspaceId: '', datasetId: '', itemsQuery: 'Items', productTypesQuery: '', suppliersQuery: '', customersQuery: '' });
    expect(saved.powerBi.clientSecretConfigured).toBe(false);
    expect(saved.powerBi.clientSecretSetting).toBe('MasterData:PowerBi:ClientSecret');
    expect(JSON.stringify(saved)).not.toMatch(/secret"\s*:\s*"[^"]/i);
    const test = await api.testMasterDataSource('power-bi');
    expect(test.ok).toBe(false);
    expect(test.message).toMatch(/workspace id/);
  });

  it('deletes a product type or defect type only when it was never used', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const used = (await api.getLookups()).productTypes.find((p) => p.code === 'GASKET')!;
    const usage = await api.getUsage('product-types', used.id);
    expect(usage.canDelete).toBe(false);
    expect(usage.reason).toMatch(/2 items/);
    await expect(api.deleteReference('product-types', used.id)).rejects.toMatchObject({ status: 409 });
    const fresh = await api.saveProductType(null, { code: 'BELLOWS', name: { en: 'Bellows', da: null, pl: null, it: null }, isActive: true, sortOrder: 9 });
    expect((await api.getUsage('product-types', fresh.id)).canDelete).toBe(true);
    await api.deleteReference('product-types', fresh.id);
    expect((await api.getLookups()).productTypes.some((p) => p.code === 'BELLOWS')).toBe(false);
    const type = (await api.getLookups()).defectCategories[0]!.types[0]!;
    expect((await api.getUsage('defect-types', type.id)).canDelete).toBe(true);
    await api.deleteReference('defect-types', type.id);
    expect((await api.getLookups()).defectCategories[0]!.types.some((t) => t.id === type.id)).toBe(false);
  });

  it('deletes a checklist with all its versions only when no inspection used it', async () => {
    const api = createMockApi();
    await submitted(api, USERS.inspectorDk);
    await api.devLogin(USERS.admin);
    const list = await api.getTemplates();
    const used = list.find((t) => t.inspectionTypeIds.includes(incoming) && (t.inspectionCount ?? 0) > 0)!;
    await expect(api.deleteTemplateFamily(used.id)).rejects.toMatchObject({ status: 409 });
    const unused = list.find((t) => t.inspectionCount === 0)!;
    const next = await api.newTemplateVersion(unused.id);
    await api.deleteTemplateFamily(next.id);
    expect((await api.getTemplates()).some((t) => t.familyId === unused.familyId)).toBe(false);
  });

  it('keeps the logo and the upload limit, and refuses other files', async () => {
    const api = createMockApi();
    expect(await api.getBranding()).toMatchObject({ hasLogo: false, maxUploadMb: 15 });
    await api.devLogin(USERS.admin);
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])], 'logo.png', { type: 'image/png' });
    const saved = await api.uploadLogo('light', png, null);
    expect(saved.logo).toMatchObject({ contentType: 'image/png', hasReportImage: true });
    expect((await api.getBranding()).hasLogo).toBe(true);
    expect(api.logoUrl('dark', null)).toMatch(/^data:image\/png/);
    const gif = new File(['GIF89a'], 'logo.gif', { type: 'image/gif' });
    await expect(api.uploadLogo('light', gif, null)).rejects.toMatchObject({ status: 400 });
    const svg = new File(['<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>'], 'logo.svg', { type: 'image/svg+xml' });
    await expect(api.uploadLogo('dark', svg, null)).rejects.toMatchObject({ status: 400 });
    await expect(api.saveGeneralSettings({ maxUploadMb: 26 })).rejects.toMatchObject({ status: 400 });
    await api.saveGeneralSettings({ maxUploadMb: 1 });
    expect((await api.getBranding()).maxUploadMb).toBe(1);
  });
});
