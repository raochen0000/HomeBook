import type { ReportCardId } from './report-cards';

/** One linear, zero-inclusive scale for every series, including negative balances. Values are cents. */
export function reportChartScale(values: readonly number[]): { min: number; max: number; ticks: number[] } {
  const finite = values.filter(Number.isFinite);
  const low = Math.min(0, ...finite);
  const high = Math.max(0, ...finite);
  const extent = Math.max(1, high - low);
  const step = Math.max(1, 10 ** (Math.floor(Math.log10(extent)) - 1));
  const min = Math.floor(low / step) * step;
  const max = Math.max(min + step, Math.ceil(high / step) * step);
  return { min, max, ticks: [...new Set([min, min < 0 && max > 0 ? 0 : Math.round((min + max) / 2), max])] };
}

/** Hermes supports format(), but not every supported iOS runtime has formatRange(). */
export function reportComparisonRangeLabel(start: Date, endInclusive: Date, today: Date, locale: string): string {
  const formatter = new Intl.DateTimeFormat(locale, {
    month: 'numeric',
    day: 'numeric',
    ...(start.getFullYear() !== today.getFullYear() || start.getFullYear() !== endInclusive.getFullYear()
      ? { year: 'numeric' as const }
      : {}),
  });
  const from = formatter.format(start);
  const to = formatter.format(endInclusive);
  return from === to ? from : `${from}–${to}`;
}

type Change =
  | { kind: 'percent' | 'amount'; value: number }
  | { kind: 'no-current' }
  | { kind: 'no-previous' }
  | { kind: 'no-records' };

/** The absolute base keeps the direction meaningful when last period ended in a deficit. */
export function reportComparisonChange(
  current: number,
  previous: number,
  currentHasRecords: boolean,
  previousHasRecords: boolean,
  { amountOnly = false }: { amountOnly?: boolean } = {},
): Change {
  if (!currentHasRecords && !previousHasRecords) return { kind: 'no-records' };
  if (!currentHasRecords) return { kind: 'no-current' };
  if (!previousHasRecords) return { kind: 'no-previous' };
  if (amountOnly || previous === 0) return { kind: 'amount', value: current - previous };
  return { kind: 'percent', value: ((current - previous) / Math.abs(previous)) * 100 };
}

export type ReportDisplayBlock = { kind: 'card'; id: ReportCardId } | { kind: 'empty'; ids: ReportCardId[] };

/** Only adjacent empty cards merge. The caller supplies the already-visible order. */
export function compactReportCards(
  order: readonly ReportCardId[],
  empty: ReadonlySet<ReportCardId>,
): ReportDisplayBlock[] {
  const blocks: ReportDisplayBlock[] = [];
  for (const id of order) {
    if (!empty.has(id)) {
      blocks.push({ kind: 'card', id });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.kind === 'empty') last.ids.push(id);
    else blocks.push({ kind: 'empty', ids: [id] });
  }
  return blocks;
}
/** 结余分析共用内容，但导航标题应与来源卡片一致。 */
export function reportBalanceTitleKey(source: string | undefined) {
  if (source === 'income-expense') return 'report.familyFlowTrend';
  if (source === 'waterfall') return 'report.familyBreakdown';
  if (source === 'rate') return 'report.familyRate';
  return 'report.balance';
}
