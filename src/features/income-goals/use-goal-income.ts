import { useQuery } from '@tanstack/react-query';

import { fetchReportAnalytics } from '@/api/analytics';
import { useSession } from '@/lib/auth';

/** 独立家庭与账号键，避免家庭切换时沿用另一家庭的目标收入。 */
export function useGoalIncome({
  familyId,
  yearStart,
  previousStart,
  end,
  enabled,
}: {
  familyId: string | undefined;
  yearStart: string;
  previousStart: string;
  end: string;
  enabled: boolean;
}) {
  const { session } = useSession();
  return useQuery({
    queryKey: ['analytics', 'income-goal-overview', session?.user.id, familyId, yearStart, end],
    enabled: enabled && !!session?.user.id && !!familyId,
    queryFn: ({ signal }) =>
      fetchReportAnalytics(
        { start: yearStart, end, previousStart, historyStart: yearStart, memberIds: [], categoryIds: [] },
        signal,
      ),
  });
}
