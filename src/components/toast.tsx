/**
 * 全局轻提示（iOS 无原生 toast，这里用贴近系统 HUD 观感的深色胶囊 + 自动消失实现）。
 *
 * 用法：任意位置 `import { toast } from '@/components/toast'` 后 `toast.success('已记一笔')`，
 * 不必在每个页面维护 `useState` 或手挂组件。四态按语义区分图标 + 颜色：
 *   success（成功勾）/ error（叹号圈）/ info（i 圈·蓝）/ warning（三角·琥珀）。
 *
 * 单例队列：新提示**替换**当前提示（按 id 重挂动画），避免同页连续提示互相打断而丢失。
 * `<ToastHost />` 在根布局挂一次（见 app/_layout.tsx）。原生 pageSheet 是独立窗口，会挡住根上的提示；
 * 面板不关闭时，调用方改在该 Modal 内渲染 `ToastNotice`。
 *
 * HUD 材质随主题适配，文字、图标及底色取对应的成对状态色。
 */
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Radius, Space, usePalette } from '@/constants/design';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export type ToastItem = { id: number; kind: ToastKind; text: string; duration: number };
type ToastOptions = { duration?: number };

// ── 单例事件通道 ──────────────────────────────────────────────────────────────
// 页面级 Host 在原生导航栏下显示提示。离开页面后仍可用根级 Host 接收提示。
const listeners: Partial<Record<'app' | 'screen', (item: ToastItem) => void>> = {};
let seq = 0;

// 触觉反馈（DESIGN §9.10：成功 / 达成给 success haptic）。info 不震（纯说明性，避免噪扰）。
const HAPTIC: Record<ToastKind, Haptics.NotificationFeedbackType | null> = {
  success: Haptics.NotificationFeedbackType.Success,
  error: Haptics.NotificationFeedbackType.Error,
  warning: Haptics.NotificationFeedbackType.Warning,
  info: null,
};

export function playToastHaptic(kind: ToastKind) {
  const h = HAPTIC[kind];
  if (h) void Haptics.notificationAsync(h).catch(() => {});
}

function emit(kind: ToastKind, text: string, opts?: ToastOptions) {
  const listener = listeners.screen ?? listeners.app;
  if (!text || !listener) return;
  playToastHaptic(kind);
  listener({ id: ++seq, kind, text, duration: opts?.duration ?? 3000 });
}

export const toast = {
  success: (text: string, opts?: ToastOptions) => emit('success', text, opts),
  error: (text: string, opts?: ToastOptions) => emit('error', text, opts),
  info: (text: string, opts?: ToastOptions) => emit('info', text, opts),
  warning: (text: string, opts?: ToastOptions) => emit('warning', text, opts),
};

// ── 各态外观 ─────────────────────────────────────────────────────────────────
const KIND: Record<ToastKind, { symbol: SymbolViewProps['name']; tone: keyof ReturnType<typeof usePalette>['state'] }> =
  {
    success: { symbol: 'checkmark.circle', tone: 'success' },
    error: { symbol: 'exclamationmark.circle', tone: 'danger' },
    info: { symbol: 'info.circle', tone: 'info' },
    warning: { symbol: 'exclamationmark.triangle', tone: 'warning' },
  };

/**
 * 根级挂载点：订阅单例通道并渲染当前提示（顶部安全区下方）。
 * 原生 pageSheet 会盖住这一层；面板不关闭时的提示改用 ToastNotice 画在 Modal 内。
 */
export function ToastHost({ top }: { top?: number } = {}) {
  const [item, setItem] = useState<ToastItem | null>(null);
  const scope = top === undefined ? 'app' : 'screen';

  useEffect(() => {
    listeners[scope] = setItem;
    return () => {
      if (listeners[scope] === setItem) delete listeners[scope];
    };
  }, [scope]);

  if (!item) return null;
  // key=id：同类提示连发时也重挂组件，重放入场动画 + 重置自动消失计时。
  return <ToastView key={item.id} item={item} onHide={() => setItem(null)} top={top} />;
}

export function ToastNotice({ item, onHide, top }: { item: ToastItem; onHide: () => void; top?: number }) {
  return <ToastView item={item} onHide={onHide} top={top} />;
}

function ToastView({ item, onHide, top }: { item: ToastItem; onHide: () => void; top?: number }) {
  const palette = usePalette();
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const offset = top ?? insets.top + Space[2];
  // Animated.Value 只在挂载时建一次（惰性 useState，避免在 render 期读 ref.current）。
  const [translateY] = useState(() => new Animated.Value(-24));
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    translateY.setValue(-24);
    opacity.setValue(0);
    Animated.parallel([
      Animated.spring(translateY, { toValue: 0, useNativeDriver: true, friction: 8, tension: 80 }),
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
    ]).start();

    const timer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(translateY, { toValue: -24, duration: 180, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }),
      ]).start(({ finished }) => {
        if (finished) onHide();
      });
    }, item.duration);

    return () => clearTimeout(timer);
    // translateY/opacity 惰性建一次即稳定；onHide 每次由 key 重挂重跑，仅随 item 变化调度。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.duration]);

  const { symbol, tone } = KIND[item.kind];
  const colors = palette.state[tone];

  return (
    <Animated.View
      pointerEvents="none"
      // VoiceOver 播报：错误态 assertive（打断当前播报），其余 polite。
      accessibilityLiveRegion={item.kind === 'error' ? 'assertive' : 'polite'}
      style={[styles.wrap, { top: offset, opacity, transform: [{ translateY }] }]}
    >
      {/*
       * 阴影层与材质层分开：iOS 上同一视图不能既 overflow:hidden（圆角裁切 BlurView）
       * 又投阴影（masksToBounds 会连阴影一起裁掉）。外层只投阴影，内层 BlurView 负责圆角 + 毛玻璃。
       */}
      <View style={styles.shadow}>
        <BlurView
          tint={isDark ? 'dark' : 'light'}
          // 浅玻璃偏虚，加厚 intensity 才够「实」；深玻璃 50 即够。
          intensity={isDark ? 50 : 75}
          style={[
            styles.pill,
            {
              // 轻微透底，状态文字仍有稳定对比度。
              backgroundColor: `${colors.surface}F0`,
              borderColor: palette.toastBorder,
            },
          ]}
        >
          <View style={[styles.iconBadge, { backgroundColor: colors.iconBg }]}>
            <SymbolView name={symbol} tintColor={colors.foreground} size={18} />
          </View>
          <Text style={[styles.text, { color: colors.foreground }]} accessibilityRole="text">
            {item.text}
          </Text>
        </BlurView>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: Space[3],
    zIndex: 100,
  },
  // 阴影层（elevation/1，DESIGN §7 浮层档）——不裁切，故阴影不被 masksToBounds 吃掉。
  shadow: {
    maxWidth: '100%',
    borderRadius: Radius.full,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  // 材质层：毛玻璃 + 薄底 + 发丝边随主题在行内给（见 ToastView）。
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    paddingHorizontal: Space[4],
    paddingVertical: Space[3],
    borderRadius: Radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  iconBadge: { width: 28, height: 28, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  text: { flexShrink: 1, fontSize: 15, fontWeight: '600' },
});
