import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { USERS } from '../../test/renderApp';
import type { Api } from '../api';
import { REPORTING_DATASETS } from './reportingDatasets';

const DK = '5a000000-0000-4000-8000-000000000001';
const incoming = '1b000000-0000-4000-8000-000000000001';

async function as(api: Api, userId: string) {
  await api.devLogin(userId);
  return api;
}

const yearsAgo = (n: number) => new Date(Date.now() - n * 366 * 86_400_000).toISOString();

describe('mock API: e-mail settings (P03)', () => {
  it('shows test mode, keeps a test e-mail in the outbox and refuses to send again', async () => {
    const api = createMockApi();
    await as(api, USERS.admin);
    const status = await api.getEmailStatus();
    expect(status).toMatchObject({ provider: 'Outbox', maxAttempts: 5, retryMinutes: [5, 15, 60, 240], problems: [] });

    await expect(api.sendTestEmail('not an address')).rejects.toMatchObject({ status: 400, problem: { errors: { to: [expect.any(String)] } } });
    const test = await api.sendTestEmail();
    expect(test).toMatchObject({ sent: false, queued: true });
    const outbox = await api.getOutbox();
    expect(outbox[0]).toMatchObject({ id: test.outboxId, subject: 'DAFA Quality: test e-mail', status: 'Waiting', attempts: 0, nextAttemptAt: null });
    expect((await api.getEmailStatus()).waiting).toBe(status.waiting + 1);
    expect((await api.getAudit({ action: 'Test e-mail' })).items).toHaveLength(1);

    await expect(api.retryEmail(test.outboxId)).rejects.toMatchObject({ status: 409 });
    await expect(api.retryFailedEmails()).rejects.toMatchObject({ status: 409 });

    await as(api, USERS.managerDk);
    await expect(api.getEmailStatus()).rejects.toMatchObject({ status: 403 });
    await expect(api.sendTestEmail()).rejects.toMatchObject({ status: 403 });
  });
});

describe('mock API: reporting API keys (P11)', () => {
  it('makes a key that is shown once, scoped by site, and revokes and deletes it', async () => {
    const api = createMockApi();
    await as(api, USERS.admin);
    const overview = await api.getReporting();
    expect(overview.basePath).toBe('/api/reporting/v1');
    expect(overview.datasets.map((d) => d.name)).toEqual(['inspections', 'defects', 'capas', 'ncrs', 'complaints', 'self-inspections', 'supplier-scores', 'sites', 'suppliers', 'customers']);
    expect(overview.datasets.find((d) => d.name === 'complaints')?.dateColumn).toBe('receivedOn');
    expect(overview.keys).toEqual([]);

    await expect(api.createReportingKey({ name: ' ', siteIds: [], expiresInDays: 365 })).rejects.toMatchObject({ status: 400 });
    await expect(api.createReportingKey({ name: 'X', siteIds: [], expiresInDays: 731 })).rejects.toMatchObject({ status: 400 });
    await expect(api.createReportingKey({ name: 'X', siteIds: ['nope'], expiresInDays: 30 })).rejects.toMatchObject({ status: 400 });

    const created = await api.createReportingKey({ name: 'Power BI DK', siteIds: [DK], expiresInDays: 90 });
    expect(created.secret).toMatch(/^dqr_[a-z2-9]{8}_[A-Za-z0-9_-]{43}$/);
    expect(created.secret.startsWith(created.key.prefix + '_')).toBe(true);
    expect(created.key).toMatchObject({ name: 'Power BI DK', siteCodes: ['DK'], status: 'Active', createdByName: 'Sara Dahl' });
    // The secret is never returned again.
    const listed = await api.getReporting();
    expect(JSON.stringify(listed)).not.toContain(created.secret);
    await expect(api.createReportingKey({ name: 'Power BI DK', siteIds: [], expiresInDays: 90 })).rejects.toMatchObject({ status: 400, problem: { errors: { name: ['Another active key has this name.'] } } });

    await expect(api.deleteReportingKey(created.key.id)).rejects.toMatchObject({ status: 409 });
    expect((await api.revokeReportingKey(created.key.id)).status).toBe('Revoked');
    await api.deleteReportingKey(created.key.id);
    expect((await api.getReporting()).keys).toEqual([]);
    const audit = (await api.getAudit({ entityType: 'ReportingApiKey' })).items.map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['Key created', 'Key revoked', 'Key deleted']));

    await as(api, USERS.managerDk);
    await expect(api.getReporting()).rejects.toMatchObject({ status: 403 });
  });

  it('lists the same datasets and columns as the server', () => {
    const inspections = REPORTING_DATASETS.find((d) => d.name === 'inspections')!;
    expect(inspections.columns[0]).toMatchObject({ name: 'id', type: 'text' });
    expect(inspections.columns.find((c) => c.name === 'createdAt')).toMatchObject({ type: 'datetime', description: '(UTC)' });
    expect(REPORTING_DATASETS.find((d) => d.name === 'supplier-scores')!.columns.map((c) => c.name)).toContain('rating');
  });
});

describe('mock API: AI assistance (P24)', () => {
  it('is off until an administrator switches it on, and hidden from supplier users', async () => {
    const api = createMockApi();
    await as(api, USERS.inspectorDk);
    expect(await api.getAiStatus()).toEqual({ enabled: false, defectSuggestions: false, rootCauseSuggestions: false, demo: false });
    await expect(api.suggestDefectTypes({ inspectionId: 'x', text: 'scratches' })).rejects.toMatchObject({ status: 409 });

    await as(api, USERS.admin);
    expect(await api.getAiAdmin()).toMatchObject({ provider: 'Demo', configured: true, demo: true, enabled: false });
    expect((await api.testAi()).ok).toBe(true);
    await api.saveAiSettings({ enabled: true, defectSuggestions: true, rootCauseSuggestions: false });
    expect((await api.getAudit({ action: 'AI assistance' })).items[0]?.changes.map((c) => c.field)).toEqual(['Enabled', 'Root-cause suggestions']);

    await as(api, USERS.inspectorDk);
    expect(await api.getAiStatus()).toEqual({ enabled: true, defectSuggestions: true, rootCauseSuggestions: false, demo: true });

    await as(api, USERS.supplierVistula);
    await expect(api.getAiStatus()).rejects.toMatchObject({ status: 403 });
    await expect(api.suggestDefectTypes({ inspectionId: 'x', text: 'scratches' })).rejects.toMatchObject({ status: 403 });

    await as(api, USERS.managerDk);
    await expect(api.getAiAdmin()).rejects.toMatchObject({ status: 403 });
  });

  it('suggests defect types from the text, a root cause on a CAPA, and audits what was accepted', async () => {
    const api = createMockApi();
    await as(api, USERS.admin);
    await api.saveAiSettings({ enabled: true, defectSuggestions: true, rootCauseSuggestions: true });

    await as(api, USERS.inspectorDk);
    const lookups = await api.getLookups();
    const type = lookups.inspectionTypes.find((t) => t.code === 'InLine')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1, siteId: DK })).items[0]!;
    const template = (await api.matchTemplates(type.id))[0]!;
    const inspection = await api.createInspection({ inspectionTypeId: type.id, templateId: template.id, orderId: order.id, lotSize: 20 });

    await expect(api.suggestDefectTypes({ inspectionId: inspection.id, text: 'ab' })).rejects.toMatchObject({ status: 400 });
    const s = await api.suggestDefectTypes({ inspectionId: inspection.id, text: 'Deep scratches on the visible face' });
    expect(s.demo).toBe(true);
    // In the user's language: Jonas Berg uses Danish.
    expect(s.suggestions[0]).toMatchObject({ code: 'SUR-01', reason: 'Demo-forslag: beskrivelsen nævner "scratches".' });

    // Another site's inspector cannot ask on this inspection.
    await as(api, USERS.inspectorPl);
    await expect(api.suggestDefectTypes({ inspectionId: inspection.id, text: 'scratches' })).rejects.toMatchObject({ status: 403 });

    await as(api, USERS.inspectorDk);
    await api.recordAiAccepted({ kind: 'defectType', entityType: 'Inspection', entityId: inspection.id, text: 'SUR-01 Scratches or marks', edited: false });
    await as(api, USERS.managerDk);
    const due = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const capa = await api.createCapa({ siteId: DK, title: 'Short gaskets', problem: 'Cut too short', severity: 'Major', ownerId: USERS.managerDk, dueDate: due });
    const root = await api.suggestRootCause(capa.id, 'New cutting die since May');
    expect(root.demo).toBe(true);
    expect(root.whys).toHaveLength(5);
    expect(root.actions.map((a) => a.kind)).toEqual(['Containment', 'Corrective', 'Preventive']);
    await api.recordAiAccepted({ kind: 'rootCause', entityType: 'Capa', entityId: capa.id, text: root.rootCause, edited: true });
    await expect(api.recordAiAccepted({ kind: 'other' as never, entityType: 'Capa', entityId: capa.id, text: 'x', edited: false })).rejects.toMatchObject({ status: 400 });

    await as(api, USERS.admin);
    const accepted = (await api.getAudit({ action: 'AI suggestion accepted' })).items;
    expect(accepted.map((a) => a.text)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Defect type accepted as suggested on .* \(demo suggestion\): SUR-01/), expect.stringMatching(/^Root cause accepted after editing on CAPA-/)]),
    );
    expect((await api.getAiAdmin()).acceptedLast30Days).toBe(2);
  });
});

describe('mock API: complaints and self-inspections in search and retention (batch H loose ends)', () => {
  it('finds complaints and self-inspections, scoped by site and supplier', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    const complaint = await api.createComplaint({ siteId: DK, customerName: 'Nordic Ventilation A/S', itemNo: 'G-100', description: 'Gaskets too short', severity: 'Major' });
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items.find((o) => o.supplierNumber === 'S-1004')!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    const self = await api.createSelfInspection({ orderId: order.id, templateId: template.id });

    const found = await api.search(complaint.number);
    expect(found.groups.find((g) => g.kind === 'complaints')?.items[0]).toMatchObject({ id: complaint.id, link: `/complaints/${complaint.id}`, status: 'Open', siteCode: 'DK' });
    const selfFound = await api.search(self.number);
    expect(selfFound.groups.find((g) => g.kind === 'selfInspections')?.items[0]).toMatchObject({ id: self.id, link: `/self-inspections/${self.id}`, siteCode: 'DK' });
    expect(selfFound.groups.find((g) => g.kind === 'selfInspections')?.items[0]?.subtitle).toContain('Vistula');

    // Another site's inspector sees neither.
    await as(api, USERS.inspectorPl);
    expect((await api.search(complaint.number)).groups.find((g) => g.kind === 'complaints')).toBeUndefined();
    expect((await api.search(self.number)).groups.find((g) => g.kind === 'selfInspections')).toBeUndefined();

    // The supplier sees its own self-inspection without the supplier name or DAFA site; never complaints.
    await as(api, USERS.supplierVistula);
    const own = await api.search(self.number);
    expect(own.groups.map((g) => g.kind)).toEqual(['selfInspections']);
    expect(own.groups[0]!.items[0]).toMatchObject({ id: self.id, siteCode: null });
    expect(own.groups[0]!.items[0]!.subtitle).not.toContain('Vistula');
    expect((await api.search(complaint.number)).groups).toEqual([]);
    await as(api, USERS.supplierBaltic);
    expect((await api.search(self.number)).groups).toEqual([]);
  });

  it('removes closed complaints and reviewed self-inspections after their period, and keeps their audit stubs', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    let c = await api.createComplaint({ siteId: DK, customerName: 'Nordic Ventilation A/S', itemNo: 'G-100', description: 'Gaskets too short', severity: 'Minor' });
    c = await api.startComplaint(c.id, c.version);
    c = await api.respondComplaint(c.id, { version: c.version, justified: false, response: 'Within tolerance.' });
    c = await api.closeComplaint(c.id, { version: c.version, comment: 'Accepted.' });
    const open = await api.createComplaint({ siteId: DK, customerName: 'Fyn Industri A/S', itemNo: 'G-100', description: 'Still open', severity: 'Minor' });
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items.find((o) => o.supplierNumber === 'S-1004')!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    const self = await api.createSelfInspection({ orderId: order.id, templateId: template.id });
    const cancelled = await api.cancelSelfInspection(self.id, { version: self.version, comment: 'Order cancelled' });
    const assigned = await api.createSelfInspection({ orderId: order.id, templateId: template.id });

    // Eleven years later (moved back in the mock's data).
    const db = api.ctx.db;
    db.complaints.find((x) => x.id === c.id)!.closedAt = yearsAgo(11);
    db.complaints.find((x) => x.id === open.id)!.createdAt = yearsAgo(11);
    const row = db.selfInspections.find((x) => x.id === cancelled.id)!;
    row.updatedAt = yearsAgo(11);
    row.reviewedAt = null;
    db.selfInspections.find((x) => x.id === assigned.id)!.updatedAt = yearsAgo(11);

    await as(api, USERS.admin);
    const overview = await api.getRetention();
    expect(overview.settings).toMatchObject({ complaintYears: 10, selfInspectionYears: 10 });
    expect(overview.preview.next).toMatchObject({ complaints: 1, selfInspections: 1 });
    await expect(api.saveRetention({ ...overview.settings, complaintYears: 0, types: [] })).rejects.toMatchObject({ status: 400 });
    await api.saveRetention({ ...overview.settings, deletionEnabled: true, types: [] });
    const run = await api.runRetention();
    expect(run.removed).toMatchObject({ complaints: 1, selfInspections: 1 });
    expect(run.message).toContain('1 customer complaint');
    expect(db.complaints.map((x) => x.id)).toEqual([open.id]);
    expect(db.selfInspections.map((x) => x.id)).toEqual([assigned.id]);
    const stubs = (await api.getAudit({ action: 'Deleted by retention' })).items.map((a) => a.text);
    expect(stubs).toEqual(expect.arrayContaining([expect.stringMatching(/^Customer complaint CC-/), expect.stringMatching(/^Supplier self-inspection SSI-/)]));
  });
});
