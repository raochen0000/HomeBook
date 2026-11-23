import { Button, HStack, Host, ProgressView, Text } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  buttonStyle,
  contentShape,
  disabled as disabledModifier,
  font,
  foregroundColor,
  frame,
  opacity,
  shapes,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Radius, usePalette } from '@/constants/design';

export function SwiftUIPrimaryButton({
  label,
  onPress,
  disabled = false,
  busy = false,
  height = 50,
  cornerRadius = Radius.md,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  height?: number;
  cornerRadius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const shape = shapes.roundedRectangle({ cornerRadius });

  return (
    <View
      style={[{ height, alignSelf: 'stretch' }, style]}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <Host style={{ flex: 1 }}>
        {width > 0 ? (
          <Button
            onPress={onPress}
            modifiers={[buttonStyle('plain'), accessibilityLabel(label), disabledModifier(disabled || busy)]}
          >
            <HStack
              modifiers={[
                frame({ width, height }),
                background(palette.ink, shape),
                contentShape(shape),
                opacity(disabled ? 0.35 : 1),
              ]}
            >
              {busy ? (
                <ProgressView modifiers={[tint(palette.onInk)]} />
              ) : (
                <Text modifiers={[font({ size: 17, weight: 'semibold' }), foregroundColor(palette.onInk)]}>
                  {label}
                </Text>
              )}
            </HStack>
          </Button>
        ) : null}
      </Host>
    </View>
  );
}
