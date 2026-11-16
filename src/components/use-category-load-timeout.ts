import { useEffect, useState } from 'react';

/** Bound the initial wait without cancelling a request that may still populate the cache. */
export function useCategoryLoadTimeout(ready: boolean, failed: boolean): boolean {
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(!ready), ready || failed ? 0 : 8000);
    return () => clearTimeout(timer);
  }, [ready, failed]);
  return !ready && (timedOut || failed);
}
