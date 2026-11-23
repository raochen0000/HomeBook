import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';

import { usePalette } from '@/constants/design';

export type WaterfallItem = { label: string; delta: number; color: string; share?: number };

export function WaterfallGraph({
  rows,
  hidden,
  selectedIndex,
  onSelect,
  onPress,
}: {
  rows: WaterfallItem[];
  hidden: boolean;
  selectedIndex?: number | null;
  onSelect?: (index: number) => void;
  onPress?: () => void;
}) {
  const palette = usePalette();
  const { fontScale } = useWindowDimensions();
  const columnWidth = 52 * Math.max(1, fontScale);
  const width = Math.max(328, rows.length * columnWidth + 16);
  const height = 214;
  const top = 20;
  const bottom = height - 38;
  const left = 8;
  const chartWidth = width - left - 8;
  const cumulative = rows.reduce<number[]>(
    (values, row, index) => [
      ...values,
      index === rows.length - 1 ? (values.at(-1) ?? 0) : (values.at(-1) ?? 0) + row.delta,
    ],
    [0],
  );
  const min = Math.min(0, ...cumulative);
  const max = Math.max(1, ...cumulative);
  const span = Math.max(1, max - min);
  const yOf = (value: number) => top + ((max - value) / span) * (bottom - top);
  const groupWidth = chartWidth / Math.max(1, rows.length);
  const barWidth = Math.min(26, groupWidth * 0.58);

  if (hidden)
    return (
      <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}>
        <Text style={{ color: palette.textSecondary }}>****</Text>
      </Pressable>
    );

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <Pressable
        style={{ width }}
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : undefined}
      >
        <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} accessibilityRole="image">
          <Line x1={left} y1={yOf(0)} x2={width - 8} y2={yOf(0)} stroke={palette.separator} strokeWidth="1" />
          {rows.map((row, index) => {
            const previous = cumulative[index] ?? 0;
            const next = cumulative[index + 1] ?? previous;
            const terminal = index === rows.length - 1;
            const from = terminal ? 0 : previous;
            const to = terminal ? previous : next;
            const y = yOf(Math.max(from, to));
            const barHeight = Math.max(2, Math.abs(yOf(from) - yOf(to)));
            const x = left + groupWidth * index + (groupWidth - barWidth) / 2;
            return (
              <Rect
                key={index}
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                rx={4}
                fill={row.color}
                opacity={terminal ? 1 : 0.88}
                stroke={selectedIndex === index ? palette.accent : 'transparent'}
                strokeWidth={selectedIndex === index ? 2 : 0}
                onPress={onSelect ? () => onSelect(index) : undefined}
              />
            );
          })}
        </Svg>
        <View style={[styles.labels, { paddingHorizontal: left }]}>
          {rows.map((row, index) => (
            <View key={index} style={[styles.labelGroup, { width: groupWidth }]}>
              <Text style={[styles.label, { color: palette.textSecondary }]} numberOfLines={2}>
                {row.label}
              </Text>
              {row.share != null ? (
                <Text style={[styles.label, { color: palette.textSecondary }]}>{Math.round(row.share * 100)}%</Text>
              ) : null}
            </View>
          ))}
        </View>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  labels: { flexDirection: 'row' },
  labelGroup: { alignItems: 'center', paddingHorizontal: 2 },
  label: { fontSize: 10, textAlign: 'center' },
});
