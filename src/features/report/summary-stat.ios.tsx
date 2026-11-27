import { Host, Text, VStack } from '@expo/ui/swift-ui';
import {
  allowsTightening,
  background,
  cornerRadius,
  font,
  foregroundColor,
  frame,
  monospacedDigit,
  padding,
} from '@expo/ui/swift-ui/modifiers';

export function SummaryStat({
  label,
  value,
  color,
  labelColor,
  highlight,
  fontSize = 18,
}: {
  label: string;
  value: string;
  color: string;
  labelColor: string;
  highlight?: string;
  fontSize?: number;
}) {
  return (
    // The enclosing RN scroll view handles navigation insets; keep the stat's content from shifting as it scrolls.
    <Host matchContents={{ vertical: true }} ignoreSafeArea="container" style={{ flex: 1 }}>
      <VStack spacing={8} modifiers={[frame({ maxWidth: 9999 })]}>
        <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundColor(labelColor)]}>{label}</Text>
        <Text
          modifiers={[
            font({ size: fontSize, weight: 'bold' }),
            monospacedDigit(),
            allowsTightening(true),
            foregroundColor(color),
            padding({ vertical: 8, horizontal: 2 }),
            frame({ maxWidth: 9999 }),
            background(highlight ?? 'transparent'),
            cornerRadius(8),
          ]}
        >
          {value}
        </Text>
      </VStack>
    </Host>
  );
}
