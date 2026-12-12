import { Host, List, Section, Text } from '@expo/ui/swift-ui';
import {
  foregroundColor,
  listRowBackground,
  listSectionSpacing,
  listStyle,
  padding,
} from '@expo/ui/swift-ui/modifiers';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { View } from 'react-native';

import { Space, usePalette } from '@/constants/design';
import { LedgerCurrencyProvider } from '@/features/family/currency-context';
import { personalCategoryName, personalCategorySearchNames, useEntrySheets } from '@/features/personal-ledger/entries';
import { filterPersonalEntries } from '@/features/personal-ledger/filter';
import { personalCategories, sortPersonalEntries } from '@/features/personal-ledger/model';
import { usePersonalLedger } from '@/features/personal-ledger/provider';
import { PersonalRows } from '@/features/personal-ledger/rows';
import { PageState } from '@/features/report/analysis/shared';
import { t, useLocalePreference } from '@/i18n';
import { addDays } from '@/lib/local-date';
import { pageColoredHeaderOptions } from '@/lib/native-header';
import { EMPTY_FILTERS } from '@/lib/search';

export default function PersonalReportCategory() {
  const { locale } = useLocalePreference();
  const palette = usePalette();
  const { book, loading, error, refresh } = usePersonalLedger();
  const actions = useEntrySheets();
  const params = useLocalSearchParams<{
    ids?: string;
    category?: string;
    other?: string;
    type?: string;
    start?: string;
    end?: string;
  }>();
  const type = params.type === 'expense' || params.type === 'income' ? params.type : undefined;
  const start = typeof params.start === 'string' ? Number(params.start) : NaN;
  const end = typeof params.end === 'string' ? Number(params.end) : NaN;
  const ids = typeof params.ids === 'string' ? params.ids : '';
  const category = personalCategories.find((item) => item.id === params.category && item.type === type);
  const title = category
    ? personalCategoryName(category.id)
    : params.other === '1'
      ? t('common.other')
      : t(type === 'income' ? 'report.incomeStructure' : 'report.expenseMix');
  const entries = useMemo(() => {
    if (!book || !type || !Number.isFinite(+new Date(start)) || !Number.isFinite(+new Date(end)) || start >= end)
      return [];
    const categoryIds = new Set(ids.split(','));
    return sortPersonalEntries(
      filterPersonalEntries(
        book,
        {
          ...EMPTY_FILTERS,
          types: new Set([type]),
          categoryIds,
          datePreset: 'custom',
          customFrom: new Date(start),
          customTo: addDays(new Date(end), -1),
        },
        personalCategorySearchNames,
      ),
    );
  }, [book, type, ids, start, end]);

  return (
    <LedgerCurrencyProvider code={book?.currency_code ?? null}>
      <Stack.Screen options={{ headerShown: true, title, ...pageColoredHeaderOptions(palette.base) }} />
      <View style={{ flex: 1, backgroundColor: palette.base }}>
        {!book && (loading || error) ? (
          <PageState loading={loading} error={!!error} onRetry={() => void refresh()} />
        ) : (
          <Host key={locale} style={{ flex: 1 }}>
            <List modifiers={[listStyle('insetGrouped'), listSectionSpacing(Space[3])]}>
              <PersonalRows entries={entries} timezone={book?.timezone} actions={actions} />
              {!entries.length ? (
                <Section modifiers={[listRowBackground(palette.card)]}>
                  <Text modifiers={[foregroundColor(palette.textSecondary), padding({ vertical: Space[3] })]}>
                    {t('personal.noResults')}
                  </Text>
                </Section>
              ) : null}
            </List>
          </Host>
        )}
        {actions.sheets}
      </View>
    </LedgerCurrencyProvider>
  );
}
