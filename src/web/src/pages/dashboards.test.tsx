import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { renderApp, USERS } from '../test/renderApp';

describe('dashboards', () => {
  it('shows KPI tiles, the Pareto and the site table for seeded demo history', async () => {
    const api = createMockApi({ demoHistory: true });
    renderApp('/dashboards', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));

    expect(await screen.findByRole('heading', { name: 'Quality', level: 1 })).toBeInTheDocument();
    const tiles = await screen.findByRole('region', { name: 'Quality' });
    expect(within(tiles).getByRole('heading', { name: 'Pass rate' })).toBeInTheDocument();
    expect(within(tiles).getByRole('heading', { name: 'First-pass yield' })).toBeInTheDocument();
    expect(within(tiles).getByRole('heading', { name: 'Defects per 100 units' })).toBeInTheDocument();

    // The tiles show the same numbers as the API.
    await api.devLogin(USERS.admin);
    const today = new Date();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 89);
    const d = await api.getQualityDashboard({ from: iso(from), to: iso(today) });
    expect(d.current.completed).toBeGreaterThan(0);
    expect(within(tiles).getByText(String(d.current.completed))).toBeInTheDocument();

    const pareto = screen.getByRole('table', { name: 'Top defects' });
    expect(within(pareto).getAllByRole('row').length).toBe(d.pareto.length + 1);
    expect(screen.getByRole('table', { name: 'Sites compared' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled();

    // Another period refetches.
    await user.click(screen.getByRole('button', { name: '12 months' }));
    expect(await screen.findByRole('button', { name: '12 months', pressed: true })).toBeInTheDocument();
  });

  it('is empty but readable without inspections, and closed to inspectors', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    await expect(api.getQualityDashboard()).rejects.toMatchObject({ status: 403 });
    await api.devLogin(USERS.managerDk);
    const d = await api.getQualityDashboard();
    expect(d.current.passRate).toBeNull();
    expect(d.sites.map((s) => s.siteCode)).toEqual(['DK']);
    const blob = (await api.exportQualityDashboard()).blob;
    expect([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = await blob.text();
    expect(csv.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe('Table;Month or site;Inspections completed;Pass rate (%);First-pass yield (%);Defects per 100 units;Units inspected;Defect quantity;Avg lead time (h);Avg approval wait (h);Open now');

    await api.devLogin(USERS.admin);
    renderApp('/dashboards', api);
    expect((await screen.findAllByText('No inspections were completed in this period.')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('–').length).toBeGreaterThan(0);
  });
});
