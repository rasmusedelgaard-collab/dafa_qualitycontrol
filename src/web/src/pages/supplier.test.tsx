import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';
import { approvedIncoming } from '../test/supplierFixtures';

/** A shared inspection of Vistula Foam with an escalated CAPA from its defect. */
async function sharedWithEscalatedCapa() {
  const api = createMockApi();
  const { inspection, own } = await approvedIncoming(api);
  await api.shareInspection(inspection.id, { version: inspection.version, shared: true });
  let capa = await api.createCapa({ defectId: own });
  capa = await api.addCapaAction(capa.id, { kind: 'Containment', description: 'Block the stock at DAFA.' });
  capa = await api.updateCapa(capa.id, { version: capa.version, title: capa.title, problem: capa.problem, rootCause: null, severity: capa.severity, supplierId: capa.supplierId, supplierEscalated: true, supplierReference: null });
  await api.logout();
  return { api, inspection, capa };
}

describe('supplier access (T19)', () => {
  it('gives a supplier user the reduced navigation and their My work', async () => {
    const { api, inspection } = await sharedWithEscalatedCapa();
    renderApp('/', api);
    const user = userEvent.setup();
    // The demo picker shows the supplier instead of sites.
    await user.click(await screen.findByRole('button', { name: /Katarzyna Zielińska.*Vistula Foam/ }));
    expect(await screen.findByRole('heading', { name: 'Hello, Katarzyna' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    for (const name of [/^My work$/, /^Inspections$/, /^Defects$/, /^CAPA/]) expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: /Approvals|Dashboards|Settings|Checklists|New inspection/ })).not.toBeInTheDocument();
    expect(within(nav).getByText('Vistula Foam sp. z o.o.')).toBeInTheDocument();
    // One CAPA waits for an answer: tile and badge.
    expect(await screen.findByText('1 CAPAs to answer')).toBeInTheDocument();
    expect(await within(nav).findByText('1')).toHaveClass('nav-badge');
    const latest = await screen.findByRole('list', { name: 'Latest inspection results' });
    expect(within(latest).getByRole('link', { name: new RegExp(inspection.number) })).toBeInTheDocument();
  });

  it('shows a shared inspection read-only without the other supplier\'s defect', async () => {
    const { api, inspection } = await sharedWithEscalatedCapa();
    await api.devLogin(USERS.supplierVistula);
    renderApp(`/inspections/${inspection.id}`, api);
    expect(await screen.findByRole('heading', { name: inspection.number })).toBeInTheDocument();
    expect(screen.getAllByText('Torn edge').length).toBeGreaterThan(0);
    expect(screen.queryByText('Wrong core')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit|Approve|Delete/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Sara Dahl/)).not.toBeInTheDocument();
  });

  it('lets the supplier answer the CAPA and add an action, but not change DAFA\'s', async () => {
    const { api, capa } = await sharedWithEscalatedCapa();
    await api.devLogin(USERS.supplierVistula);
    renderApp(`/capa/${capa.id}`, api);
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: capa.number })).toBeInTheDocument();
    expect(screen.getByText('Sara Dahl')).toBeInTheDocument();
    // DAFA's action: shown, but without buttons.
    const dafa = screen.getByText('Block the stock at DAFA.').closest('li')!;
    expect(within(dafa).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start work|Send to verification|Close as effective/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Write your answer' }));
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Your reference/), '8D-2026-01');
    await user.type(within(dialog).getByLabelText('Your response'), 'Blade worn; replaced and checked.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Blade worn; replaced and checked.')).toBeInTheDocument();
    expect(screen.getByText('8D-2026-01')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add action' }));
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('What should be done?'), 'Change the blade every shift.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const mine = (await screen.findByText('Change the blade every shift.')).closest('li')!;
    expect(within(mine).getByText('Yours')).toBeInTheDocument();
    expect(within(mine).getByRole('button', { name: 'Mark done' })).toBeInTheDocument();

    await api.devLogin(USERS.admin);
    expect((await api.getCapa(capa.id)).supplierResponse).toBe('Blade worn; replaced and checked.');
  });

  it('accepts an invitation on the test site and signs the supplier in', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const baltic = (await api.getLookups()).suppliers.find((s) => s.number === 'S-1002')!;
    await api.inviteSupplierUser({ name: 'Rasa Kairyte', email: 'rasa@baltic.example.com', supplierId: baltic.id, language: 'en' });
    const token = /token=([A-Za-z0-9_-]{43})/.exec((await api.getOutbox())[0]!.body)![1]!;
    await api.logout();

    renderApp(`/invite?token=${token}`, api);
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Your invitation to DAFA Quality' })).toBeInTheDocument();
    expect(screen.getByText('Rasa Kairyte')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept and sign in' }));
    expect(await screen.findByRole('heading', { name: 'Hello, Rasa' })).toBeInTheDocument();
  });

  it('shows one message for a link that cannot be used', async () => {
    renderApp('/invite?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(await screen.findByRole('heading', { name: 'This invitation link cannot be used' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept and sign in' })).not.toBeInTheDocument();
  });
});

describe('sharing and users (internal)', () => {
  it('lets the QC side share an approved inspection with its supplier', async () => {
    const api = createMockApi();
    const { inspection } = await approvedIncoming(api);
    renderApp(`/inspections/${inspection.id}`, api);
    const user = userEvent.setup();
    expect(await screen.findByText(/Vistula Foam sp. z o.o. cannot see this inspection yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Share with supplier' }));
    expect(await screen.findByText(/Shared with Vistula Foam sp\. z o\.o\. .* by Sara Dahl\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop sharing' })).toBeInTheDocument();
  });

  it('lists users and invites a supplier user under Settings › Users', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    renderApp('/settings/users', api);
    const user = userEvent.setup();
    const table = await screen.findByRole('table', { name: 'Users' });
    expect(within(table).getByText('Mette Holm')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Suppliers \(/ }));
    expect(await within(screen.getByRole('table', { name: 'Users' })).findByText('Katarzyna Zielińska')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Invite supplier user' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await within(dialog).findByText('Name is required.')).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('Supplier'), within(dialog).getByRole('option', { name: /S-1004/ }));
    await user.type(within(dialog).getByLabelText('Name'), 'Ewa Nowicka');
    await user.type(within(dialog).getByLabelText(/^E-mail/), 'ewa@vistula.example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await within(screen.getByRole('table', { name: 'Users' })).findByText('Ewa Nowicka')).toBeInTheDocument();
    expect((await api.getOutbox())[0]?.to).toBe('ewa@vistula.example.com');
  });

  it('does not let an administrator deactivate themself', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    renderApp('/settings/users', api);
    const user = userEvent.setup();
    await user.click(await within(await screen.findByRole('table', { name: 'Users' })).findByText('Sara Dahl'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Deactivate' })).toBeDisabled();
    expect(within(dialog).getByText(/This is you/)).toBeInTheDocument();
  });
});
