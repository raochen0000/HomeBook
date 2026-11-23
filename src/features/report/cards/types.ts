import { reportPeriodCashFlow } from '@/lib/report';

export type CatSlice = { id: string; name: string; amount: number; color: string; symbol: string };
/** 分类下钻：单类用 id；「其它」聚合用 categoryIds。 */
export type CategoryDetail = { id: string; name: string; categoryIds?: string[]; type?: 'expense' | 'income' };
export type DisplayCatSlice = CatSlice & { categoryIds?: string[] };
export type Member = {
  id: string;
  name: string;
  avatarName: string;
  avatarUrl: string | null;
  amount: number;
  count: number;
};
export type IncomeTargets = { annual: number; custom: number; activeRatio: number };
export type FamilyComparison = {
  label: string;
  shortLabel: string;
  inProgress: boolean;
  currentValues: ReturnType<typeof reportPeriodCashFlow>;
  previousValues: ReturnType<typeof reportPeriodCashFlow>;
};
