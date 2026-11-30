import { act, renderHook } from '@testing-library/react';
import { useDebouncedValue } from './useDebouncedValue';

describe('useDebouncedValue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('returns the first value at once and a new one only after typing stops', () => {
    const { result, rerender } = renderHook(({ v }) => useDebouncedValue(v, 250), { initialProps: { v: '' } });
    expect(result.current).toBe('');
    rerender({ v: 'P' });
    act(() => void vi.advanceTimersByTime(100));
    rerender({ v: 'PO' });
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current).toBe('');
    act(() => void vi.advanceTimersByTime(60));
    expect(result.current).toBe('PO');
  });
});
