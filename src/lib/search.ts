/**
 * 搜索筛选条件的纯逻辑层（流程 14 / PRD §16）：条件结构、区间解析与即时校验。
 * 检索与合计由服务端 RPC 完成，见 `src/api/analytics.ts`。
 */
export type TxnType = 'expense' | 'income';

export type DatePresetKey = 'all' | 'thisMonth' | 'lastMonth' | 'last7' | 'last30' | 'thisYear' | 'custom';

export type SearchFilters = {
  keyword: string;
  /** 空集合 = 不限类型 */
  types: Set<TxnType>;
  /** 空集合 = 全部分类（可多选） */
  categoryIds: Set<string>;
  /** 空集合 = 全部成员（按记账人，可多选） */
  recorderIds: Set<string>;
  datePreset: DatePresetKey;
  /** datePreset === 'custom' 时生效 */
  customFrom: Date | null;
  customTo: Date | null;
  /** 金额区间（元，原始输入串；空串 = 不限，任一可空） */
  amountMinYuan: string;
  amountMaxYuan: string;
};

export const EMPTY_FILTERS: SearchFilters = {
  keyword: '',
  types: new Set(),
  categoryIds: new Set(),
  recorderIds: new Set(),
  datePreset: 'all',
  customFrom: null,
  customTo: null,
  amountMinYuan: '',
  amountMaxYuan: '',
};

export type ValidationError = { amount: boolean; date: boolean };

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

/** 解析金额区间为「分」；空串或非法（非数 / 负数）→ null。 */
export function resolveAmountRange(filters: SearchFilters): { minCents: number | null; maxCents: number | null } {
  const parse = (s: string): number | null => {
    const t = s.trim();
    if (t === '') return null;
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100);
  };
  return { minCents: parse(filters.amountMinYuan), maxCents: parse(filters.amountMaxYuan) };
}

/** 解析日期范围为 [fromMs, toMs)（toMs 为不含的上界）。null 表示该侧不限。 */
export function resolveDateRange(
  filters: SearchFilters,
  now = new Date(),
): { fromMs: number | null; toMs: number | null } {
  switch (filters.datePreset) {
    case 'all':
      return { fromMs: null, toMs: null };
    case 'thisMonth':
      return {
        fromMs: new Date(now.getFullYear(), now.getMonth(), 1).getTime(),
        toMs: new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime(),
      };
    case 'lastMonth':
      return {
        fromMs: new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(),
        toMs: new Date(now.getFullYear(), now.getMonth(), 1).getTime(),
      };
    case 'last7':
      return { fromMs: addDays(startOfDay(now), -6).getTime(), toMs: addDays(startOfDay(now), 1).getTime() };
    case 'last30':
      return { fromMs: addDays(startOfDay(now), -29).getTime(), toMs: addDays(startOfDay(now), 1).getTime() };
    case 'thisYear':
      return {
        fromMs: new Date(now.getFullYear(), 0, 1).getTime(),
        toMs: new Date(now.getFullYear() + 1, 0, 1).getTime(),
      };
    case 'custom':
      return {
        fromMs: filters.customFrom ? startOfDay(filters.customFrom).getTime() : null,
        toMs: filters.customTo ? addDays(startOfDay(filters.customTo), 1).getTime() : null,
      };
  }
}

/** 日期控件使用闭区间，转换查询范围的排他上界。 */
export function displayedDateRange(filters: SearchFilters, now = new Date()): { from: Date | null; to: Date | null } {
  if (filters.datePreset === 'custom') return { from: filters.customFrom, to: filters.customTo };
  const { fromMs, toMs } = resolveDateRange(filters, now);
  return {
    from: fromMs == null ? null : new Date(fromMs),
    to: toMs == null ? null : addDays(new Date(toMs), -1),
  };
}

/** 即时校验：金额 min>max、自定义日期 起>止（PRD §16.7）。 */
export function validateFilters(filters: SearchFilters): ValidationError {
  const { minCents, maxCents } = resolveAmountRange(filters);
  const amount = minCents != null && maxCents != null && minCents > maxCents;
  let date = false;
  if (filters.datePreset === 'custom' && filters.customFrom && filters.customTo) {
    date = startOfDay(filters.customFrom).getTime() > startOfDay(filters.customTo).getTime();
  }
  return { amount, date };
}

/** 是否设置了任一检索条件（决定展示搜索历史还是检索结果）。 */
export function hasAnyQuery(filters: SearchFilters): boolean {
  return (
    filters.keyword.trim() !== '' ||
    filters.types.size > 0 ||
    filters.categoryIds.size > 0 ||
    filters.recorderIds.size > 0 ||
    filters.datePreset !== 'all' ||
    filters.amountMinYuan.trim() !== '' ||
    filters.amountMaxYuan.trim() !== ''
  );
}
