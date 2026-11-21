import { Button, Host, type ButtonProps } from '@expo/ui/swift-ui';
import {
  accessibilityHint,
  buttonStyle,
  controlSize,
  disabled as swiftUIDisabled,
  font,
  foregroundColor,
  frame,
  glassEffect,
  labelStyle,
} from '@expo/ui/swift-ui/modifiers';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { usePalette } from '@/constants/design';
import { supportsLiquidGlass } from '@/lib/liquid-glass';

/** 与搜索页一致：SwiftUI 按钮使用圆形交互玻璃，其他系统回退为主题色。 */
export function HeaderGlassButton({
  icon,
  tintColor,
  children,
  label,
  hint,
  disabled,
  onPress,
  style,
}: {
  icon: SymbolViewProps['name'];
  tintColor: string;
  children?: ReactNode;
  label: string;
  hint?: string;
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  return (
    <View style={[styles.wrapper, style]}>
      {supportsLiquidGlass() ? (
        // 顶栏已处理安全区。滚动和页面转场时，宿主始终使用 RN 分配的按钮槽位。
        <Host style={StyleSheet.absoluteFill} ignoreSafeArea="all">
          <Button
            label={label}
            systemImage={icon as ButtonProps['systemImage']}
            onPress={onPress}
            modifiers={[
              labelStyle('iconOnly'),
              controlSize('large'),
              font({ size: 22 }),
              frame({ width: 44, height: 44 }),
              buttonStyle('plain'),
              foregroundColor(tintColor),
              glassEffect({ glass: { variant: 'regular', interactive: !disabled }, shape: 'circle' }),
              ...(hint ? [accessibilityHint(hint)] : []),
              ...(disabled ? [swiftUIDisabled(true)] : []),
            ]}
          />
        </Host>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={hint}
          accessibilityState={{ disabled: !!disabled }}
          disabled={disabled}
          onPress={onPress}
          style={({ pressed }) => [
            styles.fallback,
            { backgroundColor: palette.cardPill },
            (pressed || disabled) && styles.dimmed,
          ]}
        >
          <SymbolView name={icon} tintColor={tintColor} size={22} />
        </Pressable>
      )}
      {children ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { width: 44, height: 44 },
  fallback: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: 0.55 },
});
