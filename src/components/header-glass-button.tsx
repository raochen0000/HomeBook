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
import { type SymbolViewProps } from 'expo-symbols';
import { type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

/** 与搜索页一致：SwiftUI 按钮使用圆形交互玻璃。 */
export function HeaderGlassButton({
  icon,
  tintColor,
  children,
  label,
  hint,
  disabled,
  onPress,
  style,
  size = 44,
}: {
  icon: SymbolViewProps['name'];
  tintColor: string;
  children?: ReactNode;
  label: string;
  hint?: string;
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  size?: number;
}) {
  return (
    <View style={[{ width: size, height: size }, style]}>
      {/* 顶栏已处理安全区，宿主使用 RN 分配的按钮槽位。 */}
      <Host style={StyleSheet.absoluteFill} ignoreSafeArea="all">
        <Button
          label={label}
          systemImage={icon as ButtonProps['systemImage']}
          onPress={onPress}
          modifiers={[
            labelStyle('iconOnly'),
            controlSize('large'),
            font({ size: 22 }),
            frame({ width: size, height: size }),
            buttonStyle('plain'),
            foregroundColor(tintColor),
            glassEffect({ glass: { variant: 'regular', interactive: !disabled }, shape: 'circle' }),
            ...(hint ? [accessibilityHint(hint)] : []),
            ...(disabled ? [swiftUIDisabled(true)] : []),
          ]}
        />
      </Host>
      {children ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {children}
        </View>
      ) : null}
    </View>
  );
}
