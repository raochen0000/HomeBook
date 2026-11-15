/** The RPC returns bounded, display-only aggregates. Amounts are integer cents. */
export type MonthlyStoryCategory = { categoryId: string; amount: number; previousAmount: number };
export type MonthlySummaryStory = {
  previousCount: number;
  participantCount: number;
  categories: MonthlyStoryCategory[];
  growth: MonthlyStoryCategory | null;
  expenses: { id: string; categoryId: string; occurredAt: string; amount: number }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function invalid(): never {
  // Do not include financial payloads in an error that might reach logs.
  throw new Error('Invalid monthly summary data');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return invalid();
  return value;
}

function nonnegativeInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid();
  return value;
}

function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) return invalid();
  return value;
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !TIMESTAMP.test(value) || !Number.isFinite(Date.parse(value))) return invalid();
  return value;
}

function category(value: unknown): MonthlyStoryCategory {
  const row = record(value);
  return {
    categoryId: uuid(row.categoryId),
    amount: nonnegativeInteger(row.amount),
    previousAmount: nonnegativeInteger(row.previousAmount),
  };
}

function topThree(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 3) return invalid();
  return value;
}

/** Fail closed instead of displaying malformed or missing fields as zero money. */
export function parseMonthlySummaryStory(value: unknown): MonthlySummaryStory {
  const root = record(value);
  return {
    previousCount: nonnegativeInteger(root.previousCount),
    participantCount: nonnegativeInteger(root.participantCount),
    categories: topThree(root.categories).map(category),
    growth: root.growth === null ? null : category(root.growth),
    expenses: topThree(root.expenses).map((value) => {
      const row = record(value);
      return {
        id: uuid(row.id),
        categoryId: uuid(row.categoryId),
        amount: nonnegativeInteger(row.amount),
        occurredAt: timestamp(row.occurredAt),
      };
    }),
  };
}
