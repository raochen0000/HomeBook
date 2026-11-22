/**
 * iOS 26+ 的原生 Stack header 默认透明且内容延伸到其下。滚动区上方有固定内容（翻月条、分段控件等）
 * 的页面无法靠 contentInsetAdjustmentBehavior 避让，改用与页面同色、无分隔线的不透明 header，
 * 静止时观感与透明 header 一致，固定内容从 header 下方开始。
 */
export function pageColoredHeaderOptions(backgroundColor: string) {
  return { headerStyle: { backgroundColor }, headerShadowVisible: false };
}
