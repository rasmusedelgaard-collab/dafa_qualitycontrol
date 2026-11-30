import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { filtersDiffer } from '../lib/urlFilters';
import { ClearFilters } from './ClearFilters';

function Harness() {
  const [site, setSite] = useState<string | undefined>('DK');
  return (
    <>
      <button type="button" onClick={() => setSite('PL')}>
        Pick PL
      </button>
      <ClearFilters active={!!site} onClear={() => setSite(undefined)} />
      <output>{site ?? 'all'}</output>
    </>
  );
}

describe('ClearFilters', () => {
  it('shows while a filter is set and clears it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('status')).toHaveTextContent('all');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pick PL' }));
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });

  it('compares filters with their defaults', () => {
    expect(filtersDiffer({}, {})).toBe(false);
    expect(filtersDiffer({ status: undefined, mine: false, q: '' })).toBe(false);
    expect(filtersDiffer({ status: 'Open' }, { status: 'Open' })).toBe(false);
    expect(filtersDiffer({ status: 'Closed' }, { status: 'Open' })).toBe(true);
    expect(filtersDiffer({}, { status: 'Open' })).toBe(true);
    expect(filtersDiffer({ siteId: 'x' })).toBe(true);
  });
});
