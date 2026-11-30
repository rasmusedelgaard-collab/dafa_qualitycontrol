import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Field } from './Field';
import { SearchSelect } from './SearchSelect';

const SUPPLIERS = ['Vistula Foam', 'Baltic Rubber Compounds', 'Alpine Doors', 'Harbour Marine', 'Nordic Plast', 'Tianjin Elastomer', 'Ålborg Gummi', 'Česká Pěna'].map((n, i) => ({
  value: `s${i}`,
  label: n,
  hint: `S-100${i}`,
}));

function Harness() {
  const [value, setValue] = useState('');
  return (
    <>
      <SearchSelect label="Supplier" allLabel="All" options={SUPPLIERS} value={value} onChange={setValue} />
      <output>{value || 'none'}</output>
    </>
  );
}

describe('SearchSelect', () => {
  it('narrows the options as you type, ignoring case and accents, and works with the keyboard', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Supplier: All' }));
    const box = screen.getByRole('combobox', { name: 'Search Supplier' });
    expect(box).toHaveFocus();
    const list = screen.getByRole('listbox', { name: 'Supplier' });
    expect(within(list).getAllByRole('option')).toHaveLength(SUPPLIERS.length + 1);

    await user.type(box, 'ceska');
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Česká PěnaS-1007']);
    await user.clear(box);
    await user.type(box, 'S-1002');
    expect(within(list).getByRole('option', { name: /Alpine Doors/ })).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByText('s2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Supplier: Alpine Doors' })).toHaveFocus();

    // Arrow keys from the start of the list; Escape closes without a change.
    await user.click(screen.getByRole('button', { name: 'Supplier: Alpine Doors' }));
    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{Enter}');
    expect(screen.getByText('none')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Supplier: All' }));
    await user.type(screen.getByRole('combobox', { name: 'Search Supplier' }), 'zzz');
    expect(screen.getByText('No match')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByText('none')).toBeInTheDocument();
  });

  it('works as a form field: labelled by the Field, placeholder until a value is chosen', async () => {
    function Form() {
      const [value, setValue] = useState('');
      return (
        <Field label="Supplier" optional>
          {(p) => <SearchSelect {...p} variant="field" label="Supplier" allLabel="None" placeholder="Choose" searchFrom={0} options={SUPPLIERS} value={value || undefined} onChange={setValue} />}
        </Field>
      );
    }
    render(<Form />);
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: /Supplier/ });
    expect(trigger).toHaveTextContent('Choose');
    await user.click(trigger);
    await user.type(screen.getByRole('combobox', { name: 'Search Supplier' }), 'vistula{Enter}');
    expect(trigger).toHaveTextContent('Vistula Foam');
    expect(trigger).toHaveFocus();
  });
});
