import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { USERS } from '../../test/renderApp';
import { approvedIncoming, as } from '../../test/supplierFixtures';

describe('mock API supplier access (T19)', () => {
  it('keeps supplier users out of every internal endpoint', async () => {
    const api = createMockApi();
    await as(api, USERS.supplierVistula);
    const me = await api.getMe();
    expect(me).toMatchObject({ isExternal: true, roles: ['Supplier'], supplierName: 'Vistula Foam sp. z o.o.', seesAllSites: false });
    for (const call of [() => api.getInspections(), () => api.getDefects(), () => api.getCapas(), () => api.getQualityDashboard(), () => api.getTemplates(), () => api.searchOrders(), () => api.getAudit(), () => api.getUsers(), () => api.getSupplierScorecard()]) {
      await expect(call()).rejects.toMatchObject({ status: 403 });
    }
    // Lookups: no sites, users or exchange rates, and only their own supplier.
    const lookups = await api.getLookups();
    expect(lookups.sites).toEqual([]);
    expect(lookups.users).toEqual([]);
    expect(lookups.fxRates).toEqual([]);
    expect(lookups.suppliers.map((s) => s.number)).toEqual(['S-1004']);
    // Internal users cannot use the supplier portal.
    await as(api, USERS.admin);
    await expect(api.getSupplierSummary()).rejects.toMatchObject({ status: 403 });
  });

  it('shows a shared inspection only to its own supplier, without other suppliers\' defects and photos', async () => {
    const api = createMockApi();
    const { inspection, own, other } = await approvedIncoming(api);
    expect(inspection.can.canShare).toBe(true);
    await as(api, USERS.supplierVistula);
    // Not shared yet: invisible.
    expect((await api.getSupplierInspections()).total).toBe(0);
    await expect(api.getSupplierInspection(inspection.id)).rejects.toMatchObject({ status: 404 });

    await as(api, USERS.inspectorPl);
    await expect(api.shareInspection(inspection.id, { version: inspection.version, shared: true })).rejects.toMatchObject({ status: expect.any(Number) });
    await as(api, USERS.admin);
    const shared = await api.shareInspection(inspection.id, { version: inspection.version, shared: true });
    expect(shared.sharedWithSupplierAt).not.toBeNull();
    expect(shared.sharedWithSupplierByName).toBe('Sara Dahl');
    await expect(api.shareInspection(inspection.id, { version: inspection.version, shared: false })).rejects.toMatchObject({ status: 409 });

    await as(api, USERS.supplierVistula);
    const bell = await api.getNotifications();
    expect(bell.items[0]).toMatchObject({ kind: 'InspectionShared', link: `/inspections/${inspection.id}` });
    const view = await api.getSupplierInspection(inspection.id);
    expect(view.defects.map((d) => d.id)).toEqual([own]);
    expect(view.photos.map((p) => p.id)).toEqual(['p-own']);
    expect(JSON.stringify(view)).not.toMatch(/cost|inspectorName|approvedByName|Sara Dahl/i);
    expect(api.supplierPhotoUrl(inspection.id, 'p-own')).toContain('AAAA');
    expect(api.supplierPhotoUrl(inspection.id, 'p-other')).toBe('');
    expect(api.photoUrl(inspection.id, 'p-own')).toBe('');
    expect((await api.getSupplierDefects()).items.map((d) => d.id)).toEqual([own]);
    expect((await api.getSupplierDefects()).items.map((d) => d.id)).not.toContain(other);
    expect((await api.getSupplierSummary()).inspectionsFailed).toBe(1);

    // Another supplier sees nothing of it.
    await as(api, USERS.supplierBaltic);
    await expect(api.getSupplierInspection(inspection.id)).rejects.toMatchObject({ status: 404 });
    expect(api.supplierPhotoUrl(inspection.id, 'p-own')).toBe('');
    expect((await api.getSupplierInspections()).items.map((x) => x.id)).not.toContain(inspection.id);

    // Withdrawn: gone again.
    await as(api, USERS.admin);
    await api.shareInspection(inspection.id, { version: shared.version, shared: false });
    await as(api, USERS.supplierVistula);
    await expect(api.getSupplierInspection(inspection.id)).rejects.toMatchObject({ status: 404 });
  });

  it('lets the supplier answer an escalated CAPA and manage only their own actions', async () => {
    const api = createMockApi();
    const { inspection, own } = await approvedIncoming(api);
    await api.shareInspection(inspection.id, { version: inspection.version, shared: true });
    let capa = await api.createCapa({ defectId: own });
    const dafaAction = (await api.addCapaAction(capa.id, { kind: 'Containment', description: 'Block the stock.' })).actions[0]!;

    // Not escalated yet: not found for the supplier.
    await as(api, USERS.supplierVistula);
    await expect(api.getSupplierCapa(capa.id)).rejects.toMatchObject({ status: 404 });

    await as(api, USERS.admin);
    capa = await api.getCapa(capa.id);
    capa = await api.updateCapa(capa.id, { version: capa.version, title: capa.title, problem: capa.problem, rootCause: null, severity: capa.severity, supplierId: capa.supplierId, supplierEscalated: true, supplierReference: null });

    await as(api, USERS.supplierVistula);
    expect((await api.getNotifications()).items.some((n) => n.kind === 'CapaEscalated' && n.link === `/capa/${capa.id}`)).toBe(true);
    let view = await api.getSupplierCapa(capa.id);
    expect(view).toMatchObject({ contactName: 'Sara Dahl', inspectionId: inspection.id, can: { canRespond: true, canEditActions: true } });
    expect(view.actions[0]).toMatchObject({ id: dafaAction.id, mine: false });
    await expect(api.respondSupplierCapa(capa.id, { version: 'stale', supplierReference: null, supplierResponse: 'x' })).rejects.toMatchObject({ status: 409 });
    view = await api.respondSupplierCapa(capa.id, { version: view.version, supplierReference: '8D-77', supplierResponse: 'Cutting blade replaced.' });
    expect(view).toMatchObject({ supplierReference: '8D-77', supplierResponse: 'Cutting blade replaced.' });
    view = await api.addSupplierCapaAction(capa.id, { kind: 'Corrective', description: 'New blade every shift.' });
    const mine = view.actions.find((a) => a.mine)!;
    view = await api.completeSupplierCapaAction(capa.id, mine.id, { done: true, note: 'Done.' });
    expect(view.actions.find((a) => a.id === mine.id)?.done).toBe(true);
    await expect(api.completeSupplierCapaAction(capa.id, dafaAction.id, { done: true })).rejects.toMatchObject({ status: 403 });
    await expect(api.updateSupplierCapaAction(capa.id, dafaAction.id, { description: 'changed' })).rejects.toMatchObject({ status: 403 });
    await expect(api.deleteSupplierCapaAction(capa.id, dafaAction.id)).rejects.toMatchObject({ status: 403 });

    // Another supplier: not found, for reading and writing.
    await as(api, USERS.supplierBaltic);
    await expect(api.getSupplierCapa(capa.id)).rejects.toMatchObject({ status: 404 });
    await expect(api.respondSupplierCapa(capa.id, { version: view.version, supplierReference: null, supplierResponse: 'x' })).rejects.toMatchObject({ status: 404 });

    // DAFA sees the answer and was notified; the supplier never verifies or closes.
    await as(api, USERS.admin);
    const internal = await api.getCapa(capa.id);
    expect(internal.supplierResponse).toBe('Cutting blade replaced.');
    expect(internal.history.map((h) => h.action)).toEqual(expect.arrayContaining(['Supplier response', 'Supplier reference', 'Action added', 'Action done']));
    expect((await api.getNotifications()).items.some((n) => n.kind === 'CapaSupplierUpdate')).toBe(true);
  });

  it('invites a supplier user with a single-use link and revokes old links', async () => {
    const api = createMockApi();
    await as(api, USERS.admin);
    const vistula = (await api.getLookups()).suppliers.find((s) => s.number === 'S-1004')!;
    const invited = await api.inviteSupplierUser({ name: 'Ewa Nowicka', email: 'ewa@vistula.example.com', supplierId: vistula.id, language: 'pl' });
    expect(invited).toMatchObject({ isExternal: true, roles: ['Supplier'], invitation: 'Pending', supplierName: vistula.name });
    await expect(api.inviteSupplierUser({ name: 'Again', email: 'EWA@vistula.example.com', supplierId: vistula.id })).rejects.toMatchObject({ status: 409 });
    const mail = (await api.getOutbox())[0]!;
    expect(mail.to).toBe('ewa@vistula.example.com');
    expect(mail.subject).toBe('DAFA Quality: Zaproszenie do DAFA Quality');
    const first = /token=([A-Za-z0-9_-]{43})/.exec(mail.body)![1]!;

    // A new invitation replaces the first link.
    await api.resendInvitation(invited.id);
    const second = /token=([A-Za-z0-9_-]{43})/.exec((await api.getOutbox())[0]!.body)![1]!;
    expect(second).not.toBe(first);
    await api.logout();
    expect(await api.checkInvitation(first)).toMatchObject({ valid: false, name: null });
    expect(await api.checkInvitation('nonsense')).toMatchObject({ valid: false });
    expect(await api.checkInvitation(second)).toMatchObject({ valid: true, name: 'Ewa Nowicka', supplierName: vistula.name, language: 'pl' });
    await expect(api.acceptInvitation(first)).rejects.toMatchObject({ status: 400 });
    const me = await api.acceptInvitation(second);
    expect(me).toMatchObject({ name: 'Ewa Nowicka', isExternal: true, language: 'pl' });
    await api.logout();
    await expect(api.acceptInvitation(second)).rejects.toMatchObject({ status: 400 });

    await as(api, USERS.admin);
    expect((await api.getUsers()).find((u) => u.id === invited.id)?.invitation).toBe('Accepted');
    expect((await api.getAudit()).items.map((a) => a.action)).toEqual(expect.arrayContaining(['Invited', 'Invitation accepted']));
  });

  it('enforces the admin rules: admins only, not yourself, not the last admin', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    await expect(api.getUsers()).rejects.toMatchObject({ status: 403 });
    await as(api, USERS.admin);
    const users = await api.getUsers();
    expect(users.some((u) => u.isExternal)).toBe(true);
    await expect(api.setUserActive(USERS.admin, false)).rejects.toMatchObject({ status: 409 });
    await expect(api.updateUser(USERS.admin, { roles: ['QcManager'] })).rejects.toMatchObject({ status: 409 });
    await expect(api.updateUser(USERS.inspectorDk, { roles: ['Supplier'] })).rejects.toMatchObject({ status: 400 });

    const jonas = await api.updateUser(USERS.inspectorDk, { roles: ['Inspector', 'QcManager'], siteIds: ['5a000000-0000-4000-8000-000000000001', '5a000000-0000-4000-8000-000000000002'] });
    expect(jonas.roles).toEqual(['Inspector', 'QcManager']);
    expect((await api.getAudit({ entityType: 'User', entityId: USERS.inspectorDk })).items[0]?.text).toMatch(/roles Inspector → Inspector, QcManager, sites DK → DK, PL/);

    // A second admin can take the role away from the first, but not from themself.
    await api.updateUser(USERS.management, { roles: ['Management', 'Admin'] });
    await as(api, USERS.management);
    await api.updateUser(USERS.admin, { roles: ['QcManager'] });
    await expect(api.updateUser(USERS.management, { roles: ['Management'] })).rejects.toMatchObject({ status: 409 });

    // Deactivated users cannot sign in, and their open invitations stop working.
    await api.setUserActive(USERS.supplierBaltic, false);
    await expect(api.devLogin(USERS.supplierBaltic)).rejects.toMatchObject({ status: 404 });
  });
});
