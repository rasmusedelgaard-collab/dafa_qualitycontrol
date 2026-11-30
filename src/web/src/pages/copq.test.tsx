import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { computeCopq, supplierRating, supplierScore } from '../lib/kpi';
import { renderApp, USERS } from '../test/renderApp';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function last90() {
  const today = new Date();
  return { from: iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 89)), to: iso(today) };
}

describe('cost of poor quality and suppliers', () => {
  it('shows COPQ tiles and splits that add up, in DKK across sites', async () => {
    const api = createMockApi({ demoHistory: true });
    await api.devLogin(USERS.admin);
    const d = await api.getCopqDashboard(last90());
    expect(d.currency).toBe('DKK');
    expect(d.current.total).toBeGreaterThan(0);
    expect(d.current.labour + d.current.material).toBeCloseTo(d.current.total, 2);
    const sum = (rows: { copq: { total: number } }[]) => rows.reduce((a, r) => a + r.copq.total, 0);
    expect(sum(d.sites)).toBeCloseTo(d.current.total, 1);
    expect(sum(d.dispositions)).toBeCloseTo(d.current.total, 1);
    expect(sum(d.trend.map((p) => ({ copq: p.copq })))).toBeCloseTo(d.current.total, 1);
    expect(d.typesByCost.length).toBeGreaterThan(0);

    const csv = (await (await api.exportCopqDashboard(last90())).blob.text()).replace(/^\uFEFF/, '');
    expect(csv.split('\r\n')[0]).toBe('Table;Code;Name;Defects;Quantity;Hours;Labour;Material;Total;Share (%);Currency');

    await api.logout();
    renderApp('/dashboards/copq', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    expect(await screen.findByRole('heading', { name: 'Cost of poor quality', level: 1 })).toBeInTheDocument();
    const tiles = await screen.findByRole('region', { name: 'Cost of poor quality' });
    expect(within(tiles).getByRole('heading', { name: 'Total cost' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Top defects by cost' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Quantity' }));
    expect(screen.getByRole('button', { name: 'Quantity', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Top defects by cost' })).toBeInTheDocument();
  });

  it('uses the same maths as lib/kpi and gives each supplier a rating', async () => {
    const api = createMockApi({ demoHistory: true });
    await api.devLogin(USERS.admin);
    const card = await api.getSupplierScorecard({ ...last90(), from: iso(new Date(new Date().getFullYear() - 1, new Date().getMonth(), 1)) });
    expect(card.suppliers.length).toBeGreaterThan(1);
    for (const s of card.suppliers) {
      expect(s.score).toBe(supplierScore(s.kpis.passRate, s.critical, s.overdueCapas));
      expect(s.rating).toBe(s.score === null ? null : supplierRating(s.score));
    }
    // The API lists suppliers by name; the page sorts them (worst score first by default).
    const names = card.suppliers.map((s) => s.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(card.suppliers.some((s) => s.rating === 'A')).toBe(true);
    expect(card.suppliers.some((s) => s.rating !== 'A' && s.rating !== null)).toBe(true);
    expect(computeCopq([], false).total).toBe(0);

    const csv = (await (await api.exportSupplierScorecard({})).blob.text()).replace(/^\uFEFF/, '');
    expect(csv.split('\r\n')[0]).toContain('Supplier');
  });

  it('lists suppliers, sorts them and opens one supplier', async () => {
    const api = createMockApi({ demoHistory: true });
    renderApp('/suppliers?p=12m', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    const table = await screen.findByRole('table', { name: 'Suppliers' });
    const rows = within(table).getAllByRole('row');
    expect(rows.length).toBeGreaterThan(2);
    expect(screen.getByText(/pass rate/i, { selector: '.sup-hint' })).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: /^Supplier/ }));
    const names = within(screen.getByRole('table', { name: 'Suppliers' }))
      .getAllByRole('link')
      .map((a) => a.textContent ?? '');
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));

    await user.click(within(screen.getByRole('table', { name: 'Suppliers' })).getAllByRole('link')[0]!);
    expect(await screen.findByRole('link', { name: /All suppliers/ })).toHaveAttribute('href', expect.stringContaining('/suppliers?p=12m'));
    expect(await screen.findByRole('heading', { name: names[0], level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Rating' })).toBeInTheDocument();
  });

  it('keeps the old supplier addresses working', async () => {
    const api = createMockApi({ demoHistory: true });
    renderApp('/dashboards/suppliers?p=12m', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Sara Dahl/ }));
    expect(await screen.findByRole('table', { name: 'Suppliers' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Suppliers' })[0]).toHaveAttribute('aria-current', 'page');
  });

  it('allows one open CAPA per defect, and raises a CAPA from an inspection without a defect', async () => {
    const api = createMockApi();
    await api.devLogin('0a000000-0000-4000-8000-000000000007');
    const inLine = (await api.getLookups()).inspectionTypes.find((x) => x.code === 'InLine')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(inLine.id, order.productTypeCode))[0]!;
    let i = await api.createInspection({ inspectionTypeId: inLine.id, templateId: template.id, orderId: order.id });
    const plain = await api.createInspection({ inspectionTypeId: inLine.id, templateId: template.id, orderId: order.id });
    i = await api.addDefect(i.id, { description: 'Scratch', severity: 'Minor', quantity: 1, disposition: 'Accept' });
    const first = await api.createCapa({ defectId: i.defects[0]!.id });
    await expect(api.createCapa({ defectId: i.defects[0]!.id })).rejects.toMatchObject({ status: 409 });
    await api.logout();

    renderApp(`/inspections/${plain.id}`, api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await user.click(await screen.findByRole('button', { name: 'New CAPA' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Title'), 'Line stops too often');
    await user.click(within(dialog).getByRole('button', { name: 'Raise CAPA' }));
    expect(await screen.findByRole('link', { name: plain.number })).toHaveAttribute('href', `/inspections/${plain.id}`);
    expect(first.number).not.toBe('');
  });

  it('opens the CAPA register filtered to mine from a link', async () => {
    renderApp('/capa?mine=1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Jonas Berg/ }));
    const table = await screen.findByRole('table', { name: /CAPA/ });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2));
    expect(within(table).getByText('Wrong labels on outgoing pallets')).toBeInTheDocument();
  });
});
