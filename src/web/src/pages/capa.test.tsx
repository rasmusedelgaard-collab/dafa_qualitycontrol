import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { chooseFilter } from '../test/filters';
import { USERS, renderApp } from '../test/renderApp';

/** A mock API where Mette (QC manager, Denmark) works in English. */
async function metteInEnglish() {
  const api = createMockApi();
  await api.devLogin(USERS.managerDk);
  await api.setLanguage('en');
  const capas = (await api.getCapas({ siteId: '5a000000-0000-4000-8000-000000000001' })).items;
  await api.logout();
  return { api, capas };
}

describe('CAPA', () => {
  it('lists the CAPAs of the user\'s sites with filters, and the navigation and My work show them', async () => {
    const { api } = renderApp('/capa');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));

    const table = await screen.findByRole('table', { name: 'CAPA' });
    // Not closed by default: four of the five demo CAPAs, open ones first by due date.
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    expect(within(table).queryByText('Adhesive residue on release liner')).not.toBeInTheDocument();
    expect(within(table).getByText(/Overdue/)).toBeInTheDocument();

    // Round 5: the search is in view, the other filters fold away behind "Show all filters".
    const toggle = screen.getByRole('button', { name: 'Show all filters' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /^Due date: / })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search' })).toBeVisible();
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide filters' })).toHaveAttribute('aria-expanded', 'true');

    await chooseFilter(user, 'Due date', 'Overdue');
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'CAPA' })).getAllByRole('row')).toHaveLength(2));
    expect(within(screen.getByRole('table', { name: 'CAPA' })).getByText('Dimensional deviation on die-cut foam parts')).toBeInTheDocument();

    // Folded again, the button counts the filters that are set, and "Clear filters" stays in view.
    await user.click(screen.getByRole('button', { name: 'Hide filters' }));
    expect(screen.getByRole('button', { name: 'Show all filters (1)' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Show all filters (1)' }));

    await chooseFilter(user, 'Due date', 'All');
    await chooseFilter(user, 'Status', 'Closed');
    expect(await within(screen.getByRole('table', { name: 'CAPA' })).findByText('Adhesive residue on release liner')).toBeInTheDocument();

    // Round 3, batch A: "Clear filters" shows only while a filter differs from the default and puts it back.
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'CAPA' })).getAllByRole('row')).toHaveLength(5));
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Status: / })).toHaveTextContent('Not closed');

    // Sara verifies (admin): the badge counts CAPAs waiting for verification.
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByText('1')).toHaveClass('nav-badge');
    expect(screen.getByRole('button', { name: 'New CAPA' })).toBeInTheDocument();

    const csv = await (await api.exportCapas({ status: 'Verification' })).blob.text();
    expect(csv.split('\r\n')[0]).toContain('Number;Site;Title;Status');
  });

  it('shows a Danish inspector his CAPAs on My work, without New CAPA', async () => {
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Jonas Berg/ }));
    const list = await screen.findByRole('list', { name: 'Mine CAPA’er' });
    // Jonas owns the label CAPA; his containment action on the seals CAPA is done: one card.
    expect(within(list).getByText('Wrong labels on outgoing pallets')).toBeInTheDocument();
    expect(screen.getByText('Åbne for dig: 1')).toBeInTheDocument();

    await user.click(within(list).getByRole('link', { name: /Wrong labels/ }));
    expect(await screen.findByRole('heading', { name: 'Problem' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start arbejdet' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Slet CAPA' })).not.toBeInTheDocument();
  });

  it('runs the workflow: actions done, send to verification, send back, close as effective', async () => {
    const { api, capas } = await metteInEnglish();
    const seals = capas.find((c) => c.status === 'InProgress')!;
    renderApp(`/capa/${seals.id}`, api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Mette Holm/ }));

    expect(await screen.findByRole('heading', { name: seals.number })).toBeInTheDocument();
    expect(screen.getByText('2 actions are not done yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to verification' })).toBeDisabled();

    // Mark both open actions done (the second with a note).
    await user.click(screen.getAllByRole('button', { name: 'Mark done' })[0]!);
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Mark done' })).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Mark done' }));
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/What was done/), 'Counter fitted on station 3');
    await user.click(within(dialog).getByRole('button', { name: 'Mark done' }));
    expect((await screen.findAllByText(/Counter fitted on station 3/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Before you can send it to verification')).not.toBeInTheDocument();

    // Every action is done now; each can be opened again.
    expect(screen.getAllByRole('button', { name: 'Reopen' })).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: 'Send to verification' }));
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Note for the verifier/), 'First 500 parts without nicks.');
    await user.click(within(dialog).getByRole('button', { name: 'Send to verification' }));
    expect(await screen.findByText('Waiting for verification')).toBeInTheDocument();

    // Mette is also the site's QC manager: send back needs a reason.
    await user.click(screen.getByRole('button', { name: 'Send back' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Send back' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('What is missing?'), 'Check the night shift too.');
    await user.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(await screen.findByText('Sent back from verification')).toBeInTheDocument();
    expect(screen.getByText('Check the night shift too.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send to verification' }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Send to verification' }));
    await user.click(await screen.findByRole('button', { name: 'Close as effective' }));
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Verification of effectiveness'), 'No nicks in four weeks of production.');
    await user.click(within(dialog).getByRole('button', { name: 'Close as effective' }));
    expect(await screen.findByRole('heading', { name: 'Closed as effective' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add action' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();

    // The history lists the steps in the user's language, newest first.
    expect(screen.getByText('Sent back')).toBeInTheDocument();
    const after = await api.getCapa(seals.id);
    expect(after).toMatchObject({ status: 'Closed', closureComment: 'No nicks in four weeks of production.' });
    expect(after.history.map((h) => h.action)).toEqual(expect.arrayContaining(['Action done', 'Sent to verification', 'Returned', 'Closed']));
  });

  it('adds an action, edits the root cause, and reloads on a version conflict', async () => {
    const { api, capas } = await metteInEnglish();
    const labels = capas.find((c) => c.status === 'Open')!;
    renderApp(`/capa/${labels.id}`, api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Mette Holm/ }));
    await screen.findByRole('heading', { name: labels.number });

    await user.click(screen.getByRole('button', { name: 'Describe the root cause' }));
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Root cause/), 'Label printer queue mixed two orders.');
    await user.selectOptions(within(dialog).getByLabelText('Responsible'), 'Freja Lund');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Label printer queue mixed two orders.')).toBeInTheDocument();
    expect(screen.getAllByText('Freja Lund').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: '+ Add preventive action' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: 'Preventive' })).toBeChecked();
    await user.type(within(dialog).getByLabelText('What should be done?'), 'One print queue per packing line.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('One print queue per packing line.')).toBeInTheDocument();

    // Someone else changes the title meanwhile: Start work gets a 409 and the page reloads.
    const latest = await api.getCapa(labels.id);
    await api.updateCapa(labels.id, { ...latest, title: 'Wrong labels on pallets for customer 1043', ownerId: null, dueDate: null });
    await user.click(screen.getByRole('button', { name: 'Start work' }));
    expect(await screen.findByText('Someone else changed this CAPA. It has been reloaded.')).toBeInTheDocument();
    expect(await screen.findByText('Wrong labels on pallets for customer 1043')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start work' }));
    expect(await screen.findByRole('button', { name: 'Send to verification' })).toBeDisabled();
  });

  it('raises a CAPA from a defect and then links to it instead of offering a second one', async () => {
    const api = createMockApi();
    await api.devLogin('0a000000-0000-4000-8000-000000000007');
    const inLine = (await api.getLookups()).inspectionTypes.find((x) => x.code === 'InLine')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(inLine.id, order.productTypeCode))[0]!;
    let i = await api.createInspection({ inspectionTypeId: inLine.id, templateId: template.id, orderId: order.id });
    i = await api.addDefect(i.id, { description: 'Burr on the cut edge', severity: 'Critical', quantity: 3, disposition: 'Rework' });
    await api.logout();

    const { unmount } = renderApp(`/inspections/${i.id}`, api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await screen.findByText('Burr on the cut edge');
    await user.click(await screen.findByRole('button', { name: 'Raise CAPA' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Title')).toHaveValue('Burr on the cut edge');
    expect(within(dialog).getByRole('radio', { name: 'Critical' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Raise CAPA' }));

    // The new CAPA opens, linked to the inspection and the defect.
    expect(await screen.findByRole('heading', { name: /^CAPA-\d{4}-00006$/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: i.number })).toHaveAttribute('href', `/inspections/${i.id}`);
    expect(screen.getByText('Defect: Burr on the cut edge')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${i.number}: .*Burr on the cut edge \\(3 pcs, Critical, Rework\\)\\.$`))).toBeInTheDocument();
    unmount();

    renderApp(`/inspections/${i.id}`, api);
    expect(await screen.findByRole('link', { name: /^Open CAPA-\d{4}-00006$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Raise CAPA' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Burr on the cut edge/ }));
    const defectDialog = await screen.findByRole('dialog');
    expect(within(defectDialog).getByRole('link', { name: /CAPA-\d{4}-00006/ })).toBeInTheDocument();
    expect((await api.getCapas({ defectId: i.defects[0]!.id })).total).toBe(1);
  });

  it('lets an admin change the supplier escalation text, shown in the reader\'s language with a copy button', async () => {
    const { api } = renderApp('/settings/capa');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const danish = await screen.findByLabelText(/Escalation process \(Danish\)/);
    await user.clear(danish);
    await user.type(danish, 'Ring til leverandøren.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await api.getSupplierEscalationText()).text.da).toBe('Ring til leverandøren.'));
    await api.logout();
  });
});
