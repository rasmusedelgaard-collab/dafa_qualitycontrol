import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';

const incoming = '1b000000-0000-4000-8000-000000000001';

const signIn = async (name: RegExp) => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name }));
  return user;
};

/** The demo data, with Jonas (inspector, DK) working in English. */
async function demo() {
  const api = createMockApi({ demoHistory: true });
  await api.devLogin(USERS.inspectorDk);
  await api.setLanguage('en');
  await api.devLogin(USERS.managerDk);
  await api.setLanguage('en');
  await api.logout();
  return api;
}

describe('Instruction documents (D1)', () => {
  it('lists the library with its figures and opens a document with versions, approvals and readers', async () => {
    renderApp('/settings/documents', await demo());
    const user = await signIn(/Mette Holm/);
    const table = await screen.findByRole('table', { name: 'Documents' });
    expect(within(table).getByText('Final inspection of extruded profiles: width, height, shape')).toBeInTheDocument();
    // Not retired by default.
    expect(within(table).queryByText('Hardness measurement Shore A on extruded profiles')).not.toBeInTheDocument();
    expect(screen.getByText('Approved documents')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New document' })).toBeInTheDocument();

    await user.click(within(table).getByText('Incoming goods: foam roll checks (core, width, adhesion)'));
    expect(await screen.findByRole('heading', { name: 'Incoming goods: foam roll checks (core, width, adhesion)' })).toBeInTheDocument();
    const versions = screen.getByRole('table', { name: 'Versions' });
    expect(within(versions).getAllByRole('row')).toHaveLength(3);
    expect(screen.getAllByText(/Peel adhesion now on 3 rolls per lot/).length).toBeGreaterThan(0);
  });

  it('shows an inspector the updated instruction on the inspection and records "I have read this"', async () => {
    const api = await demo();
    await api.devLogin(USERS.inspectorDk);
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 500 })).items[0]!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    const i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id, lotSize: 500 });
    await api.logout();

    renderApp(`/inspections/${i.id}`, api);
    const user = await signIn(/Jonas Berg/);
    const card = (await screen.findByRole('heading', { name: 'Instructions' })).closest('section, .card') as HTMLElement;
    expect(within(card).getByText(/An instruction was updated/)).toBeInTheDocument();
    expect(within(card).getByText(/What changed in Rev C/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'I have read this' }));
    await waitFor(() => expect(within(card).queryByRole('button', { name: 'I have read this' })).not.toBeInTheDocument());
    expect(within(card).getByText(/^Read /)).toBeInTheDocument();
  });
});
