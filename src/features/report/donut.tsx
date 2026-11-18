/**
 * 分类占比环形图（DESIGN §5.7）。用已安装的 react-native-svg 自绘，避免再引入 Skia/Victory
 * 触发又一次原生重编。显式绘制每段弧线，让点击区域跟随实际扇区。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

export type DonutSlice = { value: number; color: string };

export function Donut({
  slices,
  size = 184,
  strokeWidth = 28,
  trackColor,
  children,
  onSlicePress,
  selectedSlice,
  segmentGap = 0,
  accessibilityLabel,
  accessibilityValue,
}: {
  slices: DonutSlice[];
  size?: number;
  strokeWidth?: number;
  /** 无数据时的底环颜色。 */
  trackColor: string;
  /** 圆心内容（总额等）。 */
  children?: ReactNode;
  /** 点击某个扇区，用于报表显示精确值。 */
  onSlicePress?: (index: number) => void;
  selectedSlice?: number;
  segmentGap?: number;
  accessibilityLabel?: string;
  accessibilityValue?: string;
}) {
  const r = (size - strokeWidth) / 2;
  const total = slices.reduce((s, x) => s + x.value, 0);
  const cx = size / 2;
  const selectable = selectedSlice !== undefined && !!onSlicePress && slices.length > 1;
  const outer = size / 2;
  const inner = outer - strokeWidth;
  const point = (radius: number, angle: number) => `${cx + radius * Math.cos(angle)} ${cx + radius * Math.sin(angle)}`;

  let start = -Math.PI / 2;
  return (
    <View
      style={{ width: size, height: size }}
      accessible
      accessibilityRole={selectable ? 'adjustable' : 'image'}
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={accessibilityValue ? { text: accessibilityValue } : undefined}
      accessibilityActions={selectable ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
      onAccessibilityAction={(event) => {
        if (!selectable) return;
        const step = event.nativeEvent.actionName === 'increment' ? 1 : -1;
        onSlicePress((selectedSlice + step + slices.length) % slices.length);
      }}
    >
      <Svg width={size} height={size} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {total <= 0 ? (
          <Circle cx={cx} cy={cx} r={r} stroke={trackColor} strokeWidth={strokeWidth} fill="none" />
        ) : (
          slices.map((slice, index) => {
            if (slice.value <= 0) return null;
            const sweep = (slice.value / total) * 2 * Math.PI;
            const inset = Math.min(segmentGap / (2 * r), sweep / 4);
            const arcStart = start + inset;
            const arcEnd = start + sweep - inset;
            start += sweep;
            const props = {
              opacity: selectedSlice === undefined || selectedSlice === index ? 1 : 0.8,
              onPress: onSlicePress ? () => onSlicePress(index) : undefined,
            };
            const largeArc = arcEnd - arcStart > Math.PI ? 1 : 0;
            return slice.value === total ? (
              <Circle
                key={index}
                cx={cx}
                cy={cx}
                r={r}
                fill="none"
                stroke={slice.color}
                strokeWidth={strokeWidth}
                {...props}
              />
            ) : (
              <Path
                key={index}
                d={`M ${point(outer, arcStart)} A ${outer} ${outer} 0 ${largeArc} 1 ${point(outer, arcEnd)} L ${point(inner, arcEnd)} A ${inner} ${inner} 0 ${largeArc} 0 ${point(inner, arcStart)} Z`}
                fill={slice.color}
                {...props}
              />
            );
          })
        )}
      </Svg>
      <View style={styles.center} pointerEvents="none">
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
