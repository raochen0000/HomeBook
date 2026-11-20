import { describe, expect, it } from 'vitest';

import { CURRENCIES, CURRENCY_CODES, initialCurrencyForDevice, isCurrencyCode, isCurrencyGuardError } from './currency';
import { amountParts, formatAmount } from './format';
import { compactAmountFilterLabel } from './search-labels';

describe('household currency', () => {
  it('formats the same stored amount using the selected household currency', () => {
    expect(formatAmount(123456, '-', 'CNY')).toBe('-¥1,234.56');
    expect(formatAmount(123456, '-', 'USD')).toBe('-$1,234.56');
    expect(formatAmount(123456, '+', 'GBP')).toBe('+£1,234.56');
    expect(formatAmount(123456, '', 'HKD')).toBe('HK$1,234.56');
    expect(amountParts(123456, '', 'CAD')).toMatchObject({ currency: 'CA$', integer: '1,234', decimal: '56' });
  });

  it('distinguishes all supported symbols and keeps two digits', () => {
    for (const code of CURRENCY_CODES) {
      expect(formatAmount(101, '', code)).toBe(`${CURRENCIES[code].symbol}1.01`);
    }
    expect(compactAmountFilterLabel('10', '25.50', 'S$')).toBe('S$10–25.5');
  });

  it('uses the device currency only when it is in the supported list', () => {
    expect(initialCurrencyForDevice('CNY')).toBe('CNY');
    expect(initialCurrencyForDevice('GBP')).toBe('GBP');
    expect(initialCurrencyForDevice('JPY')).toBe('USD');
    expect(initialCurrencyForDevice('EUR')).toBe('USD');
    expect(CURRENCY_CODES).not.toContain('EUR');
    expect(initialCurrencyForDevice(null)).toBe('USD');
    expect(isCurrencyCode('__proto__')).toBe(false);
    expect(isCurrencyCode('usd')).toBe(false);
  });

  it('recognizes currency conflicts without swallowing other database errors', () => {
    expect(isCurrencyGuardError({ message: 'HOUSEHOLD_CURRENCY_CHANGED' })).toBe(true);
    expect(isCurrencyGuardError({ message: 'another conflict' })).toBe(false);
    expect(isCurrencyGuardError(null)).toBe(false);
  });
});
