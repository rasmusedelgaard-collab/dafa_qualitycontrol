import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { filtersSet } from '../lib/urlFilters';
import { ClearFilters } from './ClearFilters';
import { FilterBar } from './FilterBar';

function Harness({ initial = {} }: { initial?: Record<string, string | undefined> }) {
  const [filters, setFilters] = useState(initial);
  return (
    <FilterBar active={filtersSet(filters)} aside={<ClearFilters active={filtersSet(filters) > 0} onClear={() => setFilters({})} />}>
      <button type="button" onClick={() => setFilters((f) => ({ ...f, site: 'PL' }))}>
        Site PL
      </button>
      <button type="button" onClick={() => setFilters((f) => ({ ...f, status: 'Open' }))}>
        Status open
      </button>
    </FilterBar>
  );
}

describe('FilterBar (round 5)', () => {
  it('starts folded, opens with an accessible toggle and remembers the choice', async () => {
    const user = userEvent.setup();
    const first = render(<Harness />);
    const toggle = screen.getByRole('button', { name: 'Show all filters' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const region = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(region).not.toBeVisible();
    expect(screen.queryByRole('button', { name: 'Site PL' })).not.toBeInTheDocument();

    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide filters' })).toHaveAttribute('aria-expanded', 'true');
    expect(region).toBeVisible();
    expect(screen.getByRole('button', { name: 'Site PL' })).toBeInTheDocument();
    first.unmount();

    // Opened stays opened on the next filter row.
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Hide filters' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('counts the folded filters that are set and keeps Clear filters in view', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ site: 'DK', status: 'Open', q: '' }} />);
    expect(screen.getByRole('button', { name: 'Show all filters (2)' })).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeVisible();

    // Opened, the filters are in view and there is no count; Clear filters is still there.
    await user.click(screen.getByRole('button', { name: 'Show all filters (2)' }));
    expect(screen.getByRole('button', { name: 'Hide filters' })).not.toHaveTextContent('2');
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide filters' }));
    expect(screen.getByRole('button', { name: 'Show all filters' })).toBeInTheDocument();
  });

  it('counts the filters that differ from their defaults', () => {
    expect(filtersSet({})).toBe(0);
    expect(filtersSet({ status: 'Open' }, { status: 'Open' })).toBe(0);
    expect(filtersSet({ status: 'Closed', siteId: 'x', mine: false }, { status: 'Open' })).toBe(2);
  });
});
