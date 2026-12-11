import { calendarDateInTimeZone, currentPeriodInTimeZone } from '@/lib/format';
import { addDays, localDateKey } from '@/lib/local-date';

export type HomeDashboard = {
  family_id: string;
  is_owner: boolean;
  budget_total_amount: number | null;
  income_amount: number;
  expense_amount: number;
  balance_amount: number;
  transaction_count: number;
  budget_used_amount: number;
};

export type PulseCardData = {
  hasBudget: boolean;
  totalCents: number;
  usedCents: number;
  balanceCents: number;
  expenseCents: number;
  incomeCents: number;
  isOwner: boolean;
};

export function toPulseCardData(dashboard: HomeDashboard): PulseCardData {
  const totalCents = dashboard.budget_total_amount ?? 0;

  return {
    hasBudget: totalCents > 0,
    totalCents,
    usedCents: dashboard.budget_used_amount,
    balanceCents: dashboard.balance_amount,
    expenseCents: dashboard.expense_amount,
    incomeCents: dashboard.income_amount,
    isOwner: dashboard.is_owner,
  };
}

const EMPTY_PULSE: PulseCardData = {
  hasBudget: false,
  totalCents: 0,
  usedCents: 0,
  balanceCents: 0,
  expenseCents: 0,
  incomeCents: 0,
  isOwner: false,
};

export type HomeOverviewView =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'empty'; pulse: PulseCardData }
  | { status: 'ready'; pulse: PulseCardData };

/**
 * 首页概览卡的展示态。
 * 无家庭，或本月无记账且未设预算：仍用现金流脉搏卡，金额为 0，由调用方隐藏「设置预算」。
 * 已设预算但本月还没记账时展示 0% 进度。请求未结束前不能把空数据画成「加载中」。
 */
export function resolveHomeOverview(input: {
  isPending: boolean;
  isError: boolean;
  data: HomeDashboard | null | undefined;
}): HomeOverviewView {
  if (input.data) {
    const pulse = toPulseCardData(input.data);
    if (input.data.transaction_count === 0 && !pulse.hasBudget) return { status: 'empty', pulse };
    return { status: 'ready', pulse };
  }
  if (input.isError) return { status: 'error' };
  if (input.isPending) return { status: 'loading' };
  return { status: 'empty', pulse: EMPTY_PULSE };
}

/** 日均额度按分四舍五入；负值表示今天超出日均额度。 */
export function dailyBudget(totalCents: number, daysInMonth: number, todayExpenseCents: number) {
  const allowanceCents = Math.round(totalCents / daysInMonth);
  return { allowanceCents, remainingCents: allowanceCents - todayExpenseCents };
}

/** 文字须完整落在填充或空轨道；两边都不足时放在图表上方。 */
export function balanceBarLabelPlacement(
  width: number,
  filled: number,
  labelWidth: number,
): 'fill' | 'track' | 'outside' {
  if (filled >= labelWidth) return 'fill';
  if (width - filled >= labelWidth) return 'track';
  return 'outside';
}

/** 先恢复连接，再确认家庭查询的身份门禁，最后重试指标。 */
export async function retryHomeMetric(input: {
  recover: () => Promise<boolean>;
  isReady: () => boolean;
  identityFailed: boolean;
  refreshIdentity: () => Promise<unknown>;
  refreshMetric: () => Promise<unknown>;
}): Promise<void> {
  if (!(await input.recover())) return;
  if (!input.isReady() || input.identityFailed) await input.refreshIdentity();
  if (input.isReady()) await input.refreshMetric();
}

/** 家庭时区未就绪时不能用设备时间推断账期。 */
export function getHomeCalendar(family: { timezone: string } | null | undefined, now: Date) {
  if (!family?.timezone) return null;
  const today = calendarDateInTimeZone(family.timezone, now);
  return {
    today,
    period: currentPeriodInTimeZone(family.timezone, now),
    todayKey: localDateKey(today),
    yesterdayKey: localDateKey(addDays(today, -1)),
    tomorrowKey: localDateKey(addDays(today, 1)),
    daysInMonth: new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate(),
  };
}

/** 始终选择使用比例最高的可见支出分类预算；同使用率时按分类 ID 稳定排序。 */
export function nearestBudgetCategory(
  categories: readonly { category_id: string; amount: number }[],
  usage: ReadonlyMap<string, number>,
  categoryInfo: readonly { id: string; status: string; type: string }[],
  hiddenCategoryIds: ReadonlySet<string>,
) {
  const eligibleIds = new Set(
    categoryInfo
      .filter(
        (category) =>
          category.status === 'active' && category.type === 'expense' && !hiddenCategoryIds.has(category.id),
      )
      .map((category) => category.id),
  );
  return (
    categories
      .filter((category) => category.amount > 0 && eligibleIds.has(category.category_id))
      .map((category) => ({ ...category, used: usage.get(category.category_id) ?? 0 }))
      .sort((a, b) => b.used / b.amount - a.used / a.amount || a.category_id.localeCompare(b.category_id))[0] ?? null
  );
}
