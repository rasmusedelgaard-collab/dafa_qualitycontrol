import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../../api/mock/mockApi';
import { da } from '../../i18n/da';
import { en } from '../../i18n/en';
import { USERS, renderApp } from '../../test/renderApp';
import { GUIDE_ROLES, roleGuide } from './roleGuide';

describe('role guide (round 3, batch A)', () => {
  it('derives what each role can do from the permission rules', () => {
    const inspector = roleGuide('Inspector');
    expect(inspector.can).toContain('roleGuide.can.inspect');
    expect(inspector.can).not.toContain('roleGuide.can.approve');
    expect(inspector.sees).toBe('roleGuide.scope.own');

    const qc = roleGuide('QcManager');
    expect(qc.can).toEqual(expect.arrayContaining(['roleGuide.can.approve', 'roleGuide.can.capa']));
    expect(qc.can).not.toContain('roleGuide.can.settings');

    const management = roleGuide('Management');
    expect(management.sees).toBe('roleGuide.scope.all');
    expect(management.can).toContain('roleGuide.can.readOnly');
    expect(management.can).not.toContain('roleGuide.can.inspect');

    const admin = roleGuide('Admin');
    expect(admin.sees).toBe('roleGuide.scope.all');
    expect(admin.can).toContain('roleGuide.can.settings');
    expect(admin.can).not.toContain('roleGuide.can.readOnly');

    const supplier = roleGuide('Supplier');
    expect(supplier.sees).toBe('roleGuide.scope.supplier');
    expect(supplier.can).toContain('roleGuide.can.supplier');
    expect(supplier.can).not.toContain('roleGuide.can.settings');
  });

  it('has a summary for every role in English and Danish', () => {
    for (const role of GUIDE_ROLES) {
      const key = roleGuide(role).summary;
      expect(en[key]).toBeTruthy();
      expect(da[key]).toBeTruthy();
    }
  });

  it('shows the overview and a description next to each role checkbox', async () => {
    const api = createMockApi();
    await api.devLogin(USERS.admin);
    renderApp('/settings/users', api);
    const user = userEvent.setup();

    const overview = await screen.findByRole('region', { name: en['roleGuide.title'] });
    expect(within(overview).getByText(en['roleGuide.summary.Management'])).toBeInTheDocument();
    expect(within(overview).getAllByText(en['roleGuide.can.readOnly']).length).toBeGreaterThan(0);

    await user.click(within(await screen.findByRole('table', { name: 'Users' })).getByText('Jonas Berg'));
    const dialog = await screen.findByRole('dialog');
    const qc = within(dialog).getByRole('checkbox', { name: 'QC manager' });
    // The hint describes the checkbox without being part of its name.
    expect(qc).toHaveAccessibleDescription(new RegExp(en['roleGuide.summary.QcManager'].replace(/[.:]/g, '\\$&')));
  });
});
