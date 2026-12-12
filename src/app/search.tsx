import { useRouter } from 'expo-router';

import { usePersonalLedger } from '@/features/personal-ledger/provider';
import { LedgerCurrencyProvider } from '@/features/family/currency-context';
import { SearchScreen } from '@/features/search/search-sheet';

export default function SearchRoute() {
  const router = useRouter();
  const { isFamilyBook, cloudEnabled, book } = usePersonalLedger();
  const close = () => router.back();
  if (isFamilyBook) return <SearchScreen key="family" onClose={close} />;
  return (
    <LedgerCurrencyProvider code={book?.currency_code ?? null}>
      <SearchScreen key={cloudEnabled ? 'personal-cloud' : 'personal-device'} personal onClose={close} />
    </LedgerCurrencyProvider>
  );
}
