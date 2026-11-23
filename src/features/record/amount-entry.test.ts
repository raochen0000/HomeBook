import { describe, expect, it } from 'vitest';

import { displayParts, rawToCents } from './amount-entry';

describe('amount entry', () => {
  it('splits the amount being typed into grouped integer and decimal parts', () => {
    expect(displayParts('1234')).toEqual({ integer: '1,234', decimal: '', hasDot: false });
    expect(displayParts('1234.5')).toEqual({ integer: '1,234', decimal: '5', hasDot: true });
    expect(displayParts('')).toEqual({ integer: '0', decimal: '', hasDot: false });
    expect(displayParts('.')).toEqual({ integer: '0', decimal: '', hasDot: true });
  });

  it('converts the typed yuan string to cents', () => {
    expect(rawToCents('')).toBe(0);
    expect(rawToCents('12')).toBe(1200);
    expect(rawToCents('12.34')).toBe(1234);
    expect(rawToCents('0.1')).toBe(10);
  });
});
