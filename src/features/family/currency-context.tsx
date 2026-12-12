import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { useMyFamily } from '@/api/families';
import { useSession } from '@/lib/auth';
import { CURRENCIES, isCurrencyCode, type CurrencyCode } from '@/lib/currency';
import { amountParts, formatAmount, type AmountParts } from '@/lib/format';

type Sign = '+' | '-' | '';
type CurrencyContextValue = {
  code: CurrencyCode | null;
  symbol: string;
  formatAmount: (amount: number, sign?: Sign) => string;
  amountParts: (amount: number, sign?: Sign) => AmountParts | null;
};

const unavailable: CurrencyContextValue = {
  code: null,
  symbol: '',
  formatAmount: () => '—',
  amountParts: () => null,
};

const CurrencyContext = createContext<CurrencyContextValue>(unavailable);

/** One household currency is shared by every view, independent of language and device. */
export function FamilyCurrencyProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const familyQ = useMyFamily(!!session);
  const candidate = familyQ.data?.currency_code;
  const code = isCurrencyCode(candidate) ? candidate : null;
  return <LedgerCurrencyProvider code={code}>{children}</LedgerCurrencyProvider>;
}

export function LedgerCurrencyProvider({ code, children }: { code: CurrencyCode | null; children: ReactNode }) {
  const value = useMemo<CurrencyContextValue>(() => {
    if (!code) return unavailable;
    return {
      code,
      symbol: CURRENCIES[code].symbol,
      formatAmount: (amount, sign = '') => formatAmount(amount, sign, code),
      amountParts: (amount, sign = '') => amountParts(amount, sign, code),
    };
  }, [code]);
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useFamilyCurrency(): CurrencyContextValue {
  return useContext(CurrencyContext);
}
