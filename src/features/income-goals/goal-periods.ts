import { calendarDateInTimeZone } from '@/lib/format';
import { addDays, localDateKey } from '@/lib/local-date';

/** 当前家庭日历月、年和不含明天的收入统计范围。 */
export function goalPeriodKeys(timeZone: string | null | undefined, now: Date) {
  const today = calendarDateInTimeZone(timeZone, now);
  const year = today.getFullYear();
  const month = today.getMonth();
  return {
    year,
    monthStart: localDateKey(new Date(year, month, 1, 12)),
    nextMonthStart: localDateKey(new Date(year, month + 1, 1, 12)),
    yearStart: localDateKey(new Date(year, 0, 1, 12)),
    previousStart: localDateKey(new Date(year - 1, 11, 31, 12)),
    end: localDateKey(addDays(today, 1)),
  };
}
