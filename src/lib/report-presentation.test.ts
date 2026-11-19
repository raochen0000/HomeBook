import { describe, expect, it } from 'vitest';

import type { ReportCardId } from './report-cards';
import {
  compactReportCards,
  reportChartScale,
  reportComparisonChange,
  reportComparisonRangeLabel,
  reportBalanceTitleKey,
} from './report-presentation';

describe('balance analysis title', () => {
  it('matches each source card and falls back for old or invalid links', () => {
    expect(reportBalanceTitleKey('income-expense')).toBe('report.familyFlowTrend');
    expect(reportBalanceTitleKey('waterfall')).toBe('report.familyBreakdown');
    expect(reportBalanceTitleKey('rate')).toBe('report.familyRate');
    expect(reportBalanceTitleKey(undefined)).toBe('report.balance');
    expect(reportBalanceTitleKey('unknown')).toBe('report.balance');
  });
});

describe('reportChartScale', () => {
  it('uses a shared zero baseline and keeps the comparison data close to the top of the axis', () => {
    const scale = reportChartScale([1150000, 1100000, 675717, 875455, 474283, 224545]);
    expect(scale).toEqual({ min: 0, max: 1200000, ticks: [0, 600000, 1200000] });
    expect((675717 - scale.min) / (875455 - scale.min)).toBeCloseTo(675717 / 875455);
  });

  it('includes both sides of zero so a deficit is drawn below the baseline at the same scale', () => {
    const scale = reportChartScale([-275000, 150000, 0]);
    expect(scale.min).toBeLessThanOrEqual(-275000);
    expect(scale.max).toBeGreaterThanOrEqual(150000);
    expect(scale.ticks).toContain(0);
    expect(reportChartScale([-200, -100]).max).toBe(0);
  });

  it('has a finite nonzero span for empty, zero and cent-sized data', () => {
    for (const values of [[], [0, 0], [1], [-1, 1], [Number.NaN, Number.POSITIVE_INFINITY]]) {
      const scale = reportChartScale(values);
      expect(Number.isFinite(scale.max - scale.min)).toBe(true);
      expect(scale.max).toBeGreaterThan(scale.min);
      expect(scale.ticks).toContain(0);
    }
  });
});

describe('reportComparisonRangeLabel', () => {
  const today = new Date(2026, 10, 9);

  it('keeps the exact comparable window visible, including a single completed day', () => {
    expect(reportComparisonRangeLabel(new Date(2026, 10, 1), new Date(2026, 10, 8), today, 'en-US')).toBe('11/1–11/8');
    expect(reportComparisonRangeLabel(new Date(2026, 10, 1), new Date(2026, 10, 1), today, 'en-US')).toBe('11/1');
  });

  it('retains years in historical and cross-year windows', () => {
    expect(reportComparisonRangeLabel(new Date(2025, 10, 1), new Date(2025, 10, 8), today, 'en-US')).toBe(
      '11/1/2025–11/8/2025',
    );
    expect(reportComparisonRangeLabel(new Date(2025, 11, 25), new Date(2026, 0, 2), today, 'en-US')).toBe(
      '12/25/2025–1/2/2026',
    );
  });
});

describe('reportComparisonChange', () => {
  it('uses percentages for ordinary income and expense with a positive previous base', () => {
    expect(reportComparisonChange(150, 100, true, true)).toEqual({ kind: 'percent', value: 50 });
    expect(reportComparisonChange(0, 100, true, true)).toEqual({ kind: 'percent', value: -100 });
  });

  it('distinguishes absent records from a recorded zero rather than celebrating an empty window', () => {
    expect(reportComparisonChange(0, 100, false, true)).toEqual({ kind: 'no-current' });
    expect(reportComparisonChange(100, 0, true, false)).toEqual({ kind: 'no-previous' });
    expect(reportComparisonChange(0, 0, false, false)).toEqual({ kind: 'no-records' });
  });

  it('measures the direction of balance changes against the absolute previous balance', () => {
    expect(reportComparisonChange(240679, 445355, true, true)).toMatchObject({ kind: 'percent' });
    expect(reportComparisonChange(100, -200, true, true)).toEqual({ kind: 'percent', value: 150 });
    expect(reportComparisonChange(-300, -200, true, true)).toEqual({ kind: 'percent', value: -50 });
    expect(reportComparisonChange(-100, 200, true, true)).toEqual({ kind: 'percent', value: -150 });
  });

  it('shows an amount delta for a zero base or when requested by the summary card', () => {
    expect(reportComparisonChange(100, 0, true, true)).toEqual({ kind: 'amount', value: 100 });
    expect(reportComparisonChange(100, -200, true, true, { amountOnly: true })).toEqual({ kind: 'amount', value: 300 });
  });
});

describe('compactReportCards', () => {
  const empty = new Set<ReportCardId>(['expense_category', 'category_mom', 'member', 'top_expenses']);

  it('consolidates adjacent empty cards without moving history, populated cards or family cards', () => {
    expect(
      compactReportCards(['overview', 'expense_trend', 'expense_category', 'category_mom', 'budget', 'member'], empty),
    ).toEqual([
      { kind: 'card', id: 'overview' },
      { kind: 'card', id: 'expense_trend' },
      { kind: 'empty', ids: ['expense_category', 'category_mom'] },
      { kind: 'card', id: 'budget' },
      { kind: 'empty', ids: ['member'] },
    ]);
  });

  it('does not restore hidden cards or require the trend card to be visible', () => {
    expect(compactReportCards(['overview', 'member'], empty)).toEqual([
      { kind: 'card', id: 'overview' },
      { kind: 'empty', ids: ['member'] },
    ]);
  });

  it('preserves the supplied custom order and never mutates stored preferences', () => {
    const order: ReportCardId[] = ['overview', 'top_expenses', 'expense_category', 'expense_trend'];
    const original = [...order];
    expect(compactReportCards(order, empty)).toEqual([
      { kind: 'card', id: 'overview' },
      { kind: 'empty', ids: ['top_expenses', 'expense_category'] },
      { kind: 'card', id: 'expense_trend' },
    ]);
    expect(order).toEqual(original);
    expect(compactReportCards(order, new Set())).toEqual(order.map((id) => ({ kind: 'card', id })));
  });
});
