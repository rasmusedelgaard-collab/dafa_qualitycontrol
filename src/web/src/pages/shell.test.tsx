import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';

describe('sign-in and shell', () => {
  it('signs in as a demo user and shows My work in their language', async () => {
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Jonas Berg/ }));
    // Jonas works in Danish.
    expect(await screen.findByRole('heading', { name: 'Hej, Jonas' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: /Ny inspektion/ })).toBeInTheDocument();
    // Inspectors have no settings.
    expect(within(nav).queryByRole('link', { name: /Indstillinger/ })).not.toBeInTheDocument();
  });

  it('shows settings to administrators', async () => {
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await user.click(within(nav).getByRole('link', { name: /Settings/ }));
    expect(await screen.findByRole('heading', { name: 'Sites and rates' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Audit log' }));
    expect(await screen.findByRole('heading', { name: 'Audit log' })).toBeInTheDocument();
  });

  it('lets an administrator add a product type', async () => {
    const { api } = renderApp('/settings/product-types');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    await user.click(await screen.findByRole('button', { name: 'Add product type' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Code is required.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Code'), 'BELLOWS');
    await user.type(within(dialog).getByLabelText('Name (English)'), 'Bellows');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('cell', { name: 'Bellows' })).toBeInTheDocument();
    expect((await api.getLookups()).productTypes.some((p) => p.code === 'BELLOWS')).toBe(true);
  });

  it('shows a submitted inspection in the QC manager\'s bell and opens it', async () => {
    // Jonas submits an incoming-goods inspection before Mette signs in.
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const incoming = '1b000000-0000-4000-8000-000000000001';
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    let i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id });
    for (const itemId of ['coa', 'label', 'packaging']) i = await api.answer(i.id, itemId, { outcome: 'Pass' });
    i = await api.answer(i.id, 'hardness', { numberValue: 70 });
    i = await api.submitInspection(i.id, i.version);
    await api.logout();

    renderApp('/', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Mette Holm/ }));
    const bell = await screen.findByRole('button', { name: 'Notifikationer, 1 ulæst' });
    await user.click(bell);
    const panel = await screen.findByRole('dialog', { name: 'Notifikationer' });
    await user.click(within(panel).getByRole('button', { name: new RegExp(`${i.number} afventer din godkendelse`) }));
    expect(await screen.findByRole('heading', { name: new RegExp(i.number) })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Notifikationer' })).toBeInTheDocument();
  });

  it('lets an administrator read an e-mail in the outbox', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const incoming = '1b000000-0000-4000-8000-000000000001';
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    let i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id });
    for (const itemId of ['coa', 'label', 'packaging']) i = await api.answer(i.id, itemId, { outcome: 'Pass' });
    i = await api.answer(i.id, 'hardness', { numberValue: 70 });
    i = await api.submitInspection(i.id, i.version);
    await api.logout();

    renderApp('/settings/system', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const table = await screen.findByRole('table', { name: 'E-mail outbox' });
    const rows = within(table).getAllByRole('row');
    await user.click(rows[1]!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText(new RegExp(i.number)).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/mette.holm@example.com/)).toBeInTheDocument();
  });
});
