/** 预算进度与月末天数的展示辅助（PRD §10.6）；已用金额由服务端预算 RPC 统计。 */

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
