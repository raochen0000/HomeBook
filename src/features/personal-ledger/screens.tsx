import { Host, List, Section, Spacer } from '@expo/ui/swift-ui';
import { frame, listRowBackground, listRowSeparator, listSectionSpacing, listStyle } from '@expo/ui/swift-ui/modifiers';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { Space, TabBarInset, useCategoryColors, usePalette } from '@/constants/design';
import { LedgerCurrencyProvider } from '@/features/family/currency-context';
import { PulseCard, PulseCardSkeleton } from '@/features/home/components';
import { RecordFloatingActionButton } from '@/features/home/record-floating-action-button';
import { IncomeExpenseCard } from '@/features/report/advanced';
import { MonthlyCategoryCard } from '@/features/report/cards/category';
import { CustomRangeSheet } from '@/features/report/cards/custom-range-sheet';
import { ScopeOverviewCard } from '@/features/report/cards/overview';
import { MonthlyExpenseTrendCard, MonthlyIncomeTrendCard } from '@/features/report/cards/trend';
import type { CategoryDetail } from '@/features/report/cards/types';
import { ReportFilterSheet, type ReportFilters } from '@/features/report/filter-sheet';
import { ReportPeriodControls, ReportScopePicker } from '@/features/report/period-controls';
import { customRange } from '@/features/report/period-range';
import { ReportEmptyGroup, ReportFilterButton } from '@/features/report/presentation';
import { HeaderSearchButton } from '@/features/search/search-provider';
import {
  HOME_HEADER_ESTIMATED_HEIGHT,
  TAB_HEADER_ESTIMATED_HEIGHT,
  useCollapsibleHeader,
  useManualCollapsibleHeader,
} from '@/features/shared/use-collapsible-header';
import { alertOk, INTL_LOCALE, t, useLocalePreference } from '@/i18n';
import { buildCategoryHierarchy } from '@/lib/category-hierarchy';
import { categoryColorKey, categorySwatchColor, categorySymbol } from '@/lib/category-style';
import { calendarDateInTimeZone, currentPeriod, formatMonthDay } from '@/lib/format';
import { addDays, localDateKey, startOfLocalDay } from '@/lib/local-date';
import {
  balanceRate,
  calendarDayDifference,
  categoryIdsForReportType,
  periodRange,
  shiftAnchor,
  type Dimension,
} from '@/lib/report';
import type { ReportScope } from '@/lib/report-cards';
import { displayedDateRange, EMPTY_FILTERS } from '@/lib/search';

import { personalCategoryName, personalCategorySearchNames, useEntrySheets } from './entries';
import { filterPersonalEntries } from './filter';
import { PersonalRows } from './rows';
import { personalCategories, personalDay, personalTotals, sortPersonalEntries, type PersonalEntry } from './model';
import { usePersonalLedger } from './provider';

const NO_ENTRIES: readonly PersonalEntry[] = [];
const NO_REPORT_FILTERS: ReportFilters = { memberIds: [], categoryIds: [] };
const PERSONAL_HIERARCHY = buildCategoryHierarchy(personalCategories, []);
const RANGE_PRESETS = ['thisYear', 'thisMonth', 'lastMonth', 'last7', 'last30'] as const;
type CustomDates = { start: Date; end: Date };

function PersonalBookLabel() {
  const palette = usePalette();
  return (
    <ThemedText numberOfLines={1} style={[styles.bookLabel, { color: palette.textSecondary }]}>
      {t('personal.personalBook')}
    </ThemedText>
  );
}

function BookStatus() {
  const palette = usePalette();
  const ledger = usePersonalLedger();
  if (ledger.loading && !ledger.book) return <ActivityIndicator accessibilityLabel={t('common.loading')} />;
  const text = ledger.sourceUnavailable
    ? t('common.noCachedData')
    : ledger.error
      ? t(ledger.cloudEnabled ? 'personal.cloudCheckFailed' : 'personal.localError')
      : ledger.cloudEnabled && !ledger.online
        ? t(ledger.book ? 'personal.cloudOffline' : 'common.noCachedData')
        : !ledger.cloudEnabled && ledger.deviceBook?.pending
          ? t(ledger.foreignImport ? 'personal.otherAccount' : 'personal.pendingSync')
          : null;
  if (!text) return null;
  return (
    <View style={styles.status}>
      <ThemedText style={{ color: palette.textSecondary }}>{text}</ThemedText>
      {ledger.error && (ledger.online || !ledger.cloudEnabled) ? (
        <Pressable accessibilityRole="button" onPress={() => void ledger.refresh()}>
          <Text style={{ color: palette.link }}>{t('common.retry')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function PersonalScreen({ children }: { children: ReactNode }) {
  const { book } = usePersonalLedger();
  return <LedgerCurrencyProvider code={book?.currency_code ?? null}>{children}</LedgerCurrencyProvider>;
}

export function PersonalHome() {
  return (
    <PersonalScreen>
      <HomeBody />
    </PersonalScreen>
  );
}

function HomeBody() {
  const { locale } = useLocalePreference();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const { scrollGeometry, headerHeight, headerStyle, onHeaderLayout } = useManualCollapsibleHeader(
    insets.top + HOME_HEADER_ESTIMATED_HEIGHT,
    insets.top,
  );
  const ledger = usePersonalLedger();
  const actions = useEntrySheets();
  const { book, preferences } = ledger;
  const items = useMemo(() => sortPersonalEntries(book?.entries ?? NO_ENTRIES), [book?.entries]);
  const today = calendarDateInTimeZone(book?.timezone);
  const period = currentPeriod(today);
  const month = useMemo(
    () => (book ? items.filter((item) => personalDay(item.occurred_at, book.timezone).slice(0, 7) === period) : []),
    [book, items, period],
  );
  const totals = personalTotals(month);
  const togglePrivacy = () => {
    void ledger
      .savePreferences({ ...preferences, amount_privacy: !preferences.amount_privacy })
      .catch(() => Alert.alert(t('personal.localError'), undefined, alertOk()));
  };

  return (
    <View style={[styles.screen, { backgroundColor: palette.base }]}>
      <Host key={locale} style={styles.screen}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            listSectionSpacing(Space[3]),
            ...(scrollGeometry ? [scrollGeometry] : []),
          ]}
        >
          <Section
            header={<Spacer modifiers={[frame({ height: Math.max(0, headerHeight - insets.top - Space[5]) })]} />}
            modifiers={[listRowBackground(palette.card), listRowSeparator('hidden')]}
          >
            {book ? (
              <PulseCard
                hasBudget={false}
                totalCents={0}
                usedCents={0}
                balanceCents={totals.net}
                expenseCents={totals.expense}
                incomeCents={totals.income}
                daysLeft={0}
                isOwner={false}
                hidden={preferences.amount_privacy}
                onToggleHidden={togglePrivacy}
                showBudgetPrompt={false}
                contentInsets={{ horizontal: Space[4] }}
              />
            ) : (
              <PulseCardSkeleton message={t(ledger.error ? 'common.loadFailed' : 'common.loading')} />
            )}
          </Section>
          <PersonalRows entries={items} timezone={book?.timezone} actions={actions} />
        </List>
      </Host>
      {book && !items.length ? (
        <View pointerEvents="none" style={[styles.homeEmpty, { top: headerHeight + 196 }]}>
          <SymbolView name="tray" tintColor={palette.iconMuted} size={56} />
          <ThemedText style={[styles.emptyTitle, { color: palette.textPrimary }]}>{t('home.emptyTitle')}</ThemedText>
          <ThemedText style={{ color: palette.textSecondary }}>{t('home.emptyHint')}</ThemedText>
        </View>
      ) : null}
      <View style={[styles.headerClip, { height: headerHeight }]} pointerEvents="box-none">
        <Animated.View
          style={[{ backgroundColor: palette.base, paddingTop: insets.top + Space[2] }, headerStyle]}
          onLayout={onHeaderLayout}
        >
          <View style={styles.header}>
            <View style={styles.headerTitle}>
              <ThemedText accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>
                {t('tabs.home')}
              </ThemedText>
              <PersonalBookLabel />
            </View>
            <HeaderSearchButton label={t('personal.searchHint')} />
          </View>
          <BookStatus />
        </Animated.View>
      </View>
      <RecordFloatingActionButton
        onPress={actions.beginCreate}
        iconColor={palette.accent}
        disabled={!ledger.canWrite}
      />
      {actions.sheets}
    </View>
  );
}

export function PersonalReport() {
  return (
    <PersonalScreen>
      <ReportBody />
    </PersonalScreen>
  );
}

function ReportBody() {
  const router = useRouter();
  const { locale } = useLocalePreference();
  const palette = usePalette();
  const categoryColors = useCategoryColors();
  const insets = useSafeAreaInsets();
  const { scrollRef, headerHeight, headerStyle, onHeaderLayout } = useCollapsibleHeader(
    insets.top + TAB_HEADER_ESTIMATED_HEIGHT,
  );
  const { book, preferences } = usePersonalLedger();
  const [scope, setScope] = useState<ReportScope>('expense');
  const [dimension, setDimension] = useState<Dimension>('month');
  const [anchor, setAnchor] = useState<Date | null>(null);
  const [customDates, setCustomDates] = useState<CustomDates | null>(null);
  const [draftDates, setDraftDates] = useState<CustomDates | null>(null);
  const [filters, setFilters] = useState(NO_REPORT_FILTERS);
  const [filterDraft, setFilterDraft] = useState<ReportFilters | null>(null);
  const today = calendarDateInTimeZone(book?.timezone);
  const range =
    dimension === 'custom' && customDates
      ? customRange(customDates.start, customDates.end)
      : periodRange(dimension, anchor ?? today);
  const startTime = +range.start;
  const endTime = +range.end;
  function changePeriod(delta: number) {
    if (dimension === 'custom' && customDates) {
      const days = calendarDayDifference(range.start, range.end) * delta;
      setCustomDates({ start: addDays(customDates.start, days), end: addDays(customDates.end, days) });
    } else {
      setAnchor(shiftAnchor(dimension, anchor ?? today, delta));
    }
  }
  function openCustomRange() {
    const initial = dimension === 'custom' ? range : periodRange('custom', today);
    setDraftDates({ start: initial.start, end: addDays(initial.end, -1) });
  }
  const filterCount = filters.categoryIds.length;
  const periodEntries = useMemo(() => {
    if (!book) return NO_ENTRIES;
    return filterPersonalEntries(
      book,
      {
        ...EMPTY_FILTERS,
        datePreset: 'custom',
        customFrom: new Date(startTime),
        customTo: addDays(new Date(endTime), -1),
      },
      personalCategorySearchNames,
    );
  }, [book, startTime, endTime]);
  const entries = useMemo(() => {
    const categoryIds = {
      expense: new Set(categoryIdsForReportType(filters.categoryIds, personalCategories, 'expense')),
      income: new Set(categoryIdsForReportType(filters.categoryIds, personalCategories, 'income')),
    };
    return periodEntries.filter(({ type, category_id }) => {
      if (scope !== 'balance' && scope !== type) return false;
      return categoryIds[type].size === 0 || categoryIds[type].has(category_id);
    });
  }, [periodEntries, filters.categoryIds, scope]);
  const totals = personalTotals(periodEntries);
  const topicTotals = personalTotals(entries);
  const chart = useMemo(() => {
    const days = new Map<string, { income: number; expense: number }>();
    const amounts = new Map<string, number>();
    if (book) {
      for (const entry of entries) {
        const day = personalDay(entry.occurred_at, book.timezone);
        const amountsForDay = days.get(day) ?? { income: 0, expense: 0 };
        amountsForDay[entry.type] += entry.amount;
        days.set(day, amountsForDay);
        amounts.set(entry.category_id, (amounts.get(entry.category_id) ?? 0) + entry.amount);
      }
    }
    const recent = [...days].sort(([left], [right]) => left.localeCompare(right)).slice(-7);
    const spansYears = recent[0]?.[0].slice(0, 4) !== recent.at(-1)?.[0].slice(0, 4);
    const dateLabel = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      month: 'numeric',
      day: 'numeric',
      ...(spansYears ? { year: '2-digit' } : {}),
    });
    return {
      series: recent.map(([day, amountsForDay]) => ({
        label: dateLabel.format(new Date(`${day}T12:00:00`)),
        ...amountsForDay,
      })),
      lastDay: recent.at(-1)?.[0],
      amounts,
    };
  }, [book, entries, locale]);
  const isCurrent = startTime <= +today && +today < endTime;
  const canShiftForward =
    dimension === 'custom' && customDates
      ? +customDates.end < +startOfLocalDay(today)
      : startTime < +periodRange(dimension, today).start;
  const privacy = preferences.amount_privacy;
  const showTrends = !preferences.report_card_hidden.includes('personal:trend');
  const showCategories = !preferences.report_card_hidden.includes('personal:categories');
  const onOpenFilter = () => setFilterDraft(filters);
  const chartProps = {
    series: chart.series,
    palette,
    hidden: privacy,
    currentPeriod: chart.lastDay === localDateKey(today),
  };
  const categoryTypes: readonly ('expense' | 'income')[] = scope === 'balance' ? ['expense', 'income'] : [scope];

  return (
    <View style={[styles.screen, { backgroundColor: palette.base }]}>
      <Animated.ScrollView
        ref={scrollRef}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.reportContent, { paddingTop: headerHeight + Space[2] }]}
        scrollIndicatorInsets={{ top: headerHeight, bottom: TabBarInset }}
      >
        <ReportScopePicker scope={scope} onChange={setScope} />
        <ReportPeriodControls
          dimension={dimension}
          range={range}
          isCurrent={!canShiftForward}
          shiftPeriod={changePeriod}
          openCustomRange={openCustomRange}
          onDimensionChange={(next) => {
            if (next === 'custom') {
              openCustomRange();
            } else {
              setDimension(next);
              setAnchor(null);
            }
          }}
        />
        <BookStatus />
        {book ? (
          <ScopeOverviewCard
            scope={scope}
            title={t('report.overview')}
            showComparison={false}
            income={totals.income}
            expense={totals.expense}
            balance={totals.net}
            rate={balanceRate(totals.income, totals.net)}
            periodText={range.label}
            todayLabel={formatMonthDay(today.toISOString())}
            currentPeriod={isCurrent}
            futurePeriod={startTime > +today}
            comparison={null}
            palette={palette}
            hidden={privacy}
          />
        ) : null}
        {entries.length === 0 && book ? (
          <ReportEmptyGroup title={t('personal.noResults')} onAdjust={onOpenFilter} />
        ) : null}
        {showTrends &&
          entries.length > 0 &&
          (scope === 'expense' ? (
            <MonthlyExpenseTrendCard {...chartProps} />
          ) : scope === 'income' ? (
            <MonthlyIncomeTrendCard {...chartProps} />
          ) : (
            <IncomeExpenseCard {...chartProps} title={t('personal.trend')} />
          ))}
        {showCategories &&
          entries.length > 0 &&
          categoryTypes.map((type) => {
            const categories = personalCategories
              .filter((category) => category.type === type && chart.amounts.has(category.id))
              .map((category) => ({
                id: category.id,
                name: personalCategoryName(category.id),
                amount: chart.amounts.get(category.id) ?? 0,
                color: categorySwatchColor(categoryColors, categoryColorKey(category.name, type)),
                symbol: categorySymbol(category.icon, type),
              }))
              .sort((left, right) => right.amount - left.amount);
            if (categories.length === 0) return null;
            const openCategory = (detail?: CategoryDetail) => {
              const ids = detail?.categoryIds ?? (detail ? [detail.id] : undefined);
              router.push({
                pathname: '/report/personal-category',
                params: {
                  start: String(startTime),
                  end: String(endTime),
                  type,
                  ...(ids ? { ids: ids.join(',') } : { ids: categories.map(({ id }) => id).join(',') }),
                  ...(detail && !detail.categoryIds ? { category: detail.id } : {}),
                  ...(detail?.categoryIds ? { other: '1' } : {}),
                },
              });
            };
            return (
              <MonthlyCategoryCard
                key={type}
                categories={categories}
                total={topicTotals[type]}
                palette={palette}
                type={type}
                hidden={privacy}
                onOpenAnalysis={() => openCategory()}
                onOpenDetail={openCategory}
              />
            );
          })}
      </Animated.ScrollView>
      <View style={[styles.headerClip, { height: headerHeight }]} pointerEvents="box-none">
        <Animated.View
          style={[styles.header, { backgroundColor: palette.base, paddingTop: insets.top + Space[2] }, headerStyle]}
          onLayout={onHeaderLayout}
        >
          <View style={styles.headerTitle}>
            <ThemedText accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>
              {t('tabs.report')}
            </ThemedText>
            <PersonalBookLabel />
          </View>
          <ReportFilterButton
            members={[]}
            filterCount={filterCount}
            description={filterCount ? t('report.filterCount', { count: filterCount }) : t('search.filters')}
            hint={t('report.personalFilterHint')}
            disabled={!book}
            onPress={onOpenFilter}
          />
        </Animated.View>
      </View>
      {draftDates ? (
        <CustomRangeSheet
          visible
          start={draftDates.start}
          end={draftDates.end}
          presets={RANGE_PRESETS.flatMap((datePreset) => {
            const { from, to } = displayedDateRange({ ...EMPTY_FILTERS, datePreset }, today);
            return from && to ? [{ label: t(`dates.${datePreset}`), start: from, end: to }] : [];
          })}
          onSelectPreset={setDraftDates}
          onChangeStart={(start) => setDraftDates({ start, end: draftDates.end > start ? draftDates.end : start })}
          onChangeEnd={(end) => setDraftDates({ start: draftDates.start < end ? draftDates.start : end, end })}
          onApply={() => {
            setDimension('custom');
            setCustomDates(draftDates);
            setDraftDates(null);
          }}
          onClose={() => setDraftDates(null)}
        />
      ) : null}
      <ReportFilterSheet
        visible={!!filterDraft}
        filters={filterDraft ?? filters}
        categories={personalCategories}
        hierarchy={PERSONAL_HIERARCHY}
        showMembers={false}
        members={[]}
        pending={null}
        error={false}
        onChange={setFilterDraft}
        onSubmit={(action) => {
          if (!filterDraft) return;
          setFilters(action === 'reset' ? NO_REPORT_FILTERS : filterDraft);
          setFilterDraft(null);
        }}
        onClose={() => setFilterDraft(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  headerClip: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden', zIndex: 10 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: Space[4],
    paddingBottom: Space[3],
  },
  headerTitle: { flex: 1, minWidth: 0, gap: Space[2] },
  bookLabel: { fontSize: 14, lineHeight: 18 },
  title: { fontSize: 34, lineHeight: 44, fontWeight: '700' },
  status: { gap: Space[2], paddingHorizontal: Space[4], paddingVertical: Space[2] },
  homeEmpty: {
    position: 'absolute',
    left: Space[4],
    right: Space[4],
    bottom: TabBarInset,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[3],
  },
  emptyTitle: { fontSize: 18, fontWeight: '600' },
  reportContent: { paddingHorizontal: Space[4], paddingBottom: TabBarInset, gap: Space[4] },
});
