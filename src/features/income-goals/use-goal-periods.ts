import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { goalPeriodKeys } from './goal-periods';

/** 家庭时区的月、年边界；前台跨日和恢复前台时同步刷新。 */
export function useGoalPeriods(timeZone: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(Date.now());
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return goalPeriodKeys(timeZone, new Date(now));
}
