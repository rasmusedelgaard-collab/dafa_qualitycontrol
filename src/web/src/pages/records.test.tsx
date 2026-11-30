import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';

/** The demo data with Release 4 batch H: complaints, the 8D, self-inspections and defect photos. */
const demo = () => createMockApi({ demoHistory: true });

async function signIn(name: RegExp) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name }));
  return user;
}

describe('Release 4 batch H screens', () => {
  it('lists the complaints that are not closed and records the answer to one', async () => {
    renderApp('/complaints', demo());
    const user = await signIn(/Sara Dahl/);
    const table = await screen.findByRole('table', { name: 'Complaints' });
    // Open, investigating and answered by default; the closed PL complaint is left out.
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    await user.click(within(table).getAllByText('Open', { selector: '.pill' })[0]!);
    expect(await screen.findByRole('heading', { name: 'What the customer reported' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Record the answer' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Not justified' }));
    await user.type(within(dialog).getByRole('textbox', { name: /Answer to the customer/ }), 'Both batches are within the colour tolerance.');
    await user.click(within(dialog).getByRole('button', { name: 'Record the answer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Both batches are within the colour tolerance.')).toBeInTheDocument();
    expect(screen.getAllByText('Answered', { selector: '.pill' }).length).toBeGreaterThan(0);
  });

  it('shows the 8D report on the demo CAPA with its disciplines', async () => {
    const api = demo();
    await api.devLogin(USERS.admin);
    const capas = (await api.getCapas({ pageSize: 500 })).items;
    const withEightD = (await Promise.all(capas.map((c) => api.getCapa(c.id)))).find((c) => c.eightD)!;
    await api.logout();
    renderApp(`/capa/${withEightD.id}`, api);
    const user = await signIn(/Sara Dahl/);
    expect(await screen.findByRole('heading', { name: '8D report' })).toBeInTheDocument();
    expect(screen.getByText('4 of 8 disciplines done')).toBeInTheDocument();
    expect(screen.getByText('D4 Root cause')).toBeInTheDocument();
    // Verification waits for D5–D7.
    expect(screen.getByText('Finish the 8D disciplines D5, D6, D7.')).toBeInTheDocument();
    const d5 = screen.getByText('D5 Corrective actions').closest('li')!;
    await user.click(within(d5 as HTMLElement).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Done' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('5 of 8 disciplines done')).toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Report (PDF)' })).toBeInTheDocument();
  });

  it('lets a supplier user open an assigned self-inspection with the documents DAFA shares', async () => {
    renderApp('/self-inspections', demo());
    const user = await signIn(/Katarzyna/);
    const table = await screen.findByRole('table', { name: 'Self-inspections' });
    // Assigned, in progress and submitted are open; the accepted one is left out.
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    await user.click(within(table).getByText('In progress'));
    expect(await screen.findByRole('heading', { name: 'Instructions from DAFA' })).toBeInTheDocument();
    // Not every required answer is there yet: submit waits.
    expect(screen.getByRole('button', { name: 'Submit to DAFA' })).toBeDisabled();
    expect(screen.getByRole('heading', { name: 'Before you can submit' })).toBeInTheDocument();
  });

  it('lets QC review a submitted self-inspection', async () => {
    renderApp('/self-inspections', demo());
    const user = await signIn(/Sara Dahl/);
    const table = await screen.findByRole('table', { name: 'Self-inspections' });
    await user.click(within(table).getByText('Submitted', { selector: '.pill' }));
    expect(await screen.findByRole('heading', { name: 'Waiting for your review' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByRole('heading', { name: 'Accepted by DAFA' })).toBeInTheDocument();
    expect(screen.getByText('The incoming inspection of this order samples on reduced inspection.')).toBeInTheDocument();
  });

  it('shows the defect photos and leads to the inspection', async () => {
    renderApp('/gallery', demo());
    const user = await signIn(/Sara Dahl/);
    const grid = await screen.findByRole('list', { name: 'Defect photos' });
    const tiles = within(grid).getAllByRole('button');
    expect(tiles.length).toBeGreaterThan(9);
    await user.click(tiles[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('link', { name: 'Open the inspection' }));
    expect(await screen.findByRole('heading', { level: 1, name: /^QC-/ })).toBeInTheDocument();
  });

  it('saves the self-inspection rule in Settings', async () => {
    renderApp('/settings/self-inspection', demo());
    const user = await signIn(/Sara Dahl/);
    expect(await screen.findByRole('heading', { name: 'Supplier self-inspection' })).toBeInTheDocument();
    await user.click(await screen.findByRole('radio', { name: 'No relief' }));
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    // A rule names a supplier, a product type or both.
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('A rule names a supplier, a product type or both.')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Supplier' }), screen.getByRole('option', { name: /Vistula Foam/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Self-inspection settings saved.')).toBeInTheDocument();
  });
});
