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

describe('mock API search: items, customers, NCRs and the order page (round 3, batch A)', () => {
  it('finds an item with all its orders, a customer, an NCR, and opens an order with its history', async () => {
    const api = createMockApi();
    await as(api, USERS.inspectorDk);
    const lookups = await api.getLookups();
    const type = lookups.inspectionTypes.find((t) => t.code === 'InLine')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(type.id))[0]!;
    let inspection = await api.createInspection({ inspectionTypeId: type.id, templateId: template.id, orderId: order.id, lotSize: 20 });
    inspection = await api.addDefect(inspection.id, { description: 'Order page crack', severity: 'Major', quantity: 2 });
    inspection = await api.addPhoto(inspection.id, new Blob(['x'], { type: 'image/jpeg' }), { caption: 'Crack close-up' });
    await as(api, USERS.managerDk);
    const ncr = await api.createNcr({ siteId: order.siteId, orderNo: order.orderNo, itemNo: order.itemNo, itemName: order.itemName, quantity: 2, unit: order.unit, location: 'Rack 1', description: 'Held for the order page.' });

    // The item, with every order of it the user can see.
    const items = (await api.search(order.itemNo)).groups.find((g) => g.kind === 'items')!;
    const hit = items.items.find((h) => h.title === order.itemNo)!;
    expect(hit.link).toBe(`/orders?item=${encodeURIComponent(order.itemNo)}`);
    const ofItem = await api.searchOrders({ itemNo: order.itemNo, pageSize: 500 });
    expect(hit.orders).toBe(ofItem.total);
    expect(ofItem.items.every((o) => o.itemNo === order.itemNo)).toBe(true);

    // The order opens its page; the customer opens their orders; the NCR is found by number.
    const found = await api.search(order.orderNo);
    expect(found.groups.find((g) => g.kind === 'orders')?.items.find((h) => h.id === order.id)?.link).toBe(`/orders/${order.id}`);
    expect(found.groups.find((g) => g.kind === 'ncrs')?.items.map((h) => h.id)).toContain(ncr.id);
    // Round 3, batch B: the customer comes from the customer list of the order's site, opens its
    // orders there and links to its complaints.
    const customers = (await api.search(order.customerName!)).groups.find((g) => g.kind === 'customers')!;
    const customerHit = customers.items.find((h) => h.title === order.customerName && h.siteCode === order.siteCode)!;
    const customer = (await api.getCustomers({ siteId: order.siteId, q: order.customerName! })).items.find((c) => c.name === order.customerName)!;
    expect(customerHit).toMatchObject({
      id: customer.id,
      subtitle: customer.number,
      link: `/orders?customer=${encodeURIComponent(order.customerName!)}&site=${order.siteId}`,
      complaintsLink: `/complaints?site=${order.siteId}&customer=${customer.id}&status=all`,
    });
    expect(customerHit.orders).toBe((await api.searchOrders({ customer: order.customerName!, siteId: order.siteId, pageSize: 500 })).total);
    expect(customerHit.complaints).toBe((await api.getComplaints({ siteId: order.siteId, customerId: customer.id, pageSize: 500 })).total);
    // The customer number finds it too.
    expect((await api.search(customer.number)).groups.find((g) => g.kind === 'customers')?.items.map((h) => h.id)).toContain(customer.id);

    const history = await api.getOrderHistory(order.id);
    expect(history.order.id).toBe(order.id);
    expect(history.inspections.map((i) => i.id)).toContain(inspection.id);
    expect(history.defects.find((d) => d.inspectionId === inspection.id)).toMatchObject({ description: 'Order page crack', inspectionNumber: inspection.number });
    expect(history.photos.find((p) => p.inspectionId === inspection.id)).toMatchObject({ caption: 'Crack close-up' });
    expect(history.ncrs.map((n) => n.id)).toContain(ncr.id);

    // Another site's inspector cannot open the order; a supplier user has no order pages.
    await as(api, USERS.inspectorPl);
    await expect(api.getOrderHistory(order.id)).rejects.toMatchObject({ status: 404 });
    await as(api, USERS.supplierVistula);
    await expect(api.getOrderHistory(order.id)).rejects.toMatchObject({ status: 403 });
  });

  it('pages through one kind for the full results view, the others keep their first five', async () => {
    const api = createMockApi();
    await as(api, USERS.admin);
    const all = await api.search('-MO-');
    const orders = all.groups.find((g) => g.kind === 'orders')!;
    expect(orders.items).toHaveLength(5);
    expect(orders.total).toBeGreaterThan(6);
    const page2 = await api.search('-MO-', { kind: 'orders', page: 2, pageSize: 3 });
    const g2 = page2.groups.find((g) => g.kind === 'orders')!;
    expect(g2).toMatchObject({ page: 2, pageSize: 3, total: orders.total });
    expect(g2.items).toHaveLength(3);
    const g1 = (await api.search('-MO-', { kind: 'orders', page: 1, pageSize: 3 })).groups.find((g) => g.kind === 'orders')!;
    expect(g1.items.some((h) => g2.items.some((x) => x.id === h.id))).toBe(false);
    expect(page2.groups.filter((g) => g.kind !== 'orders').every((g) => g.items.length <= 5 && g.page === 1)).toBe(true);
  });
});
