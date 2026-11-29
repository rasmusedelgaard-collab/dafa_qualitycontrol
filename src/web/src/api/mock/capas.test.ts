import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { addDays, runCapaReminders, todayIso } from './capas';
import { USERS } from '../../test/renderApp';
import type { Api } from '../api';
import type { Capa, Id } from '../types';

const DK = '5a000000-0000-4000-8000-000000000001';

async function as(api: Api, userId: string) {
  await api.devLogin(userId);
  return api;
}

async function capaNotifications(api: Api, userId: string, capaId: Id) {
  await api.devLogin(userId);
  return (await api.getNotifications()).items.filter((n) => n.link === `/capa/${capaId}`);
}

describe('mock API CAPAs', () => {
  it('seeds demo CAPAs in every status, scoped by site', async () => {
    const api = createMockApi();
    await as(api, USERS.management);
    const all = await api.getCapas();
    expect(all.total).toBe(5);
    expect(new Set(all.items.map((c) => c.status))).toEqual(new Set(['Open', 'InProgress', 'Verification', 'Closed']));
    expect(all.items.some((c) => c.overdue)).toBe(true);
    // Closed ones come last.
    expect(all.items[all.items.length - 1]!.status).toBe('Closed');
    await as(api, USERS.inspectorDk);
    const dk = await api.getCapas();
    expect(dk.items.every((c) => c.siteCode === 'DK')).toBe(true);
    expect((await api.getCapas({ mine: true })).items.map((c) => c.title)).toContain('Wrong labels on outgoing pallets');
  });

  it('raises a CAPA from a defect and runs the workflow with notifications', async () => {
    const api = createMockApi();
    // An inspection with a defect at DK.
    await as(api, USERS.inspectorDk);
    const type = (await api.getLookups()).inspectionTypes.find((t) => t.code === 'Final')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(type.id))[0]!;
    let i = await api.createInspection({ inspectionTypeId: type.id, templateId: template.id, orderId: order.id, lotSize: 500 });
    i = await api.addDefect(i.id, { description: 'Cracked flange', severity: 'Critical', quantity: 4 });
    const defect = i.defects[0]!;

    await expect(api.createCapa({ defectId: defect.id })).rejects.toMatchObject({ status: 403 });
    await as(api, USERS.managerDk);
    let c: Capa = await api.createCapa({ defectId: defect.id, ownerId: USERS.inspectorDk, dueDate: addDays(todayIso(), 14) });
    expect(c).toMatchObject({ status: 'Open', severity: 'Critical', title: 'Cracked flange', inspectionNumber: i.number, siteCode: 'DK', ownerName: 'Jonas Berg' });
    expect(c.number).toMatch(/^CAPA-\d{4}-\d{5}$/);
    expect(c.history[0]?.action).toBe('Created');
    expect(await capaNotifications(api, USERS.managerDk, c.id)).toHaveLength(0);
    const assigned = await capaNotifications(api, USERS.inspectorDk, c.id);
    expect(assigned).toHaveLength(1);
    expect(assigned[0]).toMatchObject({ kind: 'CapaAssigned', title: `${c.number}: du er ansvarlig` });

    // Another site cannot see it.
    await as(api, USERS.inspectorPl);
    await expect(api.getCapa(c.id)).rejects.toMatchObject({ status: 404 });

    // The owner edits; the due date is the manager's; stale versions are refused.
    await as(api, USERS.inspectorDk);
    const edit = { version: c.version, title: c.title, problem: c.problem, rootCause: 'Mould too cold.', severity: c.severity, supplierId: null, supplierEscalated: false, supplierReference: null };
    await expect(api.updateCapa(c.id, { ...edit, dueDate: addDays(todayIso(), 60) })).rejects.toMatchObject({ status: 403 });
    c = await api.updateCapa(c.id, edit);
    await expect(api.updateCapa(c.id, edit)).rejects.toMatchObject({ status: 409 });

    await expect(api.submitCapa(c.id, { version: c.version })).rejects.toMatchObject({ status: 400 });
    c = await api.startCapa(c.id, { version: c.version });
    c = await api.addCapaAction(c.id, { kind: 'Corrective', description: 'Pre-heat the mould.' });
    c = await api.addCapaAction(c.id, { kind: 'Containment', description: 'Sort the stock.', ownerId: USERS.production });
    expect(c.actions.map((a) => a.kind)).toEqual(['Containment', 'Corrective']);
    expect((await capaNotifications(api, USERS.production, c.id))[0]?.kind).toBe('CapaActionAssigned');
    await as(api, USERS.inspectorDk);
    await expect(api.submitCapa(c.id, { version: c.version })).rejects.toMatchObject({ status: 400 });

    // The action owner completes their own action.
    await as(api, USERS.production);
    c = await api.completeCapaAction(c.id, c.actions[0]!.id, { done: true, note: 'Done.' });
    await as(api, USERS.inspectorDk);
    c = await api.completeCapaAction(c.id, c.actions[1]!.id, { done: true });
    c = await api.submitCapa(c.id, { version: c.version, comment: 'Two weeks without cracks.' });
    expect(c.status).toBe('Verification');
    await expect(api.closeCapa(c.id, { version: c.version, comment: 'x' })).rejects.toMatchObject({ status: 403 });
    expect((await capaNotifications(api, USERS.managerDk, c.id)).map((n) => n.kind)).toContain('CapaVerification');

    c = await api.returnCapa(c.id, { version: c.version, comment: 'Show the log.' });
    expect(c.status).toBe('InProgress');
    await as(api, USERS.inspectorDk);
    c = await api.submitCapa(c.id, { version: c.version });
    await as(api, USERS.managerDk);
    await expect(api.closeCapa(c.id, { version: c.version })).rejects.toMatchObject({ status: 400 });
    c = await api.closeCapa(c.id, { version: c.version, comment: 'No cracks in four weeks.' });
    expect(c).toMatchObject({ status: 'Closed', closedByName: 'Mette Holm', can: { canEdit: false, canVerify: false } });
    expect((await capaNotifications(api, USERS.inspectorDk, c.id)).map((n) => n.kind)).toEqual(expect.arrayContaining(['CapaAssigned', 'CapaReturned', 'CapaClosed']));

    await as(api, USERS.managerDk);
    expect((await api.getCapas({ defectId: defect.id })).items).toHaveLength(1);
    const csv = await (await api.exportCapas({ status: 'Closed' })).blob.text();
    expect(csv).toContain(c.number);
    await as(api, USERS.admin);
    const audit = await api.getAudit({ entityType: 'Capa', entityId: c.id });
    expect(audit.items.map((a) => a.action)).toEqual(expect.arrayContaining(['Created', 'Action done', 'Closed']));
  });

  it('validates owners and due dates and deletes open CAPAs', async () => {
    const api = await as(createMockApi(), USERS.managerDk);
    await expect(api.createCapa({ title: 'T', problem: 'P' })).rejects.toMatchObject({ status: 400 });
    await expect(api.createCapa({ siteId: DK, title: 'T', problem: 'P', ownerId: USERS.inspectorPl })).rejects.toMatchObject({ status: 400 });
    await expect(api.createCapa({ siteId: DK, title: 'T', problem: 'P', dueDate: addDays(todayIso(), -1) })).rejects.toMatchObject({ status: 400 });
    const c = await api.createCapa({ siteId: DK, title: 'Label printer misaligned', problem: 'Labels print 3 mm off.' });
    expect(c.dueDate).toBe(addDays(todayIso(), 30));
    expect(c.ownerName).toBe('Mette Holm');
    expect(c.can.canDelete).toBe(true);
    await as(api, USERS.inspectorDk);
    await expect(api.deleteCapa(c.id)).rejects.toMatchObject({ status: 403 });
    await as(api, USERS.managerDk);
    await api.deleteCapa(c.id);
    await expect(api.getCapa(c.id)).rejects.toMatchObject({ status: 404 });
  });

  it('sends due-soon and overdue reminders once per due date', async () => {
    const api = await as(createMockApi(), USERS.managerDk);
    let c = await api.createCapa({ siteId: DK, title: 'Glue line skips', problem: 'Glue missing.', ownerId: USERS.inspectorDk, dueDate: addDays(todayIso(), 2) });
    c = await api.addCapaAction(c.id, { description: 'Clean the nozzle daily.', ownerId: USERS.production, dueDate: addDays(todayIso(), 1) });
    const db = (api as ReturnType<typeof createMockApi>).ctx.db;
    runCapaReminders(db);
    runCapaReminders(db);
    expect((await capaNotifications(api, USERS.inspectorDk, c.id)).filter((n) => n.kind === 'CapaDueSoon')).toHaveLength(1);
    expect((await capaNotifications(api, USERS.production, c.id)).filter((n) => n.kind === 'CapaActionDueSoon')).toHaveLength(1);

    const later = addDays(todayIso(), 5);
    runCapaReminders(db, later);
    runCapaReminders(db, later);
    expect((await capaNotifications(api, USERS.inspectorDk, c.id)).filter((n) => n.kind === 'CapaOverdue')).toHaveLength(1);
    expect((await capaNotifications(api, USERS.managerDk, c.id)).filter((n) => n.kind === 'CapaOverdue')).toHaveLength(1);
    expect((await capaNotifications(api, USERS.production, c.id)).filter((n) => n.kind === 'CapaActionOverdue')).toHaveLength(1);
  });

  it('serves the supplier escalation text and lets admins change it', async () => {
    const api = await as(createMockApi(), USERS.inspectorDk);
    expect((await api.getSupplierEscalationText()).text.en).toContain('supplier');
    await expect(api.saveSupplierEscalationText({ en: 'Call them.' })).rejects.toMatchObject({ status: 403 });
    await as(api, USERS.admin);
    await expect(api.saveSupplierEscalationText({ en: ' ' })).rejects.toMatchObject({ status: 400 });
    await api.saveSupplierEscalationText({ en: 'Call them.', da: 'Ring til dem.' });
    await as(api, USERS.inspectorDk);
    expect((await api.getSupplierEscalationText()).text).toMatchObject({ en: 'Call them.', da: 'Ring til dem.', pl: null });
    const jobs = await as(api, USERS.admin).then((a) => a.runJobs());
    expect(jobs.map((j) => j.name)).toContain('CAPA reminders');
  });
});
