import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';
import { USERS } from '../../test/renderApp';
import { approvedIncoming, as } from '../../test/supplierFixtures';

describe('mock API global search (Release 4)', () => {
  it('finds only what the user may see: their sites, checklists only for admins', async () => {
    const api = createMockApi();
    await as(api, USERS.inspectorPl);
    const lookups = await api.getLookups();
    const type = lookups.inspectionTypes.find((t) => t.code === 'InLine')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(type.id))[0]!;
    const created = await api.createInspection({ inspectionTypeId: type.id, templateId: template.id, orderId: order.id, lotSize: 20 });

    const mine = await api.search(created.number);
    expect(mine.groups.find((g) => g.kind === 'inspections')?.items.map((h) => h.id)).toContain(created.id);
    expect(mine.groups.some((g) => g.kind === 'checklists')).toBe(false);

    await as(api, USERS.inspectorDk);
    const other = await api.search(created.number);
    expect(other.groups.find((g) => g.kind === 'inspections')).toBeUndefined();
    expect((await api.search(order.orderNo)).groups.find((g) => g.kind === 'orders')).toBeUndefined();

    await as(api, USERS.admin);
    expect((await api.search(created.number)).groups.find((g) => g.kind === 'inspections')?.items[0]).toMatchObject({ id: created.id, link: `/inspections/${created.id}` });
    expect((await api.search(template.name.slice(0, 6))).groups.some((g) => g.kind === 'checklists')).toBe(true);
    expect((await api.search('Q')).groups).toEqual([]);
  });

  it('shows a supplier user only what was shared with their own supplier', async () => {
    const api = createMockApi();
    const { inspection } = await approvedIncoming(api);
    await as(api, USERS.supplierVistula);
    expect((await api.search(inspection.number)).groups).toEqual([]);
    expect((await api.search('Torn edge')).groups).toEqual([]);

    await as(api, USERS.admin);
    await api.shareInspection(inspection.id, { version: inspection.version, shared: true });

    await as(api, USERS.supplierVistula);
    const found = await api.search(inspection.number);
    expect(found.groups.map((g) => g.kind)).toEqual(['inspections']);
    const defects = await api.search('Torn edge');
    expect(defects.groups.map((g) => g.kind)).toEqual(['defects']);
    expect((await api.search('Wrong core')).groups).toEqual([]);
    expect((await api.search('Vistula')).groups.every((g) => ['inspections', 'capas', 'defects'].includes(g.kind))).toBe(true);

    await as(api, USERS.supplierBaltic);
    expect((await api.search(inspection.number)).groups).toEqual([]);
  });
});
