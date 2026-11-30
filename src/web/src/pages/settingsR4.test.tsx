import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test/renderApp';

const signIn = async (name: RegExp) => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name }));
  return user;
};

describe('Release 4, batch B screens', () => {
  it('lets a user choose in-app and e-mail per notification type on My settings', async () => {
    const { api } = renderApp('/profile');
    const user = await signIn(/Sara Dahl/);
    const group = await screen.findByRole('group', { name: 'Inspection waiting for approval' });
    const email = within(group).getByRole('checkbox', { name: 'E-mail' });
    expect(email).toBeChecked();
    await user.click(email);
    await waitFor(async () => expect((await api.getNotificationPreferences()).find((p) => p.type === 'approvalWaiting')).toMatchObject({ inApp: true, email: false }));
    // Types that do not concern an administrator without a supplier are not offered.
    expect(screen.queryByRole('group', { name: 'Inspection shared with you' })).not.toBeInTheDocument();
  });

  it('shows the items with search and the grouped settings navigation', async () => {
    renderApp('/settings/items');
    const user = await signIn(/Sara Dahl/);
    const table = await screen.findByRole('table', { name: 'Items' });
    expect(within(table).getByText('Die-cut EPDM gasket 120x80 mm')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Search items' }), 'R-410');
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Items' })).getAllByRole('row')).toHaveLength(2));
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(nav).getByRole('link', { name: 'Items' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Power BI' })).toHaveAttribute('href', '/settings/power-bi');
  });

  it('deletes an unused product type after confirming and explains why a used one cannot be deleted', async () => {
    const { api } = renderApp('/settings/product-types');
    const user = await signIn(/Sara Dahl/);
    await user.click(await screen.findByRole('cell', { name: 'Die-cut gaskets' }));
    let dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Delete is not available\. It is used by 2 items/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(await screen.findByRole('button', { name: 'Add product type' }));
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Code'), 'BELLOWS');
    await user.type(within(dialog).getByLabelText('Name (English)'), 'Bellows');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('cell', { name: 'Bellows' }));
    dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Delete product type' }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect((await api.getLookups()).productTypes.some((p) => p.code === 'BELLOWS')).toBe(false));
  });

  it('keeps the audit screen to the last 30 days and exports any range', async () => {
    renderApp('/settings/audit');
    const user = await signIn(/Sara Dahl/);
    expect(await screen.findByText(/This screen shows the last 30 days/)).toBeInTheDocument();
    const from = screen.getByLabelText('From');
    expect(from).toHaveAttribute('min');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog', { name: /Export the audit log/ });
    await user.type(within(dialog).getByLabelText('Export from'), '2020-01-01');
    expect(within(dialog).getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  });

  it('shows the Power BI connection without any secret', async () => {
    renderApp('/settings/power-bi');
    await signIn(/Sara Dahl/);
    expect(await screen.findByRole('heading', { name: 'Power BI connection' })).toBeInTheDocument();
    expect(screen.getByText(/MasterData:PowerBi:ClientSecret/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/secret/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeInTheDocument();
  });
});
