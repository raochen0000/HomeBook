/** 预算通知正文按 level 选文案。句子须与 push-dispatch 的 budgetAlertBody 保持一致。 */
export function budgetAlertBodyKey(
  level: unknown,
): 'notifications.budgetOver' | 'notifications.budgetNear' | 'notifications.budgetBody' {
  if (level === 'danger') return 'notifications.budgetOver';
  if (level === 'warning') return 'notifications.budgetNear';
  return 'notifications.budgetBody';
}

/** 新成员通知里展示的昵称。空白昵称交给「一位家庭成员」。 */
export function memberJoinedName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed : null;
}
