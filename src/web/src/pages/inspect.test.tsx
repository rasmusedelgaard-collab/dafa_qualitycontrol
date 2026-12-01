import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

  it('shows the inspection types as separate cards and the Scan button before the search field', async () => {
    renderApp('/inspect/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    const group = await screen.findByRole('radiogroup', { name: 'Inspection type' });
    expect(group).toHaveClass('seg--cards');
    const radios = within(group).getAllByRole('radio');
    expect(radios.length).toBeGreaterThanOrEqual(4);
    // Each card has its own radio mark; the chosen one is checked, and the arrow keys move the choice.
    expect(group.querySelectorAll('.seg__mark')).toHaveLength(radios.length);
    await user.click(within(group).getByRole('radio', { name: 'In-line' }));
    expect(within(group).getByRole('radio', { name: 'In-line' })).toBeChecked();
    await user.keyboard('{ArrowRight}');
    expect(within(group).getByRole('radio', { name: 'Final inspection' })).toBeChecked();
    expect(within(group).getByRole('radio', { name: 'Final inspection' })).toHaveFocus();
    // On a phone the bar stacks; Scan comes first so it sits above the search field.
    const bar = document.querySelector('.order-finder__bar')!;
    expect(bar.firstElementChild).toHaveTextContent('Scan');
    expect(bar.lastElementChild).toHaveAttribute('type', 'search');
  });

  it('needs the order number when the order is entered by hand', async () => {
    const { api } = renderApp('/inspect/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await user.click(await screen.findByRole('radio', { name: 'In-line' }));
    await user.click(await screen.findByRole('button', { name: 'Enter by hand' }));
    const orderNo = await screen.findByLabelText('Order number');
    expect(orderNo).toBeRequired();
    expect(screen.queryByText(/Order number \(optional\)/)).not.toBeInTheDocument();
    await screen.findByText(/\(v1\)/);
    await user.click(screen.getByRole('button', { name: 'Start inspection' }));
    expect(await screen.findByText('Give the order number.')).toBeInTheDocument();
    expect((await api.getInspections()).total).toBe(0);
    await user.type(orderNo, 'PO-HAND-1');
    await user.type(screen.getByLabelText('Lot size'), '40');
    await user.click(screen.getByRole('button', { name: 'Start inspection' }));
    await waitFor(async () => expect((await api.getInspections()).items[0]).toMatchObject({ orderNo: 'PO-HAND-1' }));
  });

  it('starts from an order found in global search', async () => {
    const { api } = renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    const order = (await api.searchOrders({ kind: 'Purchase', pageSize: 1 })).items[0]!;
    const box = await screen.findByRole('combobox', { name: 'Search everything' });
    await user.type(box, order.orderNo);
    const option = await screen.findByRole('option', { name: new RegExp(`^${order.orderNo}`) });
    await user.click(option);
    // Round 3, batch A: the order opens its page (inspections, defects, photos); an inspector starts from there.
    expect(await screen.findByRole('heading', { name: order.orderNo, level: 1 })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Start inspection' }));
    expect(await screen.findByRole('heading', { name: 'New inspection', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText(order.orderNo, { exact: false, selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Incoming goods' })).toBeChecked();
  });

  it('lists my open inspections', async () => {
    renderApp('/inspections');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    expect(await screen.findByText('No inspections yet.')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'New inspection' }).length).toBeGreaterThan(1);
  });

  it('offers Back on New inspection and on an inspection: history back in the app, else the parent page', async () => {
    const first = renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await user.click(await screen.findByRole('link', { name: /Scan or find the order/ }));
    await user.click(await screen.findByRole('link', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Hello, Li' })).toBeInTheDocument();
    first.unmount();

    // Opened directly (no page before it in the app): the links lead to the parent page.
    const direct = renderApp('/inspect/new');
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    expect(await screen.findByRole('link', { name: 'Back' })).toHaveAttribute('href', '/');
    const orders = await screen.findByRole('list', { name: 'Order' });
    await user.click(orders.querySelector('button')!);
    await user.click(await screen.findByRole('button', { name: 'Start inspection' }));
    await screen.findByText(/Inspect \d+ of/);
    // Starting replaces New inspection in the history, so Back is not a way into the start form again.
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/inspections');
    expect(document.querySelector('.run-actions')).toContainElement(screen.getByRole('button', { name: /^Submit/ }));
    expect(document.querySelector('.page--action-bar')).not.toBeNull();
    // Round 5: Delete sits at the top on the row of Back, not in the bar beside Submit; it still asks first.
    const remove = screen.getByRole('button', { name: 'Delete inspection' });
    expect(document.querySelector('.page-topbar')).toContainElement(remove);
    expect(document.querySelector('.page-topbar')).toContainElement(screen.getByRole('link', { name: 'Back' }));
    expect(document.querySelector('.run-actions')).not.toContainElement(remove);
    await user.click(remove);
    const confirm = await screen.findByRole('dialog', { name: 'Delete inspection' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Delete inspection' })).toBeInTheDocument();
    direct.unmount();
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
    // No `capture`: a phone then offers its photo library as well as the camera.
    expect(screen.getByTestId('photo-input-photo')).toHaveAttribute('accept', 'image/*');
    expect(screen.getByTestId('photo-input-photo')).not.toHaveAttribute('capture');
    await user.upload(screen.getByTestId('photo-input-photo'), file);
    expect(await screen.findByRole('button', { name: /^Photo / })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/of \d+ answered/).textContent).not.toBe(before));

    await user.click(screen.getByRole('button', { name: 'Sign' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Li Wei');
  });

  it('logs a defect with cost on a failed item and lists it under Defects', async () => {
    const { api, unmount } = renderApp('/inspect/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await user.click(await screen.findByRole('radio', { name: 'In-line' }));
    const orders = await screen.findByRole('list', { name: 'Order' });
    await user.click(orders.querySelector('button')!);
    await user.click(await screen.findByRole('button', { name: 'Start inspection' }));
    await screen.findByText(/Inspect 5 of/);

    await user.click(screen.getByRole('radio', { name: 'Fail' }));
    await user.click((await screen.findAllByRole('button', { name: 'Log defect' }))[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Description'), 'Wrong die set-up');
    await user.selectOptions(within(dialog).getByLabelText('Disposition'), 'Rework');
    await user.type(within(dialog).getByLabelText(/^Hours/), '1.5');
    expect(within(dialog).getByText('CNY 240')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Defect logged: Wrong die set-up (1)')).toBeInTheDocument();
    expect(screen.getByText('Rework', { exact: false })).toBeInTheDocument();
    const page = await api.getDefects();
    expect(page.items[0]).toMatchObject({ description: 'Wrong die set-up', costTotal: 240, costDkk: 228, disposition: 'Rework', severity: 'Major' });

    unmount();
    renderApp('/defects', api);
    expect(await screen.findByText(/1 defects · 1 pcs · DKK 228/)).toBeInTheDocument();
  });

  it('shows submitted inspections under Approvals with a badge, and exports the register', async () => {
    const { api, unmount } = renderApp('/inspect/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    // Final inspection requires approval: answer everything through the API, then submit.
    const types = (await api.getLookups()).inspectionTypes;
    const finalType = types.find((x) => x.code === 'Final')!;
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 1 })).items[0]!;
    const template = (await api.matchTemplates(finalType.id, order.productTypeCode))[0]!;
    let i = await api.createInspection({ inspectionTypeId: finalType.id, templateId: template.id, orderId: order.id, lotSize: 100 });
    for (const item of i.content.sections.flatMap((s) => s.items)) {
      if (item.type === 'PassFail') i = await api.answer(i.id, item.id, { outcome: 'Pass' });
      if (item.type === 'Measurement') i = await api.answer(i.id, item.id, { numberValue: item.nominal });
      if (item.type === 'SingleChoice') i = await api.answer(i.id, item.id, { choices: [item.choices[0]!.id] });
      if (item.type === 'Signature') i = await api.addSignature(i.id, { itemId: item.id, imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    }
    expect(i.missing).toEqual([]);
    await api.submitInspection(i.id, i.version);
    unmount();

    renderApp('/approvals', api);
    expect((await screen.findAllByText(i.number)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('1')).some((el) => el.className.includes('badge'))).toBe(true);

    const csv = await api.exportInspections({ status: 'Submitted' });
    const text = await csv.blob.text();
    expect(text.split('\r\n')[0]).toContain('Number;Site;Inspection type');
    expect(text).toContain(`${i.number};CN;`);
  });

  it('downloads the report as PDF in the chosen language', async () => {
    // jsdom has no object URLs; saveBlob needs them.
    const createUrl = vi.fn(() => 'blob:report');
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createUrl;
      static revokeObjectURL = vi.fn();
    });
    const { api } = renderApp('/inspect/new');
    const spy = vi.spyOn(api, 'downloadReport');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Li Wei/ }));
    await user.click(await screen.findByRole('radio', { name: 'Final inspection' }));
    const orders = await screen.findByRole('list', { name: 'Order' });
    await user.click(orders.querySelector('button')!);
    await user.click(await screen.findByRole('button', { name: 'Start inspection' }));
    await screen.findByText(/Inspect \d+ of/);

    const language = screen.getByRole('combobox', { name: 'Report language' });
    expect(language).toHaveValue('en');
    expect(screen.getByText(/the report is marked “Draft, not approved”/)).toBeInTheDocument();
    await user.selectOptions(language, 'da');
    await user.click(screen.getByRole('button', { name: 'Download report (PDF)' }));
    await waitFor(() => expect(createUrl).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith(expect.any(String), 'da');

    // The demo placeholder is a valid PDF: the cross-reference offsets point at the objects.
    const file = await spy.mock.results[0]!.value;
    expect(file.fileName).toMatch(/-da\.pdf$/);
    expect(file.blob.type).toBe('application/pdf');
    const pdf = await file.blob.text();
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, n) => expect(pdf.slice(offset).startsWith(`${n + 1} 0 obj`)).toBe(true));
    vi.unstubAllGlobals();
  });
});
