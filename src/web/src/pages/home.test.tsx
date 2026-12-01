import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createMockApi } from '../api/mock/mockApi';
import { USERS, renderApp } from '../test/renderApp';

const INCOMING = '1b000000-0000-4000-8000-000000000001';

/** Jonas (DK inspector) starts two incoming-goods inspections and submits the second one. */
async function jonasWork() {
  const api = createMockApi();
  await api.devLogin(USERS.inspectorDk);
  const orders = (await api.searchOrders({ kind: 'Purchase', pageSize: 2 })).items;
  const template = (await api.matchTemplates(INCOMING, null))[0]!;
  const open = await api.createInspection({ inspectionTypeId: INCOMING, templateId: template.id, orderId: orders[0]!.id });
  let done = await api.createInspection({ inspectionTypeId: INCOMING, templateId: template.id, orderId: orders[1]!.id });
  for (const itemId of ['coa', 'label', 'packaging']) done = await api.answer(done.id, itemId, { outcome: 'Pass' });
  done = await api.answer(done.id, 'hardness', { numberValue: 70 });
  done = await api.submitInspection(done.id, done.version);
  await api.logout();
  return { api, open, done };
}

describe('My work', () => {
  it('lists the inspector\'s open inspections in their language and says what is missing', async () => {
    const { api, open, done } = await jonasWork();
    renderApp('/', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Jonas Berg/ }));
    const list = await screen.findByRole('list', { name: 'Mine åbne inspektioner' });
    // Only the open one: the submitted inspection waits for Mette, not for Jonas.
    expect(within(list).getByText(open.number)).toBeInTheDocument();
    expect(within(list).queryByText(done.number)).not.toBeInTheDocument();
    // Jonas is not a QC manager: no approvals tile.
    expect(screen.queryByText(/Venter på din godkendelse/)).not.toBeInTheDocument();

    await user.click(within(list).getByRole('link', { name: new RegExp(open.number) }));
    expect(await screen.findByRole('heading', { name: 'Før du kan indsende' })).toBeInTheDocument();
    expect(screen.getByText('Besvar 4 påkrævede punkter.')).toBeInTheDocument();
  });

  it('shows a QC manager how many inspections wait for approval', async () => {
    const { api } = await jonasWork();
    renderApp('/', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Mette Holm/ }));
    expect(await screen.findByText('Venter på din godkendelse: 1')).toBeInTheDocument();
    expect(await screen.findByText('Du har ingen inspektioner i gang eller sendt tilbage.')).toBeInTheDocument();
  });

  it('shows management the tiles without an open list', async () => {
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Henrik Vang/ }));
    expect(await screen.findByRole('heading', { name: 'Hello, Henrik' })).toBeInTheDocument();
    expect(screen.queryByText('My open inspections')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Inspections' }).length).toBeGreaterThan(1);
  });
});
