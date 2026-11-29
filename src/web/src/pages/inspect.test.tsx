import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/renderApp';

describe('inspect', () => {
  it('starts an in-line check from an order, answers it and submits', async () => {
    const { api } = renderApp('/inspect/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await user.click(await screen.findByRole('radio', { name: 'In-line' }));
    const orders = await screen.findByRole('list', { name: 'Order' });
    await user.click(orders.querySelector('button')!);
    expect(await screen.findByText('In-line check (v1)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start inspection' }));

    expect(await screen.findByText(/Inspect 5 of/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Pass' }));
    await user.type(screen.getByLabelText('Vulcanisation temperature'), '215');
    await user.tab();
    expect(await screen.findByText('2 of 3 answered')).toBeInTheDocument();
    expect(screen.getByText('Computed result: Fail')).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('Approved')).toBeInTheDocument();
    const list = await api.getInspections();
    expect(list.items[0]).toMatchObject({ status: 'Approved', result: 'Fail' });
  });

  it('lists my open inspections', async () => {
    renderApp('/inspections');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    expect(await screen.findByText('No inspections yet.')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'New inspection' }).length).toBeGreaterThan(1);
  });

  it('adds a photo to a photo item and opens the signature pad', async () => {
    renderApp('/inspect/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await user.click(await screen.findByRole('radio', { name: 'Final inspection' }));
    const orders = await screen.findByRole('list', { name: 'Order' });
    await user.click(orders.querySelector('button')!);
    await user.click(await screen.findByRole('button', { name: 'Start inspection' }));
    await screen.findByText(/Inspect \d+ of/);

    const before = screen.getByText(/of \d+ answered/).textContent;
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])], 'goods.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByTestId('photo-input-photo'), file);
    expect(await screen.findByRole('button', { name: /^Photo / })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/of \d+ answered/).textContent).not.toBe(before));

    await user.click(screen.getByRole('button', { name: 'Sign' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Li Wei');
  });
});
