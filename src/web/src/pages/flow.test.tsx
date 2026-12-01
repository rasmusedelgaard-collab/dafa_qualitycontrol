import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';

/** The demo data with Release 4 batch F: second approval, concessions, NCRs and switching. */
async function demo() {
  const api = createMockApi({ demoHistory: true });
  await api.devLogin(USERS.admin);
  const second = (await api.getInspections({ status: 'SecondApproval' })).items[0]!;
  await api.logout();
  return { api, second };
}

describe('Release 4 batch F screens', () => {
  it('lets another approver give the second approval from Approvals', async () => {
    const { api, second } = await demo();
    renderApp('/approvals', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const list = await screen.findByRole('table', { name: 'Second approvals' });
    await user.click(within(list).getByText(second.number));

    expect(await screen.findByRole('heading', { name: 'Waiting for second approval' })).toBeInTheDocument();
    expect(screen.getByText(/A second approval is needed: result changed to a better one/)).toBeInTheDocument();
    // Round 5: "Submit approval" and "Send back"; the dialog opens with the (optional) comment first and focused.
    expect(screen.getAllByRole('button', { name: 'Send back' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Give second approval' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Submit approval' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Submit approval' });
    const comment = within(dialog).getByRole('textbox', { name: /Comment/ });
    expect(comment).toHaveFocus();
    expect(dialog.querySelector('.modal__body')!.firstElementChild).toContainElement(comment);
    await user.type(comment, 'Checked the samples again.');
    await user.click(within(dialog).getByRole('button', { name: 'Submit approval' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Approved', { selector: '.pill' })).toBeInTheDocument();
    // Both approvals are listed.
    const steps = screen.getByRole('heading', { name: 'Approvals' }).closest('.card')!;
    expect(within(steps as HTMLElement).getByText('First approval')).toBeInTheDocument();
    expect(within(steps as HTMLElement).getByText('Second approval')).toBeInTheDocument();
  });

  it('lets the second approver send the inspection back with a reason typed first', async () => {
    const { api, second } = await demo();
    renderApp(`/inspections/${second.id}`, api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    expect(await screen.findByText(/You can submit the second approval, or send the inspection back/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Send back' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Send back' });
    const reason = within(dialog).getByRole('textbox', { name: 'What should be changed?' });
    expect(reason).toHaveFocus();
    // A reason is required.
    expect(within(dialog).getByRole('button', { name: 'Send back' })).toBeDisabled();
    await user.type(reason, 'Recount the critical defects.');
    await user.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(await screen.findByRole('heading', { name: 'Sent back for changes' })).toBeInTheDocument();
    expect(screen.getByText('Recount the critical defects.')).toBeInTheDocument();
  });

  it('shows the NCR register with the not-closed NCRs and opens one', async () => {
    const { api } = await demo();
    renderApp('/ncr', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const table = await screen.findByRole('table', { name: 'NCR' });
    // Open, in review and decided by default; the closed one is left out.
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).queryByText('Closed')).not.toBeInTheDocument();
    await user.click(within(table).getByText('In review'));
    expect(await screen.findByRole('heading', { name: 'Review board' })).toBeInTheDocument();
  });

  it('shows the supplier\'s switching state on the supplier page', async () => {
    const { api } = await demo();
    await api.devLogin(USERS.admin);
    const baltic = (await api.getLookups()).suppliers.find((s) => s.number === 'S-1002')!;
    await api.logout();
    renderApp(`/suppliers/${baltic.id}`, api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const states = await screen.findByRole('list', { name: 'Sampling level' });
    expect(within(states).getByText('Tightened inspection')).toBeInTheDocument();
    await user.click(within(states).getAllByRole('button', { name: 'Set by hand' })[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Normal inspection' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Supplier replaced the mould.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Sampling level' })).queryByText('Tightened inspection')).not.toBeInTheDocument());
  });
});
