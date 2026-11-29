import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/renderApp';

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
    await user.click(screen.getByRole('tab', { name: 'System' }));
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
});
