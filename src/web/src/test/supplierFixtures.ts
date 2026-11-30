// Test data for supplier access (T19): an approved incoming inspection of a supplier.
import type { Api } from '../api/api';
import type { createMockApi } from '../api/mock/mockApi';
import type { Id, Inspection } from '../api/types';
import { USERS } from './renderApp';

type MockApi = ReturnType<typeof createMockApi>;

export async function as(api: Api, userId: string) {
  await api.devLogin(userId);
  return api;
}

/**
 * An approved incoming inspection of the supplier (by the admin, who sees every site), with a
 * defect on the supplier, a defect put on another supplier and a photo on each.
 */
export async function approvedIncoming(api: MockApi, supplierNumber = 'S-1004'): Promise<{ inspection: Inspection; own: Id; other: Id }> {
  await as(api, USERS.admin);
  const lookups = await api.getLookups();
  const type = lookups.inspectionTypes.find((t) => t.code === 'Incoming')!;
  const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items.find((o) => o.supplierNumber === supplierNumber)!;
  const template = (await api.matchTemplates(type.id))[0]!;
  let i = await api.createInspection({ inspectionTypeId: type.id, templateId: template.id, orderId: order.id, lotSize: 200 });
  const otherSupplier = lookups.suppliers.find((s) => s.number !== supplierNumber)!.id;
  i = await api.addDefect(i.id, { description: 'Torn edge', severity: 'Major', quantity: 3 });
  i = await api.addDefect(i.id, { description: 'Wrong core', severity: 'Minor', quantity: 1, supplierId: otherSupplier });
  const stored = api.ctx.db.inspections.find((x) => x.id === i.id)!;
  const [own, other] = stored.defects;
  stored.photos.push(
    { id: 'p-own', itemId: null, defectId: own!.id, caption: 'Edge', annotated: false, annotationsJson: null, deviceTakenAt: null, uploadedAt: new Date().toISOString(), uploadedByName: 'Sara Dahl', dataUrl: 'data:image/png;base64,AAAA' },
    { id: 'p-other', itemId: null, defectId: other!.id, caption: 'Core', annotated: false, annotationsJson: null, deviceTakenAt: null, uploadedAt: new Date().toISOString(), uploadedByName: 'Sara Dahl', dataUrl: 'data:image/png;base64,BBBB' },
  );
  Object.assign(stored, { status: 'Approved', result: 'Fail', computedResult: 'Fail', submittedAt: new Date().toISOString(), approvedAt: new Date().toISOString(), approvedById: USERS.admin });
  return { inspection: await api.getInspection(i.id), own: own!.id, other: other!.id };
}

