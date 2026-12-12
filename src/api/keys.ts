/** React Query 的查询键工厂，集中管理便于失效。 */
export const queryKeys = {
  profile: ['profile'] as const,
  family: ['family'] as const,
  personalLedger: ['personal-ledger'] as const,
  personalDeviceLedger: ['personal-ledger', 'device'] as const,
  personalCloudCache: (account: string | null) => ['personal-ledger', 'cache', account] as const,
  personalCloudSettings: (userId?: string) => ['personal-ledger', 'settings', userId] as const,
  personalCloudLedger: (account: string | null) => ['personal-ledger', 'cloud', account] as const,
  familyMembers: ['family_members'] as const,
  memberships: ['memberships'] as const,
  notifications: ['notifications'] as const,
  notificationsAll: ['notifications', 'all'] as const,
  notificationPrefs: ['notification_preferences'] as const,
  accountingPrefs: ['accounting_preferences'] as const,
  recurringRules: ['recurring_transactions'] as const,
  categories: (type?: 'expense' | 'income') => ['categories', type ?? 'all'] as const,
  categoryLayout: ['category_layout'] as const,
  hiddenCategories: ['hidden_categories'] as const,
  transactions: ['transactions'] as const,
  transaction: (id: string) => ['transactions', 'detail', id] as const,
  hasTransactions: (familyId: string) => ['transactions', 'has-any', familyId] as const,
  savingsGoals: ['savings_goals'] as const,
  savingsEntries: (goalId: string) => ['savings_entries', goalId] as const,
  budgetPlan: ['budget', 'plan'] as const,
  homeDashboard: (period: string) => ['home_dashboard', period] as const,
  analytics: ['analytics'] as const,
  budgetProgress: (period: string) => ['analytics', 'budget-progress', period] as const,
  monthlySummary: (period: string) => ['analytics', 'monthly-summary', period] as const,
  monthlySummaryStory: (period: string) => ['analytics', 'monthly-summary-story', period] as const,
  familyActivity: ['analytics', 'family-activity'] as const,
  reportAnalytics: (input: {
    start: string;
    end: string;
    previousStart: string;
    historyStart: string;
    memberIds: string[];
    categoryIds: string[];
  }) =>
    [
      'analytics',
      'report',
      input.start,
      input.end,
      input.previousStart,
      input.historyStart,
      input.memberIds,
      input.categoryIds,
    ] as const,
};

export function shouldCancelForFamilyVerification(queryKey: readonly unknown[]): boolean {
  const namespace = queryKey[0];
  return (
    namespace !== queryKeys.profile[0] && namespace !== queryKeys.family[0] && namespace !== queryKeys.personalLedger[0]
  );
}
