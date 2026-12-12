import { Button, Section } from '@expo/ui/swift-ui';
import { listRowBackground, listRowSeparator, onAppear } from '@expo/ui/swift-ui/modifiers';
import { useMemo, useState } from 'react';

import { Space, useCategoryColors, usePalette } from '@/constants/design';
import { DayGroup, type RowData } from '@/features/home/components';
import { HOME_TRANSACTION_PAGE_SIZE } from '@/features/home/home-data';
import { t } from '@/i18n';
import { categoryColorKey, categorySwatchColor, categorySymbol } from '@/lib/category-style';
import { calendarDateInTimeZone, clockTime, humanDay, signForType } from '@/lib/format';

import { personalCategoryName, type useEntrySheets } from './entries';
import { personalCategories, personalDailyTotals, personalDay, type PersonalEntry } from './model';
import { usePersonalLedger } from './provider';

const CATEGORY_BY_ID = new Map(personalCategories.map((category) => [category.id, category]));
type DayRows = { key: string; label: string; totalCents: number; rows: RowData[] };

export function PersonalRows({
  entries,
  timezone,
  actions,
}: {
  entries: readonly PersonalEntry[];
  timezone?: string;
  actions: ReturnType<typeof useEntrySheets>;
}) {
  const palette = usePalette();
  const categoryColors = useCategoryColors();
  const ledger = usePersonalLedger();
  const [visibleCount, setVisibleCount] = useState(HOME_TRANSACTION_PAGE_SIZE);
  const dayTotals = useMemo(() => (timezone ? personalDailyTotals(entries, timezone) : undefined), [entries, timezone]);
  const groups = new Map<string, DayRows>();
  const visibleEntries = entries.slice(0, visibleCount);
  const entriesById = new Map(visibleEntries.map((entry) => [entry.id, entry]));
  if (timezone) {
    const today = calendarDateInTimeZone(timezone);
    for (const entry of visibleEntries) {
      const date = personalDay(entry.occurred_at, timezone);
      let group = groups.get(date);
      if (!group) {
        const dateInLedger = calendarDateInTimeZone(timezone, new Date(entry.occurred_at));
        group = {
          key: date,
          label: humanDay(dateInLedger.toISOString(), today),
          totalCents: dayTotals?.get(date) ?? 0,
          rows: [],
        };
        groups.set(date, group);
      }
      const category = CATEGORY_BY_ID.get(entry.category_id);
      group.rows.push({
        id: entry.id,
        title: personalCategoryName(entry.category_id),
        note: entry.note,
        amountCents: entry.amount,
        sign: signForType(entry.type),
        amountColor: entry.type === 'income' ? palette.amountIncome : palette.amountExpense,
        timeLabel: clockTime(entry.occurred_at, timezone),
        iconColor: categorySwatchColor(categoryColors, categoryColorKey(category?.name ?? '', entry.type)),
        symbol: categorySymbol(category?.icon ?? null, entry.type),
        recorder: null,
        editor: null,
      });
    }
  }
  const openEntry = (id: string, action: (entry: PersonalEntry) => void) => {
    const entry = entriesById.get(id);
    if (entry) action(entry);
  };
  const loadMore = () => setVisibleCount(visibleCount + HOME_TRANSACTION_PAGE_SIZE);
  return (
    <>
      {Array.from(groups.values()).map(({ key, ...group }) => (
        <DayGroup
          key={key}
          {...group}
          hidden={ledger.preferences.amount_privacy}
          onRowPress={(id) => openEntry(id, actions.open)}
          onEdit={ledger.canWrite ? (id) => openEntry(id, actions.edit) : undefined}
          onDelete={ledger.canWrite ? (id) => openEntry(id, actions.confirmDelete) : undefined}
          headerHorizontalInset={Space[6]}
          rowInsets={{ horizontal: Space[4], vertical: Space[1] }}
        />
      ))}
      {visibleCount < entries.length ? (
        <Section key={visibleCount} modifiers={[listRowBackground(palette.base), listRowSeparator('hidden')]}>
          <Button label={t('common.loadMore')} onPress={loadMore} modifiers={[onAppear(loadMore)]} />
        </Section>
      ) : null}
    </>
  );
}
