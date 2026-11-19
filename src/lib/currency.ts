/** Supported household currencies all use two decimal places. */
export const CURRENCIES = {
  CNY: { symbol: '¥', nameKey: 'currency.cny' },
  USD: { symbol: '$', nameKey: 'currency.usd' },
  GBP: { symbol: '£', nameKey: 'currency.gbp' },
  EUR: { symbol: '€', nameKey: 'currency.eur' },
  CAD: { symbol: 'CA$', nameKey: 'currency.cad' },
  AUD: { symbol: 'A$', nameKey: 'currency.aud' },
  NZD: { symbol: 'NZ$', nameKey: 'currency.nzd' },
  SGD: { symbol: 'S$', nameKey: 'currency.sgd' },
  HKD: { symbol: 'HK$', nameKey: 'currency.hkd' },
  TWD: { symbol: 'NT$', nameKey: 'currency.twd' },
  MYR: { symbol: 'RM', nameKey: 'currency.myr' },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;
export const CURRENCY_HEADER = 'x-homebook-currency';

export const CURRENCY_CODES: CurrencyCode[] = Object.keys(CURRENCIES).filter(isCurrencyCode);

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CURRENCIES, value);
}

/** Only used when creating a new family, never to override a saved household currency. */
export function initialCurrencyForDevice(deviceCurrency: string | null | undefined): CurrencyCode {
  return isCurrencyCode(deviceCurrency) ? deviceCurrency : 'USD';
}

export function isCurrencyGuardError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string' &&
    error.message.includes('HOUSEHOLD_CURRENCY_CHANGED')
  );
}
