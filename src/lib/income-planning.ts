/** Resolve the latest recurring month or an explicit one-month override; years are independent. */
export function effectiveIncomeTarget<T extends { period_type: string; period_start: string; continues: boolean }>(
  targets: readonly T[],
  periodType: 'month' | 'year',
  start: string,
): T | null {
  return (
    targets
      .filter(
        (item) =>
          item.period_type === periodType &&
          (periodType === 'month'
            ? item.period_start <= start && (item.continues || item.period_start === start)
            : item.period_start === start),
      )
      .sort((a, b) => b.period_start.localeCompare(a.period_start))[0] ?? null
  );
}

/** Classification belongs to the recorded category, not the current parent or name. */
export function incomeTypeTotals(
  rows: readonly { categoryId: string; amount: number }[],
  types: readonly { category_id: string; income_type: string }[],
) {
  const byId = new Map(types.map((entry) => [entry.category_id, entry.income_type]));
  const sums = { active: 0, passive: 0, unclassified: 0 };
  for (const row of rows) {
    const kind = byId.get(row.categoryId);
    if (kind === 'active' || kind === 'passive') sums[kind] += row.amount;
    else sums.unclassified += row.amount;
  }
  return sums;
}

/** 使用服务端按家庭时区聚合的普通收入，不包含目标取出。 */
export function sumOrdinaryIncome(
  days: readonly { date: string; incomeNormalAmount: number }[],
  start: string,
  end: string,
): number {
  return days.reduce((sum, day) => sum + (day.date >= start && day.date < end ? day.incomeNormalAmount : 0), 0);
}

/** Empty clears a target; otherwise accept a non-negative amount with at most two decimal places. */
export function parseIncomeGoalAmount(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  if (!/^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(trimmed)) return null;
  const [whole, fraction = ''] = trimmed.replace(',', '.').split('.');
  const digits = `${whole || '0'}${fraction.padEnd(2, '0')}`.replace(/^0+/, '') || '0';
  const maximum = String(Number.MAX_SAFE_INTEGER);
  if (digits.length > maximum.length || (digits.length === maximum.length && digits > maximum)) return null;
  return Number(digits);
}

/** Format an integer-cent target for editing without floating-point rounding. */
export function incomeGoalInputValue(amount: number): string {
  if (!amount) return '';
  const whole = Math.floor(amount / 100);
  const fraction = String(amount % 100).padStart(2, '0');
  return fraction === '00' ? String(whole) : `${whole}.${fraction}`;
}
