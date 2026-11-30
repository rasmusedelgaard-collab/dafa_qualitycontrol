import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { as } from '../test/supplierFixtures';
import { USERS, renderApp } from '../test/renderApp';

describe('search and orders (round 3, batch A)', () => {
  it('opens every result from the top bar, one group by tab, and an item with all its orders', async () => {
    const api = createMockApi();
    await as(api, USERS.admin);
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    await api.logout();
    renderApp('/', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    await screen.findByRole('heading', { name: 'Hello, Sara' });

    await user.type(screen.getByRole('combobox', { name: 'Search everything' }), order.itemNo);
    const list = await screen.findByRole('listbox', { name: 'Search results' });
    expect(await within(list).findByRole('group', { name: /^Items/ })).toBeInTheDocument();
    // The last option opens the full results view.
    await user.click(within(list).getByRole('option', { name: `See all results for “${order.itemNo}”` }));

    expect(await screen.findByRole('heading', { name: 'Search', level: 1 })).toBeInTheDocument();
    const tabs = await screen.findByRole('tablist', { name: 'Result groups' });
    expect(within(tabs).getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(tabs).getByRole('tab', { name: /^Orders/ }));
    expect(within(tabs).getByRole('tab', { name: /^Orders/ })).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('link', { name: new RegExp(order.orderNo) })).toHaveAttribute('href', `/orders/${order.id}`);

    // The item opens its orders: every one of them is that item; Clear filters shows every order again.
    await user.click(within(tabs).getByRole('tab', { name: /^Items/ }));
    await user.click(within(screen.getByRole('tabpanel')).getByRole('link', { name: new RegExp(`^${order.itemNo}`) }));
    expect(await screen.findByRole('heading', { name: `Orders of item ${order.itemNo}`, level: 1 })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: `Orders of item ${order.itemNo}` });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveTextContent(order.itemNo);
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('heading', { name: 'Orders', level: 1 })).toBeInTheDocument();
  });

  it('shows an order with its inspections, defects and photos, and starts an inspection from it', async () => {
    const api = createMockApi();
    await as(api, USERS.inspectorDk);
    const type = (await api.getLookups()).inspectionTypes.find((t) => t.code === 'InLine')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(type.id))[0]!;
    let inspection = await api.createInspection({ inspectionTypeId: type.id, templateId: template.id, orderId: order.id, lotSize: 20 });
    inspection = await api.addDefect(inspection.id, { description: 'Order page crack', severity: 'Major', quantity: 2 });
    await api.addPhoto(inspection.id, new Blob(['x'], { type: 'image/jpeg' }), { caption: 'Crack close-up' });
    await api.logout();

    renderApp(`/orders/${order.id}`, api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Jonas Berg/ }));
    // Jonas works in Danish.
    expect(await screen.findByRole('heading', { name: order.orderNo, level: 1 })).toBeInTheDocument();
    const inspections = screen.getByRole('list', { name: 'Inspektioner' });
    expect(within(inspections).getByRole('link', { name: new RegExp(inspection.number) })).toHaveAttribute('href', `/inspections/${inspection.id}`);
    expect(within(screen.getByRole('list', { name: 'Fejl' })).getByText(/Order page crack/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Billeder' })).getByRole('img', { name: 'Crack close-up' })).toBeInTheDocument();
    expect(screen.getByText('Ingen NCR\'er for denne ordre.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `${order.itemNo} ${order.itemName}` })).toHaveAttribute('href', `/orders?item=${encodeURIComponent(order.itemNo)}`);
    await user.click(screen.getByRole('link', { name: 'Start inspektion' }));
    expect(await screen.findByRole('heading', { name: 'Ny inspektion', level: 1 })).toBeInTheDocument();
  });
});
