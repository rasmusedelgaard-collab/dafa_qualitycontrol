import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';

const signIn = async (name: RegExp) => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name }));
  return user;
};

/** A mock API with AI assistance (demo provider) switched on by the administrator. */
async function aiOn() {
  const api = createMockApi();
  await api.devLogin(USERS.admin);
  await api.saveAiSettings({ enabled: true, defectSuggestions: true, rootCauseSuggestions: true });
  await api.logout();
  return api;
}

describe('Release 4, batch I screens', () => {
  it('shows e-mail test mode and keeps a test e-mail in the outbox', async () => {
    const { api } = renderApp('/settings/email');
    const user = await signIn(/Sara Dahl/);
    expect(await screen.findByText('Test mode (outbox only)')).toBeInTheDocument();
    expect(screen.getByText(/waits 5 minutes, then 15 minutes, then 1 hour, then 4 hours/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send failed e-mails again' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send test e-mail' }));
    expect(await screen.findByText(/Test mode: the e-mail is in the outbox/)).toBeInTheDocument();
    expect((await api.getOutbox())[0]).toMatchObject({ subject: 'DAFA Quality: test e-mail', status: 'Waiting' });

    await user.click(within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('link', { name: 'E-mail outbox' }));
    const table = await screen.findByRole('table', { name: 'E-mail outbox' });
    expect(within(table).getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
    expect(within(table).getAllByText('Waiting').length).toBeGreaterThan(0);
  });

  it('makes a reporting API key, shows the secret once, and revokes it', async () => {
    const { api } = renderApp('/settings/reporting-api');
    const user = await signIn(/Sara Dahl/);
    expect(await screen.findByText('No API keys yet')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Reporting datasets' })).getByText('supplier-scores')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New key' }));
    let dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Power BI DK');
    await user.click(within(dialog).getByRole('checkbox', { name: /^DK/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Make key' }));
    dialog = await screen.findByRole('dialog', { name: 'Copy the key now' });
    const secret = within(dialog).getByLabelText('API key').textContent ?? '';
    expect(secret).toMatch(/^dqr_/);
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));

    const table = await screen.findByRole('table', { name: 'Reporting API keys' });
    expect(within(table).getByText('Power BI DK')).toBeInTheDocument();
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Revoke' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Revoke key' }));
    await waitFor(async () => expect((await api.getReporting()).keys[0]?.status).toBe('Revoked'));
  });

  it('switches AI assistance on and shows it as demo', async () => {
    const { api } = renderApp('/settings/ai');
    const user = await signIn(/Sara Dahl/);
    expect(await screen.findByText('Demo provider (canned examples)')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Offer AI suggestions to DAFA users' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await api.getAiAdmin()).enabled).toBe(true));
    expect(await screen.findByText('On (demo)')).toBeInTheDocument();
  });

  it('suggests a defect type in the defect dialog and records the accepted suggestion', async () => {
    const api = await aiOn();
    renderApp('/inspect/new', api);
    const user = await signIn(/Li Wei/);
    await user.click(await screen.findByRole('radio', { name: 'In-line' }));
    const orders = await screen.findByRole('list', { name: 'Order' });
    await user.click(orders.querySelector('button')!);
    await user.click(await screen.findByRole('button', { name: 'Start inspection' }));
    await screen.findByText(/Inspect 5 of/);
    await user.click(screen.getByRole('radio', { name: 'Fail' }));
    await user.click((await screen.findAllByRole('button', { name: 'Log defect' }))[0]!);
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('button', { name: 'Suggest defect type' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Description'), 'Deep scratches on the face');
    await user.click(within(dialog).getByRole('button', { name: 'Suggest defect type' }));
    const list = await within(dialog).findByRole('list', { name: 'Suggested defect types' });
    expect(within(dialog).getAllByText('Demo').length).toBeGreaterThan(0);
    await user.click(within(list).getAllByRole('button', { name: 'Use' })[0]!);
    expect(within(list).getByText('Chosen')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(async () => expect((await api.getDefects()).items[0]?.defectTypeId).toBeTruthy());
    await api.devLogin(USERS.admin);
    await waitFor(async () => expect((await api.getAudit({ action: 'AI suggestion accepted' })).items[0]?.text).toMatch(/^Defect type accepted as suggested on .*: SUR-01/));
  });

  it('suggests a root cause on a CAPA and fills it in only when chosen', async () => {
    const api = await aiOn();
    await api.devLogin(USERS.managerDk);
    await api.setLanguage('en');
    const capa = (await api.getCapas({ siteId: '5a000000-0000-4000-8000-000000000001' })).items.find((c) => c.status === 'Open')!;
    await api.logout();
    renderApp(`/capa/${capa.id}`, api);
    const user = await signIn(/Mette Holm/);
    await user.click(await screen.findByRole('button', { name: 'Suggest root cause' }));
    expect(await screen.findByText(/Demo example: the control plan was not updated/)).toBeInTheDocument();
    const before = (await api.getCapa(capa.id)).rootCause;
    expect(before ?? '').not.toMatch(/^Demo example/);
    await user.click(screen.getByRole('button', { name: 'Use as root cause' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Root cause/)).toHaveValue('Demo example: the control plan was not updated after the drawing change, so the characteristic is not checked before shipment.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await api.getCapa(capa.id)).rootCause).toMatch(/^Demo example/));
    await api.devLogin(USERS.admin);
    await waitFor(async () => expect((await api.getAudit({ action: 'AI suggestion accepted' })).items[0]?.text).toMatch(/^Root cause accepted as suggested on CAPA-/));
  });

  it('hides AI assistance when it is off', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.managerDk);
    await api.setLanguage('en');
    const capa = (await api.getCapas({ siteId: '5a000000-0000-4000-8000-000000000001' })).items.find((c) => c.status === 'Open')!;
    await api.logout();
    renderApp(`/capa/${capa.id}`, api);
    await signIn(/Mette Holm/);
    await screen.findByRole('heading', { name: capa.number });
    expect(screen.queryByRole('button', { name: 'Suggest root cause' })).not.toBeInTheDocument();
    expect(screen.queryByText('Root-cause suggestion')).not.toBeInTheDocument();
  });

  it('lets a supplier user choose the self-inspection notifications on My settings', async () => {
    const { api } = renderApp('/profile');
    const user = await signIn(/Katarzyna/);
    const group = await screen.findByRole('group', { name: /Self-inspections to do|Samokontrole do wykonania/ });
    await user.click(within(group).getAllByRole('checkbox')[1]!);
    await waitFor(async () => expect((await api.getNotificationPreferences()).find((p) => p.type === 'selfInspectionAssigned')).toMatchObject({ inApp: true, email: false }));
    expect(screen.getByRole('group', { name: /Reviewed self-inspections|Sprawdzone samokontrole/ })).toBeInTheDocument();
  });
});
