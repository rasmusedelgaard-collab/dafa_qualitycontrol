import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';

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

  it('switches to the dark theme and stores the choice for the user', async () => {
    const { api } = renderApp('/profile');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    expect(within(group).getByRole('radio', { name: 'System' })).toBeChecked();
    await user.click(within(group).getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    await vi.waitFor(async () => expect((await api.getMe()).theme).toBe('dark'));
    await user.click(within(group).getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('finds records from the top bar with the keyboard', async () => {
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    await screen.findByRole('heading', { name: 'Hello, Sara' });
    await user.keyboard('{Control>}k{/Control}');
    const box = screen.getByRole('combobox', { name: 'Search everything' });
    expect(box).toHaveFocus();
    await user.keyboard('foam');
    const list = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(list).getAllByRole('option').length).toBeGreaterThan(1);
    expect(within(list).getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('listbox', { name: 'Search results' })).not.toBeInTheDocument();
  });

  it('shows settings to administrators', async () => {
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await user.click(within(nav).getByRole('link', { name: /Settings/ }));
    expect(await screen.findByRole('heading', { name: 'Logo' })).toBeInTheDocument();
    const sections = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(sections).getByRole('link', { name: 'Logo and uploads' })).toHaveAttribute('aria-current', 'page');
    // Round 3, batch A: the open section has a heading, its group and a line on what it controls.
    expect(screen.getByRole('heading', { level: 2, name: 'Logo and uploads' })).toBeInTheDocument();
    expect(screen.getByText(/The company logo on screens and reports/)).toBeInTheDocument();
    expect(within(sections).getByRole('group', { name: 'Records and maintenance' })).toBeInTheDocument();
    await user.click(within(sections).getByRole('link', { name: 'Audit log' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Audit log' })).toBeInTheDocument();
    expect(screen.getByText('Who changed what and when. The screen shows the last 30 days.')).toBeInTheDocument();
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

  it('shows a submitted inspection in the QC manager\'s bell and opens it', async () => {
    // Jonas submits an incoming-goods inspection before Mette signs in.
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const incoming = '1b000000-0000-4000-8000-000000000001';
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    let i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id });
    for (const itemId of ['coa', 'label', 'packaging']) i = await api.answer(i.id, itemId, { outcome: 'Pass' });
    i = await api.answer(i.id, 'hardness', { numberValue: 70 });
    i = await api.submitInspection(i.id, i.version);
    await api.logout();

    renderApp('/', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Mette Holm/ }));
    const bell = await screen.findByRole('button', { name: 'Notifikationer, 1 ulæst' });
    await user.click(bell);
    const panel = await screen.findByRole('dialog', { name: 'Notifikationer' });
    await user.click(within(panel).getByRole('button', { name: new RegExp(`${i.number} afventer din godkendelse`) }));
    expect(await screen.findByRole('heading', { name: new RegExp(i.number) })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Notifikationer' })).toBeInTheDocument();
  });

  it('lets an administrator read an e-mail in the outbox', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    const incoming = '1b000000-0000-4000-8000-000000000001';
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(incoming, null))[0]!;
    let i = await api.createInspection({ inspectionTypeId: incoming, templateId: template.id, orderId: order.id });
    for (const itemId of ['coa', 'label', 'packaging']) i = await api.answer(i.id, itemId, { outcome: 'Pass' });
    i = await api.answer(i.id, 'hardness', { numberValue: 70 });
    i = await api.submitInspection(i.id, i.version);
    await api.logout();

    renderApp('/settings/outbox', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const table = await screen.findByRole('table', { name: 'E-mail outbox' });
    const rows = within(table).getAllByRole('row');
    await user.click(rows[1]!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText(new RegExp(i.number)).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/mette.holm@example.com/)).toBeInTheDocument();
  });

  it('collapses the sidebar to icons by keyboard and remembers it (round 3, batch A)', async () => {
    const first = renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    const toggle = within(nav).getByRole('button', { name: 'Menu with names' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', nav.id);
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('title', 'Show the menu with names');
    expect(nav).toHaveClass('sidebar--collapsed');
    // Icons only: each link keeps its name for screen readers, and a tooltip.
    const settings = within(nav).getByRole('link', { name: 'Settings' });
    expect(settings).toHaveAttribute('title', 'Settings');
    expect(localStorage.getItem('dafa.sidebar.collapsed')).toBe('1');

    // Remembered on the next visit; expanding again forgets it.
    first.unmount();
    renderApp('/', first.api);
    const again = await screen.findByRole('navigation', { name: 'Main' });
    expect(again).toHaveClass('sidebar--collapsed');
    await user.click(within(again).getByRole('button', { name: 'Menu with names' }));
    expect(again).not.toHaveClass('sidebar--collapsed');
    expect(within(again).getByRole('link', { name: 'Settings' })).not.toHaveAttribute('title');
    expect(localStorage.getItem('dafa.sidebar.collapsed')).toBeNull();
  });
});

describe('top bar avatar', () => {
  it('has an accessible name that contains its visible initials', async () => {
    const { container } = renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    await screen.findByRole('heading', { name: 'Hello, Sara' });
    const avatar = container.querySelector('button.topbar__avatar');
    expect(avatar).not.toBeNull();
    const initials = avatar?.textContent?.trim() ?? '';
    expect(initials).toBe('SD');
    expect(avatar?.getAttribute('aria-label')).toMatch(/^SD /);
    expect(avatar?.getAttribute('aria-label')).toContain(initials);
  });

  it('names the sidebar brand link and user card with all their visible text first', async () => {
    const { container } = renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    await screen.findByRole('heading', { name: 'Hello, Sara' });
    // Visible text nodes sit next to each other without spaces: compare without whitespace.
    const squash = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, '');
    const text = (el: Element | null) => squash(el?.textContent);
    const brand = container.querySelector('a.brand');
    expect(squash(brand?.getAttribute('aria-label'))).toBe(`${text(brand)},Mywork`);
    const card = container.querySelector('button.user-card');
    const label = card?.getAttribute('aria-label') ?? '';
    // Initials, name and role in visible order, then the action.
    expect(squash(label).startsWith(text(card))).toBe(true);
    expect(label).toMatch(/^SD Sara Dahl .+\. Switch demo user$/);
  });
});
