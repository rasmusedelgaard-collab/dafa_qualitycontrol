import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';
import { approvedIncoming } from '../test/supplierFixtures';

const yearsAgo = (n: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return d.toISOString();
};

describe('audit log, data retention and personal data (T20)', () => {
  it('filters the audit log and shows the before and after of a change', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const site = (await api.getSites())[0]!;
    await api.updateSite(site.id, { name: site.name, legalEntity: site.legalEntity, currency: site.currency, hourlyRate: site.hourlyRate + 25, isActive: true });
    renderApp('/settings/audit', api);
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { level: 2, name: 'Audit log' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Audit log' });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);

    // The entity types come from the audit options (behind "Show all filters" since round 5).
    await user.click(screen.getByRole('button', { name: 'Show all filters' }));
    await user.click(screen.getByRole('button', { name: /^Entity type: / }));
    const types = await screen.findByRole('listbox', { name: 'Entity type' });
    await waitFor(() => expect(within(types).getByRole('option', { name: 'Site' })).toBeInTheDocument());
    await user.click(within(types).getByRole('option', { name: 'Site' }));
    const row = await within(screen.getByRole('table', { name: 'Audit log' })).findByText(/1 change/);
    await user.click(row);
    const dialog = await screen.findByRole('dialog');
    const changes = within(dialog).getByRole('table', { name: 'Before and after' });
    expect(within(changes).getByText('Hourly rate')).toBeInTheDocument();
    expect(within(changes).getByText(String(site.hourlyRate + 25))).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: new RegExp(`Site ${site.code}`) })).toHaveAttribute('href', '/settings/sites');
  });

  it('exports the filtered audit log as CSV and records the export', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const file = await api.exportAudit({ entityType: 'User' });
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes).split('\r\n')[0]).toBe('Time (UTC);User;Site;Entity type;Entity;Entity id;Action;Details;Changes');
    const exported = await api.getAudit({ entityType: 'AuditLog', action: 'Exported' });
    expect(exported.items[0]?.text).toMatch(/entity type User/);
  });

  it('keeps deletion off until an administrator switches it on', async () => {
    const api = createMockApi();
    const { inspection } = await approvedIncoming(api);
    api.ctx.db.inspections.find((x) => x.id === inspection.id)!.approvedAt = yearsAgo(11);
    renderApp('/settings/retention', api);
    const user = userEvent.setup();
    expect(await screen.findByText('Deletion is off')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeDisabled();
    expect(await screen.findByText(/1 inspection has passed the period/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Delete records when their period has passed/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const confirm = await screen.findByRole('dialog', { name: /Switch deletion on/ });
    await user.click(within(confirm).getByRole('button', { name: 'Switch on and save' }));
    expect(await screen.findByText('Deletion is on')).toBeInTheDocument();
    expect((await api.getRetention()).settings.deletionEnabled).toBe(true);

    // The inspection type is "Review, then delete": it goes only once confirmed.
    await user.click(screen.getByRole('button', { name: 'Review' }));
    const review = await screen.findByRole('dialog', { name: /waiting for review/ });
    expect(await within(review).findByText(inspection.number)).toBeInTheDocument();
    await user.click(within(review).getByRole('button', { name: 'Delete 1 inspection' }));
    await waitFor(() => expect(api.ctx.db.inspections.some((x) => x.id === inspection.id)).toBe(false));
    const stub = await api.getAudit({ reference: inspection.number, action: 'Deleted by retention' });
    expect(stub.items).toHaveLength(1);
  });

  it('anonymises a deactivated user and explains the last-admin rule', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    const jonas = (await api.getUsers()).find((u) => u.name === 'Jonas Berg')!;
    await api.setUserActive(jonas.id, false);
    renderApp('/settings/users', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Inactive/ }));
    await user.click(await within(await screen.findByRole('table', { name: 'Users' })).findByText('Jonas Berg'));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Anonymise' }));
    const confirm = await screen.findByRole('dialog', { name: /Anonymise/ });
    await user.click(within(confirm).getByRole('button', { name: /Anonymise/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const done = (await api.getUsers()).find((u) => u.id === jonas.id)!;
    expect(done.anonymised).toBe(true);
    expect(done.name).toMatch(/^Former user \d+$/);
    expect(await within(screen.getByRole('table', { name: 'Users' })).findByText(done.name)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^DAFA \(/ }));
    const trail = await api.getAudit({ userId: jonas.id, pageSize: 500 });
    expect(trail.items.every((a) => a.userName === done.name)).toBe(true);
    expect(trail.items.some((a) => a.text.includes('Jonas Berg'))).toBe(false);

    // Sara is the only administrator: the Admin role is locked with the reason shown.
    await user.click(within(screen.getByRole('table', { name: 'Users' })).getByText('Sara Dahl'));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: /Admin/ })).toBeDisabled();
    expect(within(dialog).getByText(/This is you/)).toBeInTheDocument();
  });
});
