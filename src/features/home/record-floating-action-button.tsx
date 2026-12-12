import { Button, Host } from '@expo/ui/swift-ui';
import {
  accessibilityHint,
  accessibilityLabel,
  buttonStyle,
  contentShape,
  disabled as disableButton,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  labelStyle,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Space } from '@/constants/design';
import { t } from '@/i18n';

/** 常驻 FAB 的 SF Symbol 尺寸；调大 / 调小此值不会改变 56pt 触控面。 */
const RECORD_FAB_ICON_SIZE = 28;
const RECORD_FAB_SIDE_KEY = 'homebook:record-fab-side';
type RecordFabSide = 'left' | 'right';

/**
 * SwiftUI Button 提供原生按压态和触控。
 * 浮层定位仍留在 RN 壳上，避免 SwiftUI Host 与页面滚动容器争夺布局所有权。
 */
export function RecordFloatingActionButton({
  onPress,
  iconColor,
  disabled = false,
}: {
  onPress: () => void;
  iconColor: string;
  disabled?: boolean;
}) {
  const { width } = useWindowDimensions();
  const travel = Math.max(0, width - 56 - Space[4] * 2);
  const [side, setSide] = useState<RecordFabSide>('right');
  const [ready, setReady] = useState(false);
  const position = useSharedValue(0);
  const start = useSharedValue(0);
  const dragging = useSharedValue(false);

  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(RECORD_FAB_SIDE_KEY)
      .then((value) => {
        if (mounted && value === 'left') {
          setSide('left');
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setReady(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (ready) position.set(withSpring(side === 'left' ? -travel : 0, { duration: 300, dampingRatio: 1 }));
  }, [position, ready, side, travel]);

  const saveSide = useCallback((next: RecordFabSide) => {
    setSide(next);
    void AsyncStorage.setItem(RECORD_FAB_SIDE_KEY, next).catch(() => {});
  }, []);

  const pan = Gesture.Pan()
    .activateAfterLongPress(350)
    .onStart(() => {
      cancelAnimation(position);
      start.set(position.get());
      dragging.set(true);
    })
    .onUpdate((event) => position.set(Math.max(-travel, Math.min(0, start.get() + event.translationX))))
    .onEnd(() => {
      const next = position.get() < -travel / 2 ? 'left' : 'right';
      position.set(withSpring(next === 'left' ? -travel : 0, { duration: 300, dampingRatio: 1 }));
      scheduleOnRN(saveSide, next);
    })
    .onFinalize((_event, success) => {
      if (!success && dragging.get()) position.set(withSpring(start.get(), { duration: 300, dampingRatio: 1 }));
      dragging.set(false);
    });
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ translateX: position.get() }] }));

  if (!ready) return null;
  return (
    <GestureHandlerRootView style={styles.fabLayer} pointerEvents="box-none">
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[styles.fabHost, animatedStyle]}
          accessible
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          accessibilityLabel={t('home.recordCta')}
          accessibilityHint={t('home.recordDragA11yHint')}
          accessibilityActions={[
            { name: 'move', label: t(side === 'left' ? 'home.moveRecordRight' : 'home.moveRecordLeft') },
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'move') {
              const next = side === 'left' ? 'right' : 'left';
              position.set(withSpring(next === 'left' ? -travel : 0, { duration: 300, dampingRatio: 1 }));
              saveSide(next);
            }
          }}
          onAccessibilityTap={disabled ? undefined : onPress}
        >
          <Host matchContents>
            <Button
              label={t('home.recordCta')}
              systemImage="plus"
              onPress={onPress}
              modifiers={[
                buttonStyle('plain'),
                disableButton(disabled),
                labelStyle('iconOnly'),
                font({ size: RECORD_FAB_ICON_SIZE, weight: 'medium' }),
                foregroundStyle(iconColor),
                frame({ width: 56, height: 56 }),
                contentShape(shapes.circle()),
                glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
                accessibilityLabel(t('home.recordCta')),
                accessibilityHint(t('home.recordA11yHint')),
              ]}
            />
          </Host>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fabLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  fabHost: { position: 'absolute', right: Space[4], bottom: 96, width: 56, height: 56 },
});
