import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { fetchMyFamily } from '@/api/families';
import { queryKeys } from '@/api/keys';
import { SAVE_NETWORK_TIMEOUT_MS, withDeadline } from '@/features/record/save-attempt';
import { alertOk, t } from '@/i18n';
import { CURRENCIES, isCurrencyCode, isCurrencyGuardError, type CurrencyCode } from '@/lib/currency';

import { useFamilyCurrency } from './currency-context';

/** Preserve a monetary draft until the user has acknowledged any currency change. */
export function useCurrencyDraft(familyId?: string | null, session?: boolean) {
  const { code } = useFamilyCurrency();
  const [draft, setDraft] = useState<{ code: CurrencyCode | null; session: boolean | undefined }>({ code, session });
  const rememberedCode = draft.session === session ? draft.code : code;
  const draftCode = rememberedCode ?? code;
  if (draft.session !== session || (rememberedCode === null && code !== null)) setDraft({ code, session });
  const verifyingRef = useRef(false);
  const [verifying, setVerifying] = useState(false);
  const queryClient = useQueryClient();

  const check = (candidate: unknown): CurrencyCode | null => {
    if (!isCurrencyCode(candidate)) {
      Alert.alert(t('currency.unavailable'), undefined, alertOk());
      return null;
    }
    if (candidate !== draftCode) {
      Alert.alert(
        t('currency.changedTitle'),
        t('currency.changedBody', {
          currency: `${t(CURRENCIES[candidate].nameKey)} ${candidate} (${CURRENCIES[candidate].symbol})`,
        }),
        [{ text: t('common.ok'), onPress: () => setDraft({ code: candidate, session }) }],
      );
      return null;
    }
    return candidate;
  };

  const verify = async (): Promise<CurrencyCode | null> => {
    if (verifyingRef.current) return null;
    verifyingRef.current = true;
    setVerifying(true);
    try {
      const latest = await withDeadline(fetchMyFamily(), SAVE_NETWORK_TIMEOUT_MS);
      if (!latest || (familyId && latest.id !== familyId)) {
        Alert.alert(t('currency.unavailable'), undefined, alertOk());
        return null;
      }
      queryClient.setQueryData(queryKeys.family, latest);
      return check(latest.currency_code);
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  };

  const handleConflict = async (error: unknown): Promise<boolean> => {
    if (!isCurrencyGuardError(error)) return false;
    try {
      const current = await verify();
      if (current) Alert.alert(t('currency.changedTitle'), t('currency.conflictRetry'), alertOk());
    } catch {
      Alert.alert(t('currency.unavailable'), undefined, alertOk());
    }
    return true;
  };

  return { draftCode, verifying, check, verify, handleConflict };
}
