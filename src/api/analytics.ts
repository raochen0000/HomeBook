/** 服务端完整统计：RPC 以当前家庭和家庭账期时区聚合，客户端不再由最近流水累加。 */
import { skipToken, useInfiniteQuery, useQuery } from '@tanstack/react-query';

import type { Database, Json } from '@/lib/database.types';
import { supabase } from '@/lib/supabase';
import { parseMonthlySummaryStory, type MonthlySummaryStory } from '@/lib/monthly-summary-story';

import { queryKeys } from './keys';

export type MonthlySummaryAnalytics = Database['public']['Functions']['get_monthly_summary']['Returns'][number];
export type FamilyActivityAnalytics = Database['public']['Functions']['get_family_activity']['Returns'][number];

type ReportSummary = {
  transactionCount: number;
  incomeAmount: number;
  expenseAmount: number;
  expenseNormalAmount: number;
};
export type ReportAnalytics = {
  summary: ReportSummary;
  expenseCategories: { categoryId: string; currentAmount: number; previousAmount: number }[];
  incomeCategories: { categoryId: string; amount: number }[];
  expenseCategoryChildren: { parentId: string; categoryId: string; currentAmount: number; previousAmount: number }[];
  incomeCategoryChildren: { parentId: string; categoryId: string; amount: number }[];
  members: {
    userId: string;
    count: number;
    incomeAmount: number;
    expenseAmount: number;
    expenseNormalAmount: number;
  }[];
  memberCategories: { userId: string; categoryId: string; amount: number }[];
  topExpenses: { id: string; categoryId: string; note: string | null; amount: number; occurredAt: string }[];
  days: {
    date: string;
    incomeAmount: number;
    expenseAmount: number;
    incomeNormalAmount: number;
    expenseNormalAmount: number;
  }[];
};
export type ReportAnalyticsInput = {
  start: string;
  end: string;
  previousStart: string;
  historyStart: string;
  memberIds: string[];
  categoryIds: string[];
};

export const EMPTY_REPORT_ANALYTICS: ReportAnalytics = {
  summary: { transactionCount: 0, incomeAmount: 0, expenseAmount: 0, expenseNormalAmount: 0 },
  expenseCategories: [],
  incomeCategories: [],
  expenseCategoryChildren: [],
  incomeCategoryChildren: [],
  members: [],
  memberCategories: [],
  topExpenses: [],
  days: [],
};

function asRecord(value: Json | undefined): Record<string, Json | undefined> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function asNumber(value: Json | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function asString(value: Json | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

function asRows<T>(value: Json | undefined, map: (row: Record<string, Json | undefined>) => T | null): T[] {
  return Array.isArray(value)
    ? value.flatMap((item) => {
        const parsed = asRecord(item);
        const result = parsed ? map(parsed) : null;
        return result ? [result] : [];
      })
    : [];
}

function parseReportExpense(row: Record<string, Json | undefined>): ReportAnalytics['topExpenses'][number] | null {
  const id = asString(row.id);
  const categoryId = asString(row.categoryId);
  const occurredAt = asString(row.occurredAt);
  return id && categoryId && occurredAt
    ? { id, categoryId, occurredAt, note: asString(row.note), amount: asNumber(row.amount) }
    : null;
}

function parseReportAnalytics(value: Json): ReportAnalytics {
  const root = asRecord(value);
  if (!root) return EMPTY_REPORT_ANALYTICS;
  const summary = asRecord(root.summary) ?? {};
  return {
    summary: {
      transactionCount: asNumber(summary.transactionCount),
      incomeAmount: asNumber(summary.incomeAmount),
      expenseAmount: asNumber(summary.expenseAmount),
      expenseNormalAmount: asNumber(summary.expenseNormalAmount),
    },
    expenseCategories: asRows(root.expenseCategories, (row) => {
      const categoryId = asString(row.categoryId);
      return categoryId
        ? { categoryId, currentAmount: asNumber(row.currentAmount), previousAmount: asNumber(row.previousAmount) }
        : null;
    }),
    incomeCategories: asRows(root.incomeCategories, (row) => {
      const categoryId = asString(row.categoryId);
      return categoryId ? { categoryId, amount: asNumber(row.amount) } : null;
    }),
    expenseCategoryChildren: asRows(root.expenseCategoryChildren, (row) => {
      const parentId = asString(row.parentId);
      const categoryId = asString(row.categoryId);
      return parentId && categoryId
        ? {
            parentId,
            categoryId,
            currentAmount: asNumber(row.currentAmount),
            previousAmount: asNumber(row.previousAmount),
          }
        : null;
    }),
    incomeCategoryChildren: asRows(root.incomeCategoryChildren, (row) => {
      const parentId = asString(row.parentId);
      const categoryId = asString(row.categoryId);
      return parentId && categoryId ? { parentId, categoryId, amount: asNumber(row.amount) } : null;
    }),
    members: asRows(root.members, (row) => {
      const userId = asString(row.userId);
      return userId
        ? {
            userId,
            count: asNumber(row.count),
            incomeAmount: asNumber(row.incomeAmount),
            expenseAmount: asNumber(row.expenseAmount),
            expenseNormalAmount: asNumber(row.expenseNormalAmount),
          }
        : null;
    }),
    memberCategories: asRows(root.memberCategories, (row) => {
      const userId = asString(row.userId);
      const categoryId = asString(row.categoryId);
      return userId && categoryId ? { userId, categoryId, amount: asNumber(row.amount) } : null;
    }),
    topExpenses: asRows(root.topExpenses, parseReportExpense),
    days: asRows(root.days, (row) => {
      const date = asString(row.date);
      return date
        ? {
            date,
            incomeAmount: asNumber(row.incomeAmount),
            expenseAmount: asNumber(row.expenseAmount),
            incomeNormalAmount: asNumber(row.incomeNormalAmount),
            expenseNormalAmount: asNumber(row.expenseNormalAmount),
          }
        : null;
    }),
  };
}

function parseCategoryUsage(value: Json): Map<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return new Map();
  return new Map(
    Object.entries(value).flatMap(([categoryId, amount]) =>
      typeof amount === 'number' && Number.isFinite(amount) ? [[categoryId, amount] as const] : [],
    ),
  );
}

export type BudgetProgress = { usedAmount: number; byCategory: Map<string, number> };

export async function fetchMonthlySummary(
  period: string,
  signal?: AbortSignal,
): Promise<MonthlySummaryAnalytics | null> {
  const request = supabase.rpc('get_monthly_summary', { p_period: period });
  const { data, error } = await (signal ? request.abortSignal(signal) : request).maybeSingle();
  if (error) throw error;
  return data;
}

export function useMonthlySummary(period: string) {
  return useQuery({
    queryKey: queryKeys.monthlySummary(period),
    queryFn: ({ signal }) => fetchMonthlySummary(period, signal),
  });
}

export async function fetchMonthlySummaryStory(period: string, signal?: AbortSignal): Promise<MonthlySummaryStory> {
  const request = supabase.rpc('get_monthly_summary_story', { p_period: period });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseMonthlySummaryStory(data);
}

export function useMonthlySummaryStory(period: string) {
  return useQuery({
    queryKey: queryKeys.monthlySummaryStory(period),
    queryFn: ({ signal }) => fetchMonthlySummaryStory(period, signal),
  });
}

export async function fetchBudgetProgress(period: string): Promise<BudgetProgress> {
  const { data, error } = await supabase.rpc('get_budget_progress', { p_period: period }).maybeSingle();
  if (error) throw error;
  return { usedAmount: data?.used_amount ?? 0, byCategory: parseCategoryUsage(data?.category_usage ?? {}) };
}

export function useBudgetProgress(period: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.budgetProgress(period), queryFn: () => fetchBudgetProgress(period), enabled });
}

export async function fetchFamilyActivity(): Promise<FamilyActivityAnalytics | null> {
  const { data, error } = await supabase.rpc('get_family_activity').maybeSingle();
  if (error) throw error;
  return data;
}

export function useFamilyActivity() {
  return useQuery({ queryKey: queryKeys.familyActivity, queryFn: fetchFamilyActivity });
}

export async function fetchReportAnalytics(
  input: ReportAnalyticsInput,
  signal?: AbortSignal,
): Promise<ReportAnalytics> {
  const request = supabase.rpc('get_report_analytics', {
    p_start: input.start,
    p_end: input.end,
    p_previous_start: input.previousStart,
    p_history_start: input.historyStart,
    p_member_ids: input.memberIds,
    p_category_ids: input.categoryIds,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseReportAnalytics(data);
}

export function useReportAnalytics(input: ReportAnalyticsInput, enabled = true) {
  return useQuery({ queryKey: queryKeys.reportAnalytics(input), queryFn: () => fetchReportAnalytics(input), enabled });
}

type ExpenseRankingScope = Pick<ReportAnalyticsInput, 'start' | 'end' | 'memberIds' | 'categoryIds'> & {
  familyId: string;
};
type ExpenseRankingInput = ExpenseRankingScope & {
  timeZone: string;
  startAfter?: ExpenseRankingCursor;
};
type ExpenseRankingCursor = Pick<ReportAnalytics['topExpenses'][number], 'id' | 'amount' | 'occurredAt'>;
const EXPENSE_RANKING_PAGE_SIZE = 50;

export async function fetchReportExpenseRankingSummary(input: ExpenseRankingScope, signal?: AbortSignal) {
  const query = supabase.rpc('get_report_expense_ranking_summary', {
    p_family_id: input.familyId,
    p_start: input.start,
    p_end: input.end,
    p_member_ids: input.memberIds,
    p_category_ids: input.categoryIds,
  });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;

  const result = asRecord(data);
  if (
    !result ||
    !Array.isArray(result.top) ||
    !Array.isArray(result.groups) ||
    typeof result.totalCount !== 'number' ||
    typeof result.totalAmount !== 'number'
  ) {
    throw new Error('Invalid expense ranking summary');
  }
  const top = asRows(result.top, parseReportExpense);
  const groups = asRows(result.groups, (row) => {
    const categoryId = asString(row.categoryId);
    const count = asNumber(row.count);
    const amount = asNumber(row.amount);
    return categoryId && count >= 2 && amount > 0 ? { categoryId, count, amount } : null;
  });
  const totalCount = asNumber(result.totalCount);
  const totalAmount = asNumber(result.totalAmount);
  if (
    top.length !== Math.min(totalCount, 10) ||
    top.length !== result.top.length ||
    groups.length !== result.groups.length ||
    top.some((item) => item.amount <= 0) ||
    top.reduce((sum, item) => sum + item.amount, 0) > totalAmount
  ) {
    throw new Error('Incomplete expense ranking summary');
  }
  return { top, totalCount, totalAmount, groups };
}

export function useReportExpenseRankingSummary(input: ExpenseRankingScope | null) {
  return useQuery({
    queryKey: [...queryKeys.analytics, 'expense-ranking-summary', input] as const,
    queryFn: input ? ({ signal }) => fetchReportExpenseRankingSummary(input, signal) : skipToken,
  });
}

export async function fetchReportExpenseRanking(
  input: ExpenseRankingInput,
  cursor: ExpenseRankingCursor | null,
  signal?: AbortSignal,
) {
  // PostgreSQL resolves these local midnights in the ledger's timezone, as in get_report_analytics.
  let query = supabase
    .from('transactions')
    .select('id, category_id, recorder_user_id, note, amount, occurred_at')
    .eq('family_id', input.familyId)
    .eq('is_deleted', false)
    .eq('type', 'expense')
    .eq('source', 'normal')
    .gte('occurred_at', `${input.start} 00:00:00 ${input.timeZone}`)
    .lt('occurred_at', `${input.end} 00:00:00 ${input.timeZone}`)
    .order('amount', { ascending: false })
    .order('occurred_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(EXPENSE_RANKING_PAGE_SIZE + 1);

  if (input.memberIds.length) query = query.in('recorder_user_id', input.memberIds);
  if (input.categoryIds.length) query = query.in('category_id', input.categoryIds);
  const after = cursor ?? input.startAfter;
  if (after) {
    const { amount, occurredAt, id } = after;
    query = query.or(
      `amount.lt.${amount},and(amount.eq.${amount},occurred_at.lt.${occurredAt}),and(amount.eq.${amount},occurred_at.eq.${occurredAt},id.lt.${id})`,
    );
  }
  if (signal) query = query.abortSignal(signal);

  const { data, error } = await query;
  if (error) throw error;
  const rows = data.slice(0, EXPENSE_RANKING_PAGE_SIZE).map((row) => ({
    id: row.id,
    categoryId: row.category_id,
    recorderId: row.recorder_user_id,
    note: row.note,
    amount: row.amount,
    occurredAt: row.occurred_at,
  }));
  const last = data.length > EXPENSE_RANKING_PAGE_SIZE ? rows.at(-1) : undefined;
  return { rows, nextCursor: last ? { id: last.id, amount: last.amount, occurredAt: last.occurredAt } : null };
}

export function useReportExpenseRanking(input: ExpenseRankingInput | null) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.analytics, 'expense-ranking', input] as const,
    queryFn: input
      ? ({ pageParam, signal }: { pageParam: ExpenseRankingCursor | null; signal: AbortSignal }) =>
          fetchReportExpenseRanking(input, pageParam, signal)
      : skipToken,
    initialPageParam: null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

export type CategoryDetailSort = 'time' | 'amount';
export type CategoryDetailCursor = { occurredAt: string; id: string; amount: number };
export type CategoryDetailInput = {
  start: string;
  end: string;
  historyStart: string;
  categoryIds: string[];
  memberIds: string[];
  type: 'expense' | 'income';
  /** 需要流水显示信息时，按页批量读取当前家庭内的记录。 */
  familyId?: string;
  /** 明细流水排序。缺省为时间降序。 */
  sort?: CategoryDetailSort;
};
export type CategoryDetailPage = {
  count: number;
  amount: number;
  notes: { name: string; amount: number; count: number }[];
  days: { date: string; amount: number }[];
  rows: {
    id: string;
    note: string | null;
    amount: number;
    occurredAt: string;
    categoryId: string | null;
    recorderId: string | null;
  }[];
};

function parseCategoryDetail(value: Json): CategoryDetailPage {
  const root = asRecord(value) ?? {};
  return {
    count: asNumber(root.count),
    amount: asNumber(root.amount),
    notes: asRows(root.notes, (row) => {
      const name = asString(row.name);
      return name ? { name, amount: asNumber(row.amount), count: asNumber(row.count) } : null;
    }),
    days: asRows(root.days, (row) => {
      const date = asString(row.date);
      return date ? { date, amount: asNumber(row.amount) } : null;
    }),
    rows: asRows(root.rows, (row) => {
      const id = asString(row.id);
      const occurredAt = asString(row.occurredAt);
      return id && occurredAt
        ? { id, occurredAt, note: asString(row.note), amount: asNumber(row.amount), categoryId: null, recorderId: null }
        : null;
    }),
  };
}

export async function fetchCategoryDetail(
  input: CategoryDetailInput,
  cursor?: CategoryDetailCursor,
): Promise<CategoryDetailPage> {
  const sort = input.sort ?? 'time';
  const { data, error } = await supabase.rpc('get_report_category_detail_v2', {
    p_start: input.start,
    p_end: input.end,
    p_history_start: input.historyStart,
    p_category_ids: input.categoryIds,
    p_member_ids: input.memberIds,
    p_type: input.type,
    p_cursor_occurred_at: cursor?.occurredAt ?? null,
    p_cursor_id: cursor?.id ?? null,
    p_sort: sort,
    p_cursor_amount: sort === 'amount' ? (cursor?.amount ?? null) : null,
  });
  if (error) throw error;
  const page = parseCategoryDetail(data);
  if (!input.familyId || page.rows.length === 0) return page;
  const { data: entries, error: entriesError } = await supabase
    .from('transactions')
    .select('id, category_id, recorder_user_id')
    .eq('family_id', input.familyId)
    .eq('is_deleted', false)
    .in(
      'id',
      page.rows.map((row) => row.id),
    );
  if (entriesError) throw entriesError;
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return {
    ...page,
    rows: page.rows.map((row) => ({
      ...row,
      categoryId: byId.get(row.id)?.category_id ?? null,
      recorderId: byId.get(row.id)?.recorder_user_id ?? null,
    })),
  };
}

export function useCategoryDetail(input: CategoryDetailInput | null) {
  return useInfiniteQuery({
    queryKey: ['analytics', 'report-category-detail', input] as const,
    queryFn: ({ pageParam }) => fetchCategoryDetail(input as CategoryDetailInput, pageParam),
    initialPageParam: undefined as CategoryDetailCursor | undefined,
    getNextPageParam: (lastPage) => {
      const last = lastPage.rows.at(-1);
      return lastPage.rows.length === 50 && last
        ? { occurredAt: last.occurredAt, id: last.id, amount: last.amount }
        : undefined;
    },
    enabled: !!input,
  });
}

export type SearchTransactionsInput = {
  keyword: string;
  keywordCategoryIds: string[];
  keywordRecorderIds: string[];
  types: ('income' | 'expense')[];
  categoryIds: string[];
  recorderIds: string[];
  datePreset: string;
  customFrom: string | null;
  customTo: string | null;
  amountMin: number | null;
  amountMax: number | null;
};
export type SearchTransactionRow = {
  id: string;
  familyId: string;
  type: 'income' | 'expense';
  amount: number;
  categoryId: string;
  recorderUserId: string;
  note: string | null;
  occurredAt: string;
  source: string;
  updatedAt: string;
  lastEditorUserId: string | null;
};
export type SearchTransactionsPage = {
  count: number;
  expenseAmount: number;
  incomeAmount: number;
  rows: SearchTransactionRow[];
};

function parseSearchTransactions(value: Json): SearchTransactionsPage {
  const root = asRecord(value) ?? {};
  return {
    count: asNumber(root.count),
    expenseAmount: asNumber(root.expenseAmount),
    incomeAmount: asNumber(root.incomeAmount),
    rows: asRows(root.rows, (row) => {
      const id = asString(row.id);
      const familyId = asString(row.familyId);
      const type = asString(row.type);
      const categoryId = asString(row.categoryId);
      const recorderUserId = asString(row.recorderUserId);
      const occurredAt = asString(row.occurredAt);
      const source = asString(row.source);
      const updatedAt = asString(row.updatedAt);
      return id &&
        familyId &&
        (type === 'income' || type === 'expense') &&
        categoryId &&
        recorderUserId &&
        occurredAt &&
        source &&
        updatedAt
        ? {
            id,
            familyId,
            type,
            categoryId,
            recorderUserId,
            occurredAt,
            source,
            updatedAt,
            note: asString(row.note),
            lastEditorUserId: asString(row.lastEditorUserId),
            amount: asNumber(row.amount),
          }
        : null;
    }),
  };
}

async function fetchSearchTransactions(
  input: SearchTransactionsInput,
  cursor?: { occurredAt: string; id: string },
): Promise<SearchTransactionsPage> {
  const { data, error } = await supabase.rpc('search_transactions', {
    p_keyword: input.keyword,
    p_keyword_category_ids: input.keywordCategoryIds,
    p_keyword_recorder_ids: input.keywordRecorderIds,
    p_types: input.types,
    p_category_ids: input.categoryIds,
    p_recorder_ids: input.recorderIds,
    p_date_preset: input.datePreset,
    p_custom_from: input.customFrom,
    p_custom_to: input.customTo,
    p_amount_min: input.amountMin,
    p_amount_max: input.amountMax,
    p_cursor_occurred_at: cursor?.occurredAt ?? null,
    p_cursor_id: cursor?.id ?? null,
  });
  if (error) throw error;
  return parseSearchTransactions(data);
}

export function useSearchTransactions(input: SearchTransactionsInput | null) {
  return useInfiniteQuery({
    queryKey: ['analytics', 'search', input] as const,
    queryFn: ({ pageParam }) => fetchSearchTransactions(input as SearchTransactionsInput, pageParam),
    initialPageParam: undefined as { occurredAt: string; id: string } | undefined,
    getNextPageParam: (lastPage) => {
      const last = lastPage.rows.at(-1);
      return lastPage.rows.length === 50 && last ? { occurredAt: last.occurredAt, id: last.id } : undefined;
    },
    enabled: !!input,
  });
}
