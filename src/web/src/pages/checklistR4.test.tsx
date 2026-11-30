import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test/renderApp';
import { ChoiceChips, ColourSlider, CounterInput, DateAnswer, ScaleButtons, StarRating, TimeAnswer } from './inspect/AnswerInputs';
import { TYPE_IDS } from '../api/mock/seedReference';
import { createMockApi } from '../api/mock/mockApi';
import { USERS } from '../test/renderApp';

const signIn = async (name: RegExp) => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name }));
  return user;
};

describe('answer controls (Release 4, C2)', () => {
  it('rates with stars by tap and by keyboard, and clears with a second tap', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<StarRating label="Overall" value={null} max={5} onChange={onChange} />);
    const group = screen.getByRole('radiogroup', { name: 'Overall' });
    expect(within(group).getAllByRole('radio')).toHaveLength(5);
    await user.click(screen.getByRole('radio', { name: '4 of 5 stars' }));
    expect(onChange).toHaveBeenLastCalledWith(4);
    rerender(<StarRating label="Overall" value={4} max={5} onChange={onChange} />);
    expect(screen.getByText('4 of 5')).toBeInTheDocument();
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(3);
    await user.click(screen.getByRole('radio', { name: '4 of 5 stars' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('picks a number on a scale of buttons coloured by the pass mark', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ScaleButtons label="Labels" value={7} min={1} max={10} passMark={6} lowLabel="Unreadable" highLabel="Perfect" onChange={onChange} />);
    const buttons = screen.getAllByRole('radio');
    expect(buttons).toHaveLength(10);
    expect(buttons[0]).toHaveClass('ans-grade--red');
    expect(buttons[9]).toHaveClass('ans-grade--green');
    expect(screen.getByRole('radio', { name: '7' })).toBeChecked();
    expect(screen.getByText('Unreadable')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '3' }));
    expect(onChange).toHaveBeenLastCalledWith(3);
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(10);
  });

  it('moves the colour slider by keyboard and by tapping a step, snapping to the steps', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ColourSlider label="Cleanliness" value={6} min={0} max={10} step={2} lowLabel="Dirty" highLabel="Clean" onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Cleanliness' });
    expect(slider).toHaveAttribute('aria-valuenow', '6');
    expect(slider).toHaveAttribute('aria-valuemax', '10');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(8);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(0);
    await user.click(screen.getByRole('button', { name: '4', hidden: true }));
    expect(onChange).toHaveBeenLastCalledWith(4);
  });

  it('counts with large minus and plus buttons and never goes below zero', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<CounterInput label="Pallets" value={null} unit="pal." onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Less: Pallets' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'More: Pallets' }));
    expect(onChange).toHaveBeenLastCalledWith(1);
    rerender(<CounterInput label="Pallets" value={5} unit="pal." onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Less: Pallets' }));
    expect(onChange).toHaveBeenLastCalledWith(4);
    const box = screen.getByRole('textbox', { name: 'Pallets' });
    await user.clear(box);
    await user.type(box, '12{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(12);
  });

  it('fills a date with Today, a time with Now, and toggles choice chips', async () => {
    const user = userEvent.setup();
    const onDate = vi.fn();
    const onTime = vi.fn();
    const onChips = vi.fn();
    render(
      <>
        <DateAnswer label="Production date" value={null} onChange={onDate} />
        <TimeAnswer label="Loading" value={null} onChange={onTime} />
        <ChoiceChips label="Seen" options={[{ id: 'a', label: 'Scratches' }, { id: 'b', label: 'Dents' }]} value={['a']} onChange={onChips} />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(onDate.mock.calls[0]![0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await user.click(screen.getByRole('button', { name: 'Now' }));
    expect(onTime.mock.calls[0]![0]).toMatch(/^\d{2}:\d{2}$/);
    expect(screen.getByRole('button', { name: 'Scratches' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Dents' }));
    expect(onChips).toHaveBeenLastCalledWith(['a', 'b']);
  });
});

describe('the outgoing-delivery showcase (Release 4, C2, P05, P10, P13)', () => {
  it('shows follow-ups by rule, the spec revision, the score and notifies the QC manager', async () => {
    // Jonas Berg (inspector, Denmark), working in English.
    const api = createMockApi();
    await api.devLogin(USERS.inspectorDk);
    await api.setLanguage('en');
    const order = (await api.searchOrders({ kind: 'Production', pageSize: 100 })).items.find((o) => o.productTypeCode === 'PROFILE')!;
    const template = (await api.matchTemplates(TYPE_IDS.Outgoing, null)).find((t) => t.name.startsWith('Outgoing'))!;
    const started = await api.createInspection({ inspectionTypeId: TYPE_IDS.Outgoing, templateId: template.id, orderId: order.id, lotSize: 100 });
    expect(started.specification).toMatchObject({ productTypeCode: 'PROFILE', revision: 1 });
    expect(started.hiddenItemIds).toEqual(expect.arrayContaining(['missing', 'seen']));

    renderApp(`/inspections/${started.id}`, api);
    const user = userEvent.setup();
    expect(await screen.findByText(/Limits from the PROFILE specification, revision 1/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Score' })).toBeInTheDocument();
    // Wall thickness takes the PROFILE limits, critical to quality.
    expect(screen.getAllByText('Critical to quality').length).toBeGreaterThan(0);
    expect(screen.queryByText('Which items or quantities are missing?')).not.toBeInTheDocument();

    const complete = screen.getAllByRole('radiogroup', { name: 'Is the delivery complete according to the packing list?' })[0]!;
    await user.click(within(complete).getByRole('radio', { name: 'No' }));
    expect((await screen.findAllByText('Which items or quantities are missing?')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Follow-up').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Your answer needs a photo.').length).toBeGreaterThan(0);

    const rating = screen.getAllByRole('radiogroup', { name: 'Overall appearance' })[0]!;
    await user.click(within(rating).getByRole('radio', { name: '2 of 5 stars' }));
    expect((await screen.findAllByText('What did you see?')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Your answer needs a comment.').length).toBeGreaterThan(0);

    const now = await api.getInspection(started.id);
    expect(now.score).toMatchObject({ rule: 'Both', passPercent: 80, passed: false });
    expect(now.missing).toEqual(expect.arrayContaining(['Add a comment to "Overall appearance".']));
    // The rule told the site's QC manager (Mette Holm) once, in Danish.
    const mette = api.ctx.db.notifications.filter((n) => n.kind === 'ChecklistAlert');
    expect(mette).toHaveLength(1);
    expect(mette[0]!.text).toContain('Nej');
  });
});

describe('checklist editor and specifications (Release 4)', () => {
  it('adds a rule, points and the score rule without code, and the API keeps them', async () => {
    const { api } = renderApp('/templates');
    const user = await signIn(/Sara Dahl/);
    await user.click(await screen.findByRole('button', { name: 'New checklist' }));
    await user.click(await screen.findByLabelText('Final inspection'));
    await user.click(within(screen.getByRole('radiogroup', { name: 'How the result is decided' })).getByRole('radio', { name: 'Both' }));
    expect(screen.getByLabelText('Pass mark (%)')).toHaveValue(80);
    await user.click(screen.getByRole('button', { name: 'Add section' }));
    await user.type(screen.getByLabelText('Section title'), 'Visual');
    await user.type(screen.getByLabelText('Question'), 'Overall look');
    await user.selectOptions(screen.getByLabelText('Answer type'), 'Rating');
    await user.click(screen.getByRole('button', { name: 'Add item' }));
    const questions = screen.getAllByLabelText('Question');
    await user.type(questions[1]!, 'What is wrong?');
    await user.selectOptions(screen.getAllByLabelText('Answer type')[1]!, 'Text');

    await user.click(screen.getAllByRole('button', { name: 'Add rule' })[0]!);
    const ruleBox = screen.getByRole('group', { name: 'Rule 1' });
    expect(within(ruleBox).getByLabelText('Rule 1: when')).toHaveValue('Below');
    await user.type(within(ruleBox).getByLabelText('Value'), '3');
    await user.click(within(ruleBox).getByRole('checkbox', { name: 'What is wrong?' }));
    await user.click(within(ruleBox).getByRole('checkbox', { name: 'Require a comment' }));
    await user.click(within(ruleBox).getByRole('checkbox', { name: 'QC managers of the site' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await screen.findByRole('button', { name: 'Saved' });

    const saved = (await api.getTemplates()).find((t) => t.name === 'New checklist' && t.status === 'Draft')!;
    const full = await api.getTemplate(saved.id);
    const [rated, follow] = full.content.sections[0]!.items;
    expect(full.content.scoring).toEqual({ rule: 'Both', passPercent: 80 });
    expect(rated).toMatchObject({ type: 'Rating', scaleMax: 5, passThreshold: 3 });
    expect(rated!.rules![0]).toMatchObject({ when: 'Below', value: 3, showItemIds: [follow!.id], requireComment: true, notifyRoles: ['QcManager'] });
  });

  it('refuses a rule that points back, as the API does', async () => {
    const { api } = renderApp('/');
    await signIn(/Sara Dahl/);
    const t = await api.createTemplate({
      name: 'Backwards',
      description: null,
      inspectionTypeIds: [TYPE_IDS.Final],
      productTypeIds: [],
      sampling: { method: 'None', fixedSampleSize: null, samplePercent: null, aqlLevel: 'II', aqlTightened: false, aqlCritical: null, aqlMajor: null, aqlMinor: null },
      content: {
        sections: [
          {
            id: 's',
            title: { en: 'S' },
            items: [
              { id: 'a', type: 'Text', text: { en: 'A' }, help: null, required: true, photoOnFail: false, severity: 'Minor', nominal: null, min: null, max: null, unit: null, choices: [] },
              { id: 'b', type: 'PassFail', text: { en: 'B' }, help: null, required: true, photoOnFail: false, severity: 'Minor', nominal: null, min: null, max: null, unit: null, choices: [], rules: [{ id: 'r', when: 'Fail', choiceIds: [], value: null, min: null, max: null, showItemIds: ['a'], requirePhoto: false, requireComment: false, notifyUserIds: [], notifyRoles: [], skipSectionIds: [] }] },
            ],
          },
        ],
      },
    }).catch((e: Error) => e);
    expect(t).toBeInstanceOf(Error);
    expect((t as Error).message).toBe('Follow-up questions must come after the question with the rule.');
  });

  it('keeps a specification per product type with revisions', async () => {
    const { api } = renderApp('/settings/product-types');
    const user = await signIn(/Sara Dahl/);
    await screen.findByRole('heading', { name: 'Specifications' });
    expect(await screen.findByText(/^Revision 1/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('WALL')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add characteristic' }));
    const keys = screen.getAllByLabelText('Key');
    await user.type(keys[keys.length - 1]!, 'len');
    const names = screen.getAllByLabelText('Name');
    await user.type(names[names.length - 1]!, 'Length');
    const uppers = screen.getAllByLabelText('Upper limit');
    await user.type(uppers[uppers.length - 1]!, '1200');
    await user.click(screen.getByRole('button', { name: 'Save as revision 2' }));
    await waitFor(async () => expect((await api.getSpecifications('2c000000-0000-4000-8000-000000000001')).revision).toBe(2));
    const spec = await api.getSpecifications('2c000000-0000-4000-8000-000000000001');
    expect(spec.characteristics.map((c) => c.key)).toEqual(['WIDTH', 'HEIGHT', 'WALL', 'LEN']);
    expect((await api.getSpecKeys()).find((k) => k.key === 'LEN')).toMatchObject({ productTypeCodes: ['PROFILE'] });
  });
});
