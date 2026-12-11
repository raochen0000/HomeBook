/** 预算（流程 8）：读取生效中的月额度，并由户主一次保存。已用金额另由进度 RPC 按月现算。 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { effectiveBudget } from '@/lib/budget';
import type { Tables } from '@/lib/database.types';
import { CURRENCY_HEADER, type CurrencyCode } from '@/lib/currency';
import { supabase } from '@/lib/supabase';

import { queryKeys } from './keys';

export type Budget = Tables<'budgets'>;
export type BudgetCategory = Tables<'budget_categories'>;
export type BudgetPlan = { rows: Budget[]; categories: BudgetCategory[] };
export type BudgetBundle = { budget: Budget | null; categories: BudgetCategory[]; rows: Budget[] };

/** 读取本家庭全部预算行，再按目标月解析生效额度。RLS 只返回本家庭。 */
export async function fetchBudgetPlan(): Promise<BudgetPlan> {
  const { data: rows, error } = await supabase.from('budgets').select('*').order('period', { ascending: true });
  if (error) throw error;
  const budgets = rows ?? [];
  if (budgets.length === 0) return { rows: [], categories: [] };
  const { data: categories, error: categoryError } = await supabase
    .from('budget_categories')
    .select('*')
    .in(
      'budget_id',
      budgets.map((row) => row.id),
    );
  if (categoryError) throw categoryError;
  return { rows: budgets, categories: categories ?? [] };
}

export function useBudget(period: string, enabled = true) {
  const query = useQuery({ queryKey: queryKeys.budgetPlan, queryFn: fetchBudgetPlan, enabled });
  const data = useMemo<BudgetBundle | undefined>(() => {
    if (!query.data) return undefined;
    const budget = effectiveBudget(query.data.rows, period);
    return {
      budget,
      categories: query.data.categories.filter((category) => category.budget_id === budget?.id),
      rows: query.data.rows,
    };
  }, [period, query.data]);
  return { ...query, data };
}

export type SaveBudgetInput = {
  familyId: string;
  expectedCurrency: CurrencyCode;
  period: string;
  totalAmount: number;
  alertEnabled: boolean;
  categories: { category_id: string; amount: number }[];
  continues: boolean;
  expectedPeriod: string | null;
  expectedRevision: number;
};

/** 保存预算：服务端按生效月写入，并在同一事务内替换一级分类预算。 */
export async function saveBudget(input: SaveBudgetInput): Promise<void> {
  const { error } = await supabase
    .rpc('save_family_budget', {
      p_family_id: input.familyId,
      p_period: input.period,
      p_total_amount: input.totalAmount,
      p_alert_enabled: input.alertEnabled,
      p_categories: input.categories.filter((category) => category.amount > 0),
      p_continues: input.continues,
      p_expected_period: input.expectedPeriod,
      p_expected_revision: input.expectedRevision,
    })
    .setHeader(CURRENCY_HEADER, input.expectedCurrency);
  if (error) throw error;
}

export function useSaveBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: saveBudget,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['budget'] }),
        // 首页 Hero 的预算总额来自 get_home_dashboard，保存后需一并刷新。
        qc.invalidateQueries({ queryKey: ['home_dashboard'] }),
      ]),
  });
}
