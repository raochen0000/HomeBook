import { Gauge, HStack, Image, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  accessibilityAddTraits,
  accessibilityElement,
  accessibilityLabel,
  background,
  cornerRadius,
  font,
  foregroundColor,
  frame,
  gaugeStyle,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  onTapGesture,
  padding,
  scaleEffect,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import type { ComponentProps, ReactNode } from 'react';

import { budgetProgressColor, Radius, Space, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { t } from '@/i18n';
import { budgetLevel } from '@/lib/budget';
import { maskAmount, signForNet } from '@/lib/format';

import { balanceBarLabelPlacement, dailyBudget } from './home-dashboard';

type Loadable<T> = { status: 'loading' | 'error' } | { status: 'ready'; value: T };
type CategoryMetric = { name: string; symbol: string; used: number; amount: number } | null;

type Props = {
  width: number;
  stacked: boolean;
  fontScale: number;
  totalCents: number;
  daysInMonth: number;
  today: Loadable<number>;
  category: Loadable<CategoryMetric>;
  incomeCents: number;
  expenseCents: number;
  balanceCents: number;
  hidden: boolean;
  retryToday: () => void;
  retryCategory: () => void;
};

export function HomeMetricCards(props: Props) {
  const palette = usePalette();
  const { formatAmount } = useFamilyCurrency();
  const cardWidth = props.stacked ? props.width : Math.max(70, (props.width - Space[3] * 2) / 3);
  const graphWidth = Math.max(30, cardWidth - Space[3] * 2);
  const amount = (value: number, sign: '+' | '-' | '' = '') =>
    maskAmount(formatAmount(Math.abs(value), sign), props.hidden);
  const title = (value: string) => (
    <Text
      modifiers={[
        font({ size: 13, weight: 'medium' }),
        foregroundColor(palette.textSecondary),
        lineLimit(2),
        multilineTextAlignment('center'),
        frame({ width: graphWidth, alignment: 'center' }),
      ]}
    >
      {value}
    </Text>
  );
  const value = (text: string, color = palette.textPrimary, centered = false) => (
    <Text
      modifiers={[
        font({ size: 18, weight: 'semibold' }),
        foregroundColor(color),
        lineLimit(1),
        minimumScaleFactor(0.7),
        ...(centered ? [frame({ width: graphWidth, alignment: 'center' })] : []),
      ]}
    >
      {text}
    </Text>
  );
  const card = (label: string, child: ReactNode, onRetry?: () => void) => (
    <VStack
      alignment="leading"
      spacing={4}
      modifiers={[
        frame({ minHeight: 120, alignment: 'topLeading' }),
        frame({ width: graphWidth }),
        padding({ horizontal: Space[3], vertical: Space[3] }),
        frame({ width: cardWidth }),
        background(palette.card),
        cornerRadius(Radius.lg),
        accessibilityElement('ignore'),
        accessibilityLabel(label),
        ...(onRetry ? [onTapGesture(onRetry), accessibilityAddTraits(['isButton'])] : []),
      ]}
    >
      {child}
    </VStack>
  );
  const state = (status: 'loading' | 'error') =>
    title(t(status === 'loading' ? 'common.loading' : 'home.metricUnavailable'));
  let daily: ReactNode;
  if (props.today.status !== 'ready') {
    daily = card(
      `${t('home.dailyAvailable')}，${t(props.today.status === 'loading' ? 'common.loading' : 'home.metricUnavailable')}`,
      <>
        {title(t('home.dailyAvailable'))}
        {state(props.today.status)}
      </>,
      props.today.status === 'error' ? props.retryToday : undefined,
    );
  } else {
    const { allowanceCents, remainingCents } = dailyBudget(props.totalCents, props.daysInMonth, props.today.value);
    const fraction =
      props.hidden || allowanceCents <= 0 ? 0 : Math.max(0, Math.min(1, remainingCents / allowanceCents));
    const isOver = remainingCents < 0;
    const dailyTitle = t(isOver ? 'home.dailyOver' : 'home.dailyAvailable');
    daily = card(
      `${dailyTitle} ${amount(remainingCents)}，${t('record.expense')} ${amount(props.today.value)}，${t('home.dailyAllowance')} ${amount(allowanceCents)}`,
      <>
        {title(dailyTitle)}
        {value(
          amount(remainingCents),
          isOver && !props.hidden ? palette.state.danger.foreground : palette.textPrimary,
          true,
        )}
        <Spacer />
        <ZStack
          alignment="bottom"
          modifiers={[
            frame({ width: graphWidth, height: 48 }),
            background(palette.accentTint),
            cornerRadius(Radius.md),
          ]}
        >
          <VStack
            spacing={0}
            modifiers={[frame({ width: graphWidth, height: 48 * fraction }), background(palette.accent)]}
          >
            <Spacer />
          </VStack>
          {!props.hidden ? (
            <VStack spacing={0} modifiers={[padding({ vertical: Space[2] }), frame({ width: graphWidth, height: 48 })]}>
              {fraction < 0.35 ? (
                <Text
                  modifiers={[
                    font({ size: 10, weight: 'semibold' }),
                    foregroundColor(palette.textPrimary),
                    lineLimit(1),
                    minimumScaleFactor(0.7),
                  ]}
                >
                  {amount(allowanceCents)}
                </Text>
              ) : null}
              <Spacer />
              {fraction >= 0.35 ? (
                <Text
                  modifiers={[
                    font({ size: 10, weight: 'semibold' }),
                    foregroundColor(palette.onAccent),
                    lineLimit(1),
                    minimumScaleFactor(0.7),
                  ]}
                >
                  {amount(allowanceCents)}
                </Text>
              ) : null}
            </VStack>
          ) : null}
        </ZStack>
      </>,
    );
  }
  let category: ReactNode;
  if (props.category.status !== 'ready') {
    category = card(
      `${t('home.categoryBudget')}，${t(props.category.status === 'loading' ? 'common.loading' : 'home.metricUnavailable')}`,
      <>
        {title(t('home.categoryBudget'))}
        {state(props.category.status)}
      </>,
      props.category.status === 'error' ? props.retryCategory : undefined,
    );
  } else if (!props.category.value) {
    category = card(
      `${t('home.categoryBudget')}，${t('home.noCategoryBudget')}`,
      <>
        {title(t('home.categoryBudget'))}
        {value('—')}
        <Spacer />
        <HStack spacing={0} modifiers={[frame({ width: graphWidth, height: 52 })]}>
          <Spacer />
          <Gauge
            value={0}
            currentValueLabel={<Image systemName="chart.pie" size={22} color={palette.iconMuted} />}
            modifiers={[
              gaugeStyle('circularCapacity'),
              tint(palette.iconMuted),
              scaleEffect(1.0),
              frame({ width: 52, height: 52 }),
            ]}
          />
          <Spacer />
        </HStack>
      </>,
    );
  } else {
    const current = props.category.value;
    const isOver = current.used > current.amount;
    const pct = isOver
      ? Math.max(101, Math.round((current.used / current.amount) * 100))
      : Math.round((current.used / current.amount) * 100);
    const categoryColor = budgetProgressColor(
      palette,
      budgetLevel(isOver ? 101 : (current.used / current.amount) * 100),
    );
    category = card(
      `${current.name} ${amount(current.used)}，${props.hidden ? '****' : `${pct}%`}`,
      <>
        <HStack spacing={Space[1]} modifiers={[frame({ width: graphWidth, alignment: 'center' })]}>
          <Image
            systemName={current.symbol as ComponentProps<typeof Image>['systemName']}
            size={13}
            color={palette.textSecondary}
          />
          <Text
            modifiers={[
              font({ size: 13, weight: 'medium' }),
              foregroundColor(palette.textSecondary),
              lineLimit(1),
              minimumScaleFactor(0.7),
            ]}
          >
            {current.name}
          </Text>
        </HStack>
        {value(amount(current.used), props.hidden ? palette.textPrimary : categoryColor, true)}
        <Spacer />
        <HStack spacing={0} modifiers={[frame({ width: graphWidth, height: 52 })]}>
          <Spacer />
          <Gauge
            value={props.hidden ? 0 : Math.min(1, Math.max(0, current.used / current.amount))}
            currentValueLabel={
              <Text
                modifiers={[
                  font({ size: 11, weight: 'semibold' }),
                  foregroundColor(palette.textPrimary),
                  lineLimit(1),
                  minimumScaleFactor(0.7),
                ]}
              >
                {props.hidden ? '****' : `${pct}%`}
              </Text>
            }
            modifiers={[
              gaugeStyle('circularCapacity'),
              tint(categoryColor),
              scaleEffect(1.0),
              frame({ width: 52, height: 52 }),
            ]}
          />
          <Spacer />
        </HStack>
      </>,
    );
  }
  const bar = (label: string, cents: number, color: string) => {
    const max = Math.max(Math.abs(props.incomeCents), Math.abs(props.expenseCents), 1);
    const filled = props.hidden ? 0 : (graphWidth * Math.abs(cents)) / max;
    const displayAmount = amount(cents, cents < 0 ? '-' : '');
    const estimatedWidth = Array.from(displayAmount).length * 6 * Math.max(1, props.fontScale) + 8;
    const placement = balanceBarLabelPlacement(graphWidth, filled, estimatedWidth);
    const amountText = (color: string, width: number) => (
      <Text
        modifiers={[
          font({ size: 10, weight: 'semibold' }),
          foregroundColor(color),
          lineLimit(1),
          minimumScaleFactor(0.7),
          frame({ width, alignment: 'center' }),
        ]}
      >
        {displayAmount}
      </Text>
    );
    return (
      <VStack alignment="leading" spacing={Space[1]}>
        <HStack spacing={Space[1]} modifiers={[frame({ width: graphWidth })]}>
          <Text
            modifiers={[
              font({ size: 11 }),
              foregroundColor(palette.textSecondary),
              lineLimit(1),
              minimumScaleFactor(0.8),
              ...(placement === 'outside' ? [frame({ width: graphWidth * 0.35, alignment: 'leading' })] : []),
            ]}
          >
            {label}
          </Text>
          <Spacer />
          {placement === 'outside' ? amountText(palette.textPrimary, graphWidth * 0.6) : null}
        </HStack>
        <ZStack
          alignment="leading"
          modifiers={[
            frame({ width: graphWidth, height: 16, alignment: 'leading' }),
            background(palette.controlTrack),
            cornerRadius(Radius.full),
          ]}
        >
          <HStack modifiers={[frame({ width: filled, height: 16 }), background(color), cornerRadius(Radius.full)]}>
            <Spacer />
          </HStack>
          {placement === 'fill' ? amountText(palette.chart.onSeries, filled) : null}
          {placement === 'track' ? (
            <HStack spacing={0} modifiers={[frame({ width: graphWidth })]}>
              <Spacer />
              {amountText(palette.textPrimary, graphWidth - filled)}
            </HStack>
          ) : null}
        </ZStack>
      </VStack>
    );
  };
  const balance = card(
    `${t('home.monthBalance')} ${amount(props.balanceCents, signForNet(props.balanceCents))}，${t('record.income')} ${amount(props.incomeCents)}，${t('record.expense')} ${amount(props.expenseCents, props.expenseCents < 0 ? '-' : '')}`,
    <>
      {title(t('home.monthBalance'))}
      {value(amount(props.balanceCents, signForNet(props.balanceCents)))}
      <Spacer />
      {bar(t('record.income'), props.incomeCents, palette.amountIncome)}
      {bar(t('record.expense'), props.expenseCents, palette.amountExpense)}
    </>,
  );
  return props.stacked ? (
    <VStack spacing={Space[3]}>
      {daily}
      {category}
      {balance}
    </VStack>
  ) : (
    <HStack alignment="top" spacing={Space[3]}>
      {daily}
      {category}
      {balance}
    </HStack>
  );
}
