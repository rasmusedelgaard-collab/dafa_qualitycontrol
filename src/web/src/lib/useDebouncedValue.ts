import { useEffect, useState } from 'react';

/**
 * The value, once it has stopped changing for `ms` (Release 4, E1). Search boxes whose text goes
 * to the server use it, so typing "PO-1234" asks once instead of once per letter. The first value
 * is returned at once (a page opened with a search in its address does not wait).
 */
export function useDebouncedValue<T>(value: T, ms = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
