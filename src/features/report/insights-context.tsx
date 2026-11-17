import { createContext, useContext, useState, type ReactNode } from 'react';

export type FinancialInsight = { title: string; body: string; action: string; tone: 'ok' | 'warn' | 'danger' };

type InsightContextValue = {
  insights: FinancialInsight[] | null;
  setInsights: (insights: FinancialInsight[]) => void;
};

const InsightContext = createContext<InsightContextValue | null>(null);

export function ReportInsightsProvider({ children }: { children: ReactNode }) {
  const [insights, setInsights] = useState<FinancialInsight[] | null>(null);
  return <InsightContext.Provider value={{ insights, setInsights }}>{children}</InsightContext.Provider>;
}

export function useReportInsights() {
  const value = useContext(InsightContext);
  if (!value) throw new Error('ReportInsightsProvider is missing');
  return value;
}
