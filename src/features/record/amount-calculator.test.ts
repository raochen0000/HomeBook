import { describe, expect, it } from 'vitest';
import { calculateAmount, calculatorDisplay, pressAmountDigit, pressCalculator } from './amount-calculator';

describe('record calculator', () => {
  it('respects precedence and retains precision until the final rounding', () => {
    expect(calculateAmount('10+5×2').cents).toBe(2000);
    expect(calculateAmount('1÷3×3').cents).toBe(100);
    expect(calculateAmount('0.1+0.2').cents).toBe(30);
    expect(calculateAmount('1÷8').cents).toBe(13);
  });
  it('rejects incomplete expressions, division by zero, and oversized results', () => {
    expect(calculateAmount('2+').error).toBe('incomplete');
    expect(calculateAmount('2÷0').error).toBe('division');
    expect(calculateAmount('9999999×9999999').error).toBe('range');
    expect(calculateAmount('2−5').error).toBe('negative');
  });

  it('uses the same amount limit and decimal precision in both modes', () => {
    for (const press of [pressAmountDigit, pressCalculator]) {
      expect(press('999999999', '1')).toBe('999999999');
      expect(press('999999999.9', '9')).toBe('999999999.99');
      expect(press('0.01', '2')).toBe('0.01');
    }
    expect(calculateAmount('10000000+0').cents).toBe(1000000000);
    expect(calculateAmount('999999999.98+0.01').cents).toBe(99999999999);
    expect(calculatorDisplay('999999999.99+0.01', false)).toMatchObject({ raw: null, error: 'range', complete: false });
  });

  it('shows a single amount once and preserves the digits being edited', () => {
    for (const raw of ['', '0', '0.', '5.00']) {
      expect(calculatorDisplay(raw, false)).toMatchObject({ raw, hasOperator: false, error: null });
    }
    expect(calculatorDisplay('5+0', false)).toMatchObject({ raw: '5', hasOperator: true, complete: true });
  });

  it('keeps a preview while waiting for an operand and gives feedback on attempted exit', () => {
    for (const expression of ['12+', '4×3.', '4×3+']) {
      expect(calculatorDisplay(expression, false)).toMatchObject({
        raw: '12',
        cents: null,
        complete: false,
        error: null,
      });
      expect(calculatorDisplay(expression, true).error).toBe('incomplete');
    }
    expect(calculatorDisplay('12+3', true)).toMatchObject({ raw: '15', cents: 1500, complete: true, error: null });
  });

  it('distinguishes a real zero from an invalid result even below half a cent', () => {
    expect(calculatorDisplay('5−5', false)).toMatchObject({ raw: '0', cents: 0, complete: true, error: null });
    expect(calculatorDisplay('0−0.01÷3', false)).toMatchObject({
      raw: null,
      cents: null,
      complete: false,
      error: 'negative',
    });
    expect(calculatorDisplay('5÷0', false)).toMatchObject({
      raw: null,
      cents: null,
      complete: false,
      error: 'division',
    });
  });
  it('edits an expression without allowing malformed operands', () => {
    expect(pressCalculator('1+', '×')).toBe('1×');
    expect(pressCalculator('1+', '.')).toBe('1+0.');
    expect(pressCalculator('1.23', '4')).toBe('1.23');
    expect(pressCalculator('1+2', '⌫')).toBe('1+');
  });
});
