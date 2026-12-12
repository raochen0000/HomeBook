/**
 * 金额格式化（DESIGN §8）。金额以「分」存储；展示拆为整数 / 小数两段，
 * 整数主字号、小数降一档；千分位分隔；符号 +（收入）/ −（支出）。
 */
import { fromI18nLanguage, INTL_LOCALE } from '@/i18n/locale';
import { i18n, t } from '@/i18n/instance';
import { CURRENCIES, type CurrencyCode } from '@/lib/currency';

function activeLocale() {
  return fromI18nLanguage(i18n.language);
}

function intlLocale() {
  return INTL_LOCALE[activeLocale()];
}

const monthDayFormatters = new Map<string, Intl.DateTimeFormat>();

function monthDayFormatter(locale: string): Intl.DateTimeFormat {
  let formatter = monthDayFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' });
    monthDayFormatters.set(locale, formatter);
  }
  return formatter;
}

/** 使用当前界面语言格式化月日；复用 formatter，避免列表逐行重复构造 Intl 对象。 */
export function formatMonthDay(iso: string): string {
  return monthDayFormatter(intlLocale()).format(new Date(iso));
}

export type AmountParts = {
  /** 符号：'+' | '-' | ''（中性/结余） */
  sign: '+' | '-' | '';
  /** 货币符号 */
  currency: string;
  /** 整数部分（含千分位），如 "9,110" */
  integer: string;
  /** 两位小数，如 "00" */
  decimal: string;
};

/** 分 → 展示分段。signed 控制是否带 +/− 号（默认按正负）。 */
export function amountParts(cents: number, sign: '+' | '-' | '', currency: CurrencyCode): AmountParts {
  const abs = Math.abs(cents);
  const yuan = Math.floor(abs / 100);
  const frac = abs % 100;
  return {
    sign,
    currency: CURRENCIES[currency].symbol,
    integer: yuan.toLocaleString('en-US'),
    decimal: frac.toString().padStart(2, '0'),
  };
}

/** 按流水类型取符号：收入 +，支出 −。 */
export function signForType(type: 'income' | 'expense'): '+' | '-' {
  return type === 'income' ? '+' : '-';
}

/** 当日小计 / 结余等「净额」符号：正 +、负 −、零 空。 */
export function signForNet(cents: number): '+' | '-' | '' {
  if (cents > 0) return '+';
  if (cents < 0) return '-';
  return '';
}

/** 拼成完整字符串（用于无障碍标签等）。 */
export function formatAmount(cents: number, sign: '+' | '-' | '', currency: CurrencyCode): string {
  const p = amountParts(cents, sign, currency);
  return `${p.sign}${p.currency}${p.integer}.${p.decimal}`;
}

/** 金额隐私遮罩（PRD §18.3.1）：hidden 时把金额文案替换为 ****，防窥屏。 */
export function maskAmount(text: string, hidden: boolean): string {
  return hidden ? '****' : text;
}

/** YYYY-MM（按本地时区），用于本月范围判断。 */
export function currentPeriod(date = new Date()): string {
  return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}`;
}

/** YYYY-MM（指定 IANA 时区）；家庭账期卡片不得受设备时区影响。 */
export function currentPeriodInTimeZone(timeZone: string | null | undefined, date = new Date()): string {
  if (!timeZone) return currentPeriod(date);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return year && month ? `${year}-${month}` : currentPeriod(date);
}

/** 指定时区的今天，作为纯日历值供日期选择/报表分桶使用（本地正午避免 DST 边界）。 */
export function calendarDateInTimeZone(timeZone: string | null | undefined, date = new Date()): Date {
  if (!timeZone) return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  return Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day)
    ? new Date(year, month - 1, day, 12)
    : new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
}

/** 上一周期（YYYY-MM）。如 '2026-06' → '2026-05'。 */
export function previousPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  d.setMonth(d.getMonth() - 1);
  return currentPeriod(d);
}

/** 问候语切换的整点：凌晨、早晨、中午、下午、晚上。 */
const GREETING_BOUNDARY_HOURS = [0, 6, 12, 14, 18] as const;

export type GreetingPeriod = 'lateNight' | 'morning' | 'noon' | 'afternoon' | 'evening';

/** 按本地小时取问候语时段，用于首页选择对应的文案组。 */
export function greetingPeriodForHour(date = new Date()): GreetingPeriod {
  const h = date.getHours();
  if (h < 6) return 'lateNight';
  if (h < 12) return 'morning';
  if (h < 14) return 'noon';
  if (h < 18) return 'afternoon';
  return 'evening';
}

/** 每个时段当前提供三条问候语；只在首页进入、时段切换或回到前台时抽取。 */
export function randomGreetingVariant(): number {
  return Math.floor(Math.random() * 3) + 1;
}

/** 按小时取基础时段问候语。 */
export function greetingForHour(date = new Date()): string {
  const period = greetingPeriodForHour(date);
  const key = `${period[0].toUpperCase()}${period.slice(1)}`;
  return t(`dates.greeting${key}`);
}

/** 下一个问候语切换时刻。正好卡在整点上时取再下一个，避免定时器立刻重入。 */
export function nextGreetingBoundary(from = new Date()): Date {
  const next = new Date(from);
  next.setSeconds(0, 0);
  const later = GREETING_BOUNDARY_HOURS.find((boundary) => boundary > from.getHours());
  if (later == null) {
    next.setDate(next.getDate() + 1);
    next.setHours(0, 0, 0, 0);
    return next;
  }
  next.setHours(later, 0, 0, 0);
  return next;
}

/** 距离下一次问候语切换的毫秒数，至少 1 秒。 */
export function msUntilNextGreeting(from = new Date()): number {
  return Math.max(1000, nextGreetingBoundary(from).getTime() - from.getTime());
}

/** 人性化月份标题：今年省略年份（如「6月」），往年带年（如「2025年6月」）。 */
export function monthLabel(date: Date): string {
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  if (activeLocale() === 'en') {
    return date.toLocaleDateString('en-US', sameYear ? { month: 'short' } : { month: 'short', year: 'numeric' });
  }
  const m = t('dates.monthShort', { month: date.getMonth() + 1 });
  return sameYear ? m : t('dates.monthLong', { year: date.getFullYear(), month: date.getMonth() + 1 });
}

/** 取某时间戳的「年-月-日」key，用于按日分组。 */
export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** 人性化日期头：今天 / 昨天 / 更早则用具体日期（M月D日）。 */
export function humanDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const today = now;
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, today)) return t('dates.today');
  if (sameDay(d, yesterday)) return t('dates.yesterday');
  return formatMonthDay(iso);
}

/** 24 小时制时刻（HH:mm），用于流水行的记录/修改时间。 */
const timeFormatters = new Map<string, Intl.DateTimeFormat>();

export function clockTime(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  if (timeZone) {
    let formatter = timeFormatters.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      timeFormatters.set(timeZone, formatter);
    }
    return formatter.format(d);
  }
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}
