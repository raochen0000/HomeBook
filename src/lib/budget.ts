/** 预算进度、生效月与月末天数（PRD §10）；已用金额由服务端按账期现算。 */

import { currentPeriod, monthLabel } from '@/lib/format';

export type BudgetSpan = { period: string; continues: boolean };

/** 不晚于目标月、且仍对该月生效的最后一条预算。设预算之前的月份为空。 */
export function effectiveBudget<T extends BudgetSpan>(rows: readonly T[], period: string): T | null {
  return (
    rows
      .filter((row) => row.period <= period && (row.continues || row.period === period))
      .sort((a, b) => b.period.localeCompare(a.period))[0] ?? null
  );
}

/** 本月是单独额度时，下月会回到的总额；没有可回到的额度时为空。 */
export function resumeBudgetAmount<T extends BudgetSpan & { total_amount: number }>(
  rows: readonly T[],
  period: string,
): number | null {
  const current = effectiveBudget(rows, period);
  if (!current || current.continues || current.period !== period) return null;
  return effectiveBudget(rows, shiftPeriod(period, 1))?.total_amount ?? null;
}

/**
 * 若把本月改成「仅本月」，下月会使用的已保存总额。
 * 用的是改之前已经生效的额度，不含输入框里还没保存的数字。之前没有每月额度时为空。
 */
export function onceFallbackAmount<T extends BudgetSpan & { total_amount: number }>(
  rows: readonly T[],
  period: string,
): number | null {
  const current = effectiveBudget(rows, period);
  if (!current) return null;
  const next = shiftPeriod(period, 1);
  if (current.period === period && current.continues && !rows.some((row) => row.period === next)) {
    return current.total_amount;
  }
  const adjusted = rows.map((row) => (row.period === period && row.continues ? { ...row, continues: false } : row));
  return effectiveBudget(adjusted, next)?.total_amount ?? null;
}

/** 账期平移。`shiftPeriod('2026-12', 1)` 为 `2027-01`。 */
export function shiftPeriod(period: string, delta: number): string {
  const [year, month] = period.split('-').map(Number);
  return currentPeriod(new Date(year, month - 1 + delta, 1));
}

/** 预算页上的月份名，跨年时带年份。 */
export function periodMonthLabel(period: string): string {
  const [year, month] = period.split('-').map(Number);
  return monthLabel(new Date(year, month - 1, 1));
}

/** 当月距月底剩余天数（含今天为 0）。 */
export function daysToMonthEnd(date = new Date()): number {
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return lastDay - date.getDate();
}

export type BudgetLevel = 'normal' | 'warning' | 'danger';

/** 进度颜色档：<80% 正常，80%~100% 预警，>100% 超支。 */
export function budgetLevel(pct: number): BudgetLevel {
  if (pct > 100) return 'danger';
  if (pct >= 80) return 'warning';
  return 'normal';
}
