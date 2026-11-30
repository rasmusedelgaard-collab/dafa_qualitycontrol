import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { USERS } from '../../test/renderApp';
import type { Api } from '../api';
import type { Inspection } from '../types';

const incoming = '1b000000-0000-4000-8000-000000000001';

async function as(api: Api, userId: string) {
  await api.devLogin(userId);
  return api;
}

/** An incoming inspection by Jonas (DK), answered and submitted; with a critical defect it computes Fail. */
async function submitted(api: Api, failed: boolean, supplierNumber?: string): Promise<Inspection> {
  await as(api, USERS.inspectorDk);
  const orders = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items;
  const order = supplierNumber ? orders.find((o) => o.supplierNumber === supplierNumber)! : orders[0]!;
  const template = (await api.matchTemplates(incoming, null))[0]!;
  let i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id, lotSize: 500 });
  for (const itemId of ['coa', 'label', 'packaging']) i = await api.answer(i.id, itemId, { outcome: 'Pass' });
  i = await api.answer(i.id, 'hardness', { numberValue: 70 });
  if (failed) i = await api.addDefect(i.id, { description: 'Cracked flange', severity: 'Critical', quantity: 1 });
  return api.submitInspection(i.id, i.version);
}

describe('mock API: second approvals (P22)', () => {
  it('asks another person to confirm a result changed to a better one', async () => {
    const api = createMockApi();
    let i = await submitted(api, true);
    expect(i.computedResult).toBe('Fail');
    await as(api, USERS.managerDk);
    i = await api.approveInspection(i.id, { version: i.version, result: 'Pass', comment: 'Flange checked again: cosmetic only.' });
    expect(i).toMatchObject({ status: 'SecondApproval', result: 'Pass', secondApprovalReasons: ['Override'] });
    expect(i.can.canSecondApprove).toBe(false);
    // The first approver cannot give the second approval.
    await expect(api.approveInspection(i.id, { version: i.version })).rejects.toMatchObject({ status: 403 });

    await as(api, USERS.admin);
    expect((await api.getApprovalSummary()).secondApprovals).toBe(1);
    i = await api.getInspection(i.id);
    expect(i.can.canSecondApprove).toBe(true);
    i = await api.approveInspection(i.id, { version: i.version, comment: 'Agreed.' });
    expect(i.status).toBe('Approved');
    expect(i.approvals?.map((a) => [a.level, a.decision, a.result])).toEqual([
      [1, 'Approved', 'Pass'],
      [2, 'Approved', 'Pass'],
    ]);
  });

  it('returns the inspection with the computed result when the second approver disagrees', async () => {
    const api = createMockApi();
    let i = await submitted(api, true);
    await as(api, USERS.managerDk);
    i = await api.approveInspection(i.id, { version: i.version, result: 'Pass', comment: 'Looks fine.' });
    await as(api, USERS.admin);
    i = await api.returnInspection(i.id, { version: i.version, comment: 'Critical defect: keep Fail.' });
    expect(i).toMatchObject({ status: 'Returned', result: 'Fail', returnComment: 'Critical defect: keep Fail.' });
  });
});

describe('mock API: re-inspection (P01)', () => {
  it('links a re-inspection to a failed inspection and keeps it out of the KPIs', async () => {
    const api = createMockApi();
    let original = await submitted(api, true);
    await as(api, USERS.managerDk);
    original = await api.approveInspection(original.id, { version: original.version });
    expect(original).toMatchObject({ status: 'Approved', result: 'Fail' });

    await as(api, USERS.inspectorDk);
    original = await api.getInspection(original.id);
    expect(original.can.canReinspect).toBe(true);
    const re = await api.reinspect(original.id);
    expect(re).toMatchObject({ status: 'InProgress', templateId: original.templateId, templateVersion: original.templateVersion, lotSize: original.lotSize, orderNo: original.orderNo });
    expect(re.original).toMatchObject({ id: original.id, number: original.number, result: 'Fail' });
    expect((await api.getInspection(original.id)).reinspections?.map((x) => x.id)).toEqual([re.id]);
    // One open re-inspection at a time.
    await expect(api.reinspect(original.id)).rejects.toMatchObject({ status: 409 });
    // The register filter.
    const only = await api.getInspections({ reinspection: 'only', pageSize: 200 });
    expect(only.items.map((x) => x.id)).toEqual([re.id]);
    expect(only.items[0]!.originalNumber).toBe(original.number);
    expect((await api.getInspections({ reinspection: 'exclude', pageSize: 200 })).items.some((x) => x.id === re.id)).toBe(false);
  });

  it('does not offer a re-inspection of a passed inspection without held defects', async () => {
    const api = createMockApi();
    let i = await submitted(api, false);
    await as(api, USERS.managerDk);
    i = await api.approveInspection(i.id, { version: i.version });
    expect(i.result).toBe('Pass');
    expect(i.can.canReinspect).toBe(false);
    await expect(api.reinspect(i.id)).rejects.toMatchObject({ status: 403 });
  });
});

describe('mock API: AQL switching (P06)', () => {
  it('moves a supplier to tightened inspection after two lots not accepted, and an admin can set it back', async () => {
    const api = createMockApi();
    let supplierId = '';
    for (let n = 0; n < 2; n++) {
      const i = await submitted(api, true, 'S-1002');
      supplierId = i.supplierId!;
      expect(i.samplingSeverity).toBe('Normal');
      await as(api, USERS.managerDk);
      await api.approveInspection(i.id, { version: i.version });
    }
    await as(api, USERS.managerDk);
    let sampling = await api.getSupplierSampling(supplierId);
    expect(sampling.canOverride).toBe(false);
    const state = sampling.states.find((s) => s.inspectionTypeId === incoming)!;
    expect(state).toMatchObject({ severity: 'Tightened', lotCount: 2 });
    expect(sampling.events.some((e) => e.kind === 'Switch' && e.severityAfter === 'Tightened')).toBe(true);
    await expect(api.overrideSampling(state.id, { version: state.version, severity: 'Normal', reason: 'Supplier fixed the press.' })).rejects.toMatchObject({ status: 403 });

    // The next inspection starts under tightened inspection.
    const next = await submitted(api, false, 'S-1002');
    expect(next.samplingSeverity).toBe('Tightened');

    await as(api, USERS.admin);
    await expect(api.overrideSampling(state.id, { version: state.version, severity: 'Normal', reason: ' ' })).rejects.toMatchObject({ status: 400 });
    sampling = await api.overrideSampling(state.id, { version: state.version, severity: 'Normal', reason: 'Supplier fixed the press.' });
    expect(sampling.states.find((s) => s.id === state.id)?.severity).toBe('Normal');
    expect(sampling.events[0]).toMatchObject({ kind: 'Override', severityAfter: 'Normal' });
  });
});

describe('mock API: NCR (P14)', () => {
  it('runs open, review, decision and closure, and shows the supplier only a shared NCR', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    const { sites, suppliers } = await api.getLookups();
    const dk = sites.find((s) => s.code === 'DK')!;
    const baltic = suppliers.find((s) => s.number === 'S-1002')!;
    let n = await api.createNcr({ siteId: dk.id, supplierId: baltic.id, itemNo: 'RB-200', itemName: 'Rubber gasket', quantity: 120, unit: 'pcs', location: 'Quarantine A3', description: 'Shore hardness too low.' });
    expect(n).toMatchObject({ status: 'Open', siteCode: 'DK', supplierName: baltic.name });

    // Not shared: the supplier does not see it.
    await as(api, USERS.supplierBaltic);
    expect((await api.getSupplierNcrs()).total).toBe(0);
    await expect(api.getSupplierNcr(n.id)).rejects.toMatchObject({ status: 404 });

    await as(api, USERS.managerDk);
    n = await api.startNcrReview(n.id, n.version);
    expect(n.status).toBe('InReview');
    expect(n.reviews.length).toBeGreaterThan(0);
    // Use as is needs an approved concession.
    await expect(api.decideNcr(n.id, { version: n.version, disposition: 'UseAsIs' })).rejects.toMatchObject({ status: 400 });
    n = await api.decideNcr(n.id, { version: n.version, disposition: 'ReturnToSupplier', comment: 'Back to Baltic.' });
    expect(n).toMatchObject({ status: 'Decided', disposition: 'ReturnToSupplier' });
    n = await api.shareNcr(n.id, { version: n.version, shared: true });

    await as(api, USERS.supplierBaltic);
    const shared = await api.getSupplierNcrs();
    expect(shared.items.map((x) => x.number)).toEqual([n.number]);
    expect(await api.getSupplierNcr(n.id)).toMatchObject({ disposition: 'ReturnToSupplier', status: 'Decided' });
    // The supplier API is the only way in for a supplier user; another supplier sees nothing.
    await expect(api.getNcr(n.id)).rejects.toMatchObject({ status: 403 });
    await as(api, USERS.supplierVistula);
    await expect(api.getSupplierNcr(n.id)).rejects.toMatchObject({ status: 404 });

    await as(api, USERS.managerDk);
    n = await api.closeNcr(n.id, { version: n.version, comment: 'Returned on delivery note 4471.' });
    expect(n.status).toBe('Closed');
  });

  it('lets use as is through once the concession raised from the NCR is approved', async () => {
    const api = createMockApi();
    await as(api, USERS.managerDk);
    const dk = (await api.getLookups()).sites.find((s) => s.code === 'DK')!;
    let n = await api.createNcr({ siteId: dk.id, itemNo: 'PU-10', itemName: 'Foam block', quantity: 40, unit: 'pcs', location: 'Rack 4', description: 'Colour off.' });
    n = await api.startNcrReview(n.id, n.version);
    n = await api.requestNcrConcession(n.id, { quantity: 40, deviation: 'Colour slightly darker than the master sample', reason: 'Hidden inside the seat', validQuantity: 40, customerApprovalNeeded: false });
    const concessionId = n.concessionId!;
    let c = await api.getConcession(concessionId);
    expect(c.status).toBe('Requested');
    // The rules ask for a second approval of a concession (default on).
    c = await api.decideConcession(c.id, { version: c.version, decision: 'Approve' });
    expect(c.status).toBe('SecondApproval');
    await as(api, USERS.admin);
    c = await api.decideConcession(c.id, { version: c.version, decision: 'Approve' });
    expect(c.status).toBe('Approved');
    await as(api, USERS.managerDk);
    n = await api.getNcr(n.id);
    n = await api.decideNcr(n.id, { version: n.version, disposition: 'UseAsIs' });
    expect(n).toMatchObject({ status: 'Decided', disposition: 'UseAsIs' });
  });

  it('seeds the demo with an NCR in every status, a concession waiting and a tightened supplier', async () => {
    const api = createMockApi({ demoHistory: true });
    await as(api, USERS.admin);
    const ncrs = await api.getNcrs({ pageSize: 50 });
    expect(new Set(ncrs.items.map((x) => x.status))).toEqual(new Set(['Open', 'InReview', 'Decided', 'Closed']));
    expect((await api.getConcessions({ status: 'Requested,SecondApproval' })).total).toBeGreaterThan(0);
    expect((await api.getInspections({ status: 'SecondApproval' })).total).toBe(1);
    expect((await api.getInspections({ reinspection: 'only' })).total).toBeGreaterThan(0);
    const baltic = (await api.getLookups()).suppliers.find((s) => s.number === 'S-1002')!;
    expect((await api.getSupplierSampling(baltic.id)).states.some((s) => s.severity === 'Tightened')).toBe(true);
  });
});
