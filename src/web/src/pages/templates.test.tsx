import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/renderApp';

describe('checklist editor', () => {
  it('creates a draft, refuses an empty publish, then publishes', async () => {
    const { api } = renderApp('/templates');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    await user.click(await screen.findByRole('button', { name: 'New checklist' }));
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    expect((await screen.findAllByText('Choose at least one inspection type.')).length).toBeGreaterThan(0);

    await user.click(screen.getByLabelText('Final inspection'));
    await user.click(screen.getByRole('button', { name: 'Add section' }));
    await user.type(screen.getByLabelText('Section title'), 'Visual');
    await user.type(screen.getByLabelText('Question'), 'No cracks');
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    const header = await screen.findByRole('button', { name: 'New version' });
    expect(header).toBeInTheDocument();
    const published = (await api.getTemplates()).find((t) => t.name === 'New checklist');
    expect(published).toMatchObject({ status: 'Published', itemCount: 1 });
    expect(within(document.body).getByText('Published')).toBeInTheDocument();
  });
});
