import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import {
  isSaveAttemptTimeout,
  SaveAttemptTimeoutError,
  SAVE_NETWORK_TIMEOUT_MS,
  withDeadline,
} from '@/features/record/save-attempt';

import { useSession } from '@/lib/auth';
import type { Tables } from '@/lib/database.types';
import { supabase } from '@/lib/supabase';

import { useMyFamily } from './families';

export type IncomeType = 'active' | 'passive' | 'unclassified';
export type IncomeTarget = Tables<'family_income_targets'>;
export type IncomeCategoryType = Tables<'family_income_category_types'>;
type IncomePlanning = { targets: IncomeTarget[]; types: IncomeCategoryType[] };
export type SaveIncomeTargetInput = {
  familyId: string;
  periodType: 'month' | 'year';
  periodStart: string;
  amount: number;
  expected: IncomeTarget | null;
  continues: boolean;
};

/** A timed-out write may have committed. Check its result before submitting another write. */
export async function saveIncomeTarget(input: SaveIncomeTargetInput, checkPrevious = false): Promise<IncomeTarget> {
  const controller = new AbortController();
  const operation = async () => {
    if (checkPrevious) {
      let query = supabase
        .from('family_income_targets')
        .select('*')
        .eq('family_id', input.familyId)
        .eq('period_type', input.periodType);
      query =
        input.periodType === 'month'
          ? query.lte('period_start', input.periodStart).or(`continues.eq.true,period_start.eq.${input.periodStart}`)
          : query.eq('period_start', input.periodStart);
      const { data, error } = await query
        .order('period_start', { ascending: false })
        .limit(1)
        .abortSignal(controller.signal)
        .maybeSingle();
      if (error) throw error;
      if (
        data?.period_start === input.periodStart &&
        data.amount === input.amount &&
        data.continues === input.continues
      )
        return data;
      // Keep the original revision: a changed target must still fail the RPC's conflict check.
    }
    if (controller.signal.aborted) throw new SaveAttemptTimeoutError();
    const { data, error } = await supabase
      .rpc('save_family_income_target', {
        p_family_id: input.familyId,
        p_period_type: input.periodType,
        p_period_start: input.periodStart,
        p_amount: input.amount,
        p_expected_start: input.expected?.period_start ?? null,
        p_expected_revision: input.expected?.revision ?? null,
        p_continues: input.continues,
      })
      .abortSignal(controller.signal);
    if (error) throw error;
    if (!data) throw new Error('Missing saved income target');
    return data;
  };
  try {
    return await withDeadline(operation(), SAVE_NETWORK_TIMEOUT_MS);
  } finally {
    controller.abort();
  }
}

export function useIncomePlanning() {
  const family = useMyFamily();
  const { session } = useSession();
  const familyId = family.data?.id;
  const userId = session?.user.id;
  const query = useQuery({
    queryKey: ['income_planning', userId, familyId],
    enabled: !!userId && !!familyId,
    queryFn: async () => {
      if (!familyId) throw new Error('Missing family');
      const [targets, types] = await Promise.all([
        supabase.from('family_income_targets').select('*').eq('family_id', familyId),
        supabase.from('family_income_category_types').select('*').eq('family_id', familyId),
      ]);
      if (targets.error) throw targets.error;
      if (types.error) throw types.error;
      return { targets: targets.data, types: types.data };
    },
  });
  return query;
}

export { effectiveIncomeTarget } from '@/lib/income-planning';

export function useSaveIncomeTarget() {
  const client = useQueryClient();
  const uncertain = useRef(new Set<string>());
  return useMutation({
    retry: false,
    mutationFn: async (input: SaveIncomeTargetInput) => {
      const key = `${input.familyId}:${input.periodType}:${input.periodStart}`;
      try {
        const saved = await saveIncomeTarget(input, uncertain.current.has(key));
        uncertain.current.delete(key);
        return saved;
      } catch (error) {
        if (isSaveAttemptTimeout(error)) uncertain.current.add(key);
        throw error;
      }
    },
    onSuccess: (saved) => {
      client.setQueriesData<IncomePlanning>(
        {
          queryKey: ['income_planning'],
          predicate: (query) => query.queryKey[2] === saved.family_id,
        },
        (previous) =>
          previous
            ? {
                ...previous,
                targets: [
                  ...previous.targets.filter(
                    (target) => target.period_type !== saved.period_type || target.period_start !== saved.period_start,
                  ),
                  saved,
                ],
              }
            : undefined,
      );
    },
    onSettled: () => {
      // A background refresh must not keep the sheet locked after the write has settled.
      void client.invalidateQueries({ queryKey: ['income_planning'] });
    },
  });
}

export function useSaveIncomeCategory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      familyId: string;
      categoryId: string | null;
      name: string;
      icon: string;
      colorKey: string;
      parentId: string | null;
      isGroup: boolean;
      incomeType: IncomeType;
      system: boolean;
    }) => {
      if (input.system) {
        if (!input.categoryId) throw new Error('Missing category');
        const { error } = await supabase.from('family_income_category_types').upsert(
          {
            family_id: input.familyId,
            category_id: input.categoryId,
            income_type: input.incomeType,
          },
          { onConflict: 'family_id,category_id' },
        );
        if (error) throw error;
      } else {
        const { error } = await supabase.rpc('save_income_category', {
          p_family_id: input.familyId,
          p_category_id: input.categoryId,
          p_name: input.name,
          p_icon: input.icon,
          p_color_key: input.colorKey,
          p_parent_category_id: input.parentId,
          p_is_group: input.isGroup,
          p_income_type: input.incomeType,
        });
        if (error) throw error;
      }
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['income_planning'] }),
        client.invalidateQueries({ queryKey: ['categories'] }),
        client.invalidateQueries({ queryKey: ['category_layout'] }),
        client.invalidateQueries({ queryKey: ['analytics'] }),
      ]),
  });
}
