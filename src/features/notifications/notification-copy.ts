/** 预算通知正文按 level 选文案。句子须与 push-dispatch 的 budgetAlertBody 保持一致。 */
export function budgetAlertBodyKey(
  level: unknown,
): 'notifications.budgetOver' | 'notifications.budgetNear' | 'notifications.budgetBody' {
  if (level === 'danger') return 'notifications.budgetOver';
  if (level === 'warning') return 'notifications.budgetNear';
  return 'notifications.budgetBody';
}
