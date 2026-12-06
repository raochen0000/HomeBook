/** 通知中心顶部动作只看当前列表：没有未读就隐藏「一键已读」，一条都没有就两个都隐藏。 */
export function notificationCenterActions(items: readonly { read_at: string | null }[]): {
  showMarkAllRead: boolean;
  showClearAll: boolean;
} {
  return {
    showMarkAllRead: items.some((item) => item.read_at == null),
    showClearAll: items.length > 0,
  };
}
