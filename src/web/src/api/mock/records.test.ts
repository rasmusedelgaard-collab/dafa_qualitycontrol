import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { USERS } from '../../test/renderApp';
import type { Api } from '../api';

const DK = '5a000000-0000-4000-8000-000000000001';
const incoming = '1b000000-0000-4000-8000-000000000001';

async function as(api: Api, userId: string) {
  await api.devLogin(userId);
  return api;
}

describe('mock API: 8D report on a CAPA (P07)', () => {
  it('starts an 8D, gates verification on D1–D7 and closing on D8', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    let c = await api.createCapa({ siteId: DK, title: 'Lip damage', problem: 'Damaged sealing lips', severity: 'Major', ownerId: USERS.managerDk, dueDate: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10) });
    expect(c.can.canStartEightD).toBe(true);
    c = await api.startEightD(c.id, c.version);
    expect(c.eightD).toBe(true);
    expect(c.disciplines).toHaveLength(8);
    expect(c.disciplines![1]!.text).toBe('Damaged sealing lips');

    // Leaving the text out keeps it; D4 is the root cause.
    c = await api.updateDiscipline(c.id, 2, { status: 'Done' });
    expect(c.disciplines![1]).toMatchObject({ status: 'Done', text: 'Damaged sealing lips' });
    // A done discipline means the 8D cannot be stopped any more.
    expect(c.can.canStopEightD).toBe(false);
    await expect(api.stopEightD(c.id, c.version)).rejects.toMatchObject({ status: 403 });

    // The owner can hand a discipline to someone else, who is notified.
    c = await api.updateDiscipline(c.id, 5, { ownerId: USERS.inspectorDk });
    expect(c.disciplines![4]!.ownerName).toBe('Jonas Berg');
    await as(api, USERS.inspectorDk);
    expect((await api.getNotifications()).items.some((n) => n.kind === 'CapaDisciplineAssigned')).toBe(true);
  });
});

describe('mock API: customer complaints (P18)', () => {
  it('logs, investigates, answers and closes a complaint, and raises an NCR from it', async () => {
    const api = createMockApi();
    await as(api, USERS.inspectorDk);
    let c = await api.createComplaint({ siteId: DK, customerName: 'Nordic Ventilation A/S', itemNo: 'G-100', description: 'Gaskets too short', severity: 'Major' });
    expect(c.number).toMatch(/^CC-\d{4}-\d{5}$/);
    expect(c.status).toBe('Open');
    expect(c.can.canRaiseCapa).toBe(false);

    // The site's QC manager is told about the new complaint.
    await as(api, USERS.managerDk);
    expect((await api.getNotifications()).items.some((n) => n.kind === 'ComplaintNew')).toBe(true);
    c = await api.startComplaint(c.id, c.version);
    expect(c.status).toBe('Investigating');
    c = await api.raiseComplaintNcr(c.id, { quantity: 40, location: 'Returns shelf' });
    expect(c.ncr?.number).toMatch(/^NCR-/);
    c = await api.respondComplaint(c.id, { version: c.version, justified: true, response: 'Cutting length corrected.' });
    expect(c.status).toBe('Responded');
    c = await api.closeComplaint(c.id, { version: c.version, comment: 'Customer accepted.' });
    expect(c.status).toBe('Closed');
    expect((await api.getComplaints({ status: 'Closed' })).total).toBe(1);

    // Other sites and supplier users do not see it.
    await as(api, USERS.inspectorPl);
    await expect(api.getComplaint(c.id)).rejects.toMatchObject({ status: 404 });
    await as(api, USERS.supplierVistula);
    await expect(api.getComplaints()).rejects.toMatchObject({ status: 403 });
  });
});

describe('mock API: supplier self-inspection (P15)', () => {
  it('lets the supplier perform it; accepted, it reduces the incoming inspection of the same order', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items.find((o) => o.supplierNumber === 'S-1004')!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    let s = await api.createSelfInspection({ orderId: order.id, templateId: template.id });
    expect(s).toMatchObject({ status: 'Assigned', orderNo: order.orderNo });

    await as(api, USERS.supplierVistula);
    expect((await api.getSupplierSelfInspections()).items.map((x) => x.id)).toContain(s.id);
    await expect(api.getSelfInspections()).rejects.toMatchObject({ status: 403 });
    for (const itemId of ['coa', 'label', 'packaging']) s = await api.answerSelfInspection(s.id, itemId, { outcome: 'Pass' });
    s = await api.answerSelfInspection(s.id, 'hardness', { numberValue: 70 });
    s = await api.submitSelfInspection(s.id, { version: s.version, performedBy: 'Katarzyna Zielińska' });
    expect(s).toMatchObject({ status: 'Submitted', result: 'Pass' });
    // Another supplier does not see it.
    await as(api, USERS.supplierBaltic);
    await expect(api.getSupplierSelfInspection(s.id)).rejects.toMatchObject({ status: 404 });

    await as(api, USERS.managerDk);
    s = await api.reviewSelfInspection(s.id, { version: s.version, decision: 'Accept' });
    expect(s).toMatchObject({ status: 'Accepted', relief: 'Reduced' });

    await as(api, USERS.inspectorDk);
    const i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id, lotSize: 500 });
    expect(i.samplingSeverity).toBe('Reduced');
    expect(i.selfInspection).toMatchObject({ id: s.id, status: 'Reduced' });
    await as(api, USERS.managerDk);
    expect((await api.getSelfInspection(s.id)).usedByInspection?.id).toBe(i.id);
  });

  it('gives no relief when the rule says None', async () => {
    const api = createMockApi();
    await as(api, USERS.admin);
    const settings = await api.getSelfInspectionSettings();
    await api.saveSelfInspectionSettings({ ...settings, defaultRelief: 'None' });
    await as(api, USERS.managerDk);
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items.find((o) => o.supplierNumber === 'S-1004')!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    let s = await api.createSelfInspection({ orderId: order.id, templateId: template.id });
    await as(api, USERS.supplierVistula);
    for (const itemId of ['coa', 'label', 'packaging']) s = await api.answerSelfInspection(s.id, itemId, { outcome: 'Pass' });
    s = await api.answerSelfInspection(s.id, 'hardness', { numberValue: 70 });
    s = await api.submitSelfInspection(s.id, { version: s.version, performedBy: 'K. Z.' });
    await as(api, USERS.managerDk);
    s = await api.reviewSelfInspection(s.id, { version: s.version, decision: 'Accept' });
    expect(s.relief).toBe('None');
    const i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id, lotSize: 500 });
    expect(i.samplingSeverity).not.toBe('Reduced');
    expect(i.selfInspection).toMatchObject({ status: 'None' });
  });
});

describe('mock API: demo data and the photo gallery (P12)', () => {
  it('seeds batch H records and scopes the gallery by site and supplier', async () => {
    const api = createMockApi({ demoHistory: true });
    await as(api, USERS.admin);
    expect((await api.getComplaints()).total).toBe(5);
    expect((await api.getSelfInspections()).total).toBe(7);
    const all = await api.getGallery();
    expect(all.total).toBeGreaterThanOrEqual(10);
    const capas = (await api.getCapas({ pageSize: 500 })).items;
    const eightD = await Promise.all(capas.map((c) => api.getCapa(c.id)));
    expect(eightD.find((c) => c.eightD)?.disciplines).toHaveLength(8);

    await as(api, USERS.inspectorPl);
    const pl = await api.getGallery({ pageSize: 500 });
    expect(pl.items.every((p) => p.siteCode === 'PL')).toBe(true);

    await as(api, USERS.supplierVistula);
    expect((await api.getSupplierSelfInspections()).total).toBe(4);
    const mine = await api.getSupplierGallery();
    expect(mine.total).toBeGreaterThan(0);
    expect(mine.items.every((p) => p.siteCode === null && p.supplierName === 'Vistula Foam sp. z o.o.')).toBe(true);
    await expect(api.getGallery()).rejects.toMatchObject({ status: 403 });
    expect(api.supplierSelfInspectionPhotoUrl('x', 'y')).toBe('');
  });
});
