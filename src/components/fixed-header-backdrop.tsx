import { Host, Rectangle } from '@expo/ui/swift-ui';
import { foregroundColor, glassEffect } from '@expo/ui/swift-ui/modifiers';
import { StyleSheet } from 'react-native';

/** Native glass backdrop; the caller determines its height and stacking. */
export function FixedHeaderBackdrop({ height }: { height: number }) {
  return (
    <Host pointerEvents="none" ignoreSafeArea="all" style={[styles.backdrop, { height }]}>
      <Rectangle modifiers={[foregroundColor('transparent'), glassEffect({ shape: 'rectangle' })]} />
    </Host>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0 },
});
