/**
 * 滚动折叠头部（位置驱动 + 绝对定位覆盖层）。
 *
 * 设计要点：头部用「绝对定位覆盖层」而非参与布局的元素——这样头部的位移/淡出
 * 不会改变滚动容器的 frame，避免「头部高度 ↔ 滚动偏移」的布局反馈环（否则会出现
 * 滚回顶部标题不复现的问题）。内容用 paddingTop 让位，头部在 [0, 头高] 行程内
 * 随偏移上移并淡出；越接近顶部越显现。
 *
 * 头部背景应与页面底色一致（palette.base），淡出时露出的是同色页面底，视觉无缝。
 *
 * 两个入口：
 * - useCollapsibleHeader：RN 滚动页（报表/家庭），内部用 useScrollViewOffset 取偏移。
 * - useManualCollapsibleHeader：@expo/ui 原生 ScrollView（首页），偏移由调用方用
 *   useScrollGeometryChange 的 worklet 写入返回的 offset 共享值。
 */
import { useScrollGeometryChange } from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollViewOffset,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

/**
 * 透明度在收起到 45% 行程时归零，使标题在行程前半段就淡净。
 * 比例越小，淡出越靠前，「停在半透明中间态」的可视时间越短——避免连续淡出在
 * 滚动停顿时露出「半透明卡住、像没做完」的中间状态。
 */
const FADE_RATIO = 0.45;

/** 首页含问候语；其余主页面仅需容纳 44pt 标题行和上下间距。 */
export const HOME_HEADER_ESTIMATED_HEIGHT = 84;
export const TAB_HEADER_ESTIMATED_HEIGHT = 60;

function useHeaderStyle(offset: SharedValue<number>, estimatedHeight: number, topInset = 0) {
  // headerHeight（state）既供内容 paddingTop / 裁切容器高度，也被 useAnimatedStyle 闭包捕获，
  // 量到真实高度后（仅一次）触发 worklet 重建；per-frame 由 offset 驱动。
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const headerHeight = Math.max(measuredHeight, estimatedHeight);

  const headerStyle = useAnimatedStyle(() => {
    const h = headerHeight || estimatedHeight;
    // 原生 List 顶部从 -topInset 起步；始终加回安全区，令内容一开始上滑就驱动淡出。
    // 不按 offset 正负切换公式，因而跨过 0 时进度保持连续、不会令标题重新出现。
    const progress = Math.max(0, offset.value + topInset);
    return {
      transform: [{ translateY: interpolate(progress, [0, h], [0, -h], Extrapolation.CLAMP) }],
      opacity: interpolate(progress, [0, h * FADE_RATIO], [1, 0], Extrapolation.CLAMP),
    };
  });

  const onHeaderLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h > 0 && Math.abs(h - measuredHeight) > 0.5) setMeasuredHeight(h);
  };

  return { headerHeight, headerStyle, onHeaderLayout };
}

export function useCollapsibleHeader(estimatedHeight = 84) {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const offset = useScrollViewOffset(scrollRef);
  return { scrollRef, ...useHeaderStyle(offset, estimatedHeight) };
}

export function useManualCollapsibleHeader(estimatedHeight = 84, topInset = 0) {
  // useScrollGeometryChange 在首个 SwiftUI layout 后才回传；首帧先按原生 List
  // 停靠顶部的 -topInset 初始化，避免被误判为已滚过安全区而把标题推到状态栏下。
  const offset = useSharedValue(-topInset);
  // iOS 18+ 原生滚动几何回调（worklet 跑在 UI 线程，直接写入 offset 驱动头部折叠）。
  // iOS 18 以下返回 null（修饰符 no-op），头部保持常驻、不折叠。
  const scrollGeometry = useScrollGeometryChange((g) => {
    'worklet';
    offset.value = g.contentOffsetY;
  });
  return { scrollGeometry, ...useHeaderStyle(offset, estimatedHeight, topInset) };
}
