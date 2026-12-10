const INTEGER_DIGITS = 9;
const MAX_CENTS = 10n ** BigInt(INTEGER_DIGITS + 2) - 1n;

type Fraction = { numerator: bigint; denominator: bigint };

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x || 1n;
}

function fraction(numerator: bigint, denominator: bigint): Fraction {
  const sign = denominator < 0n ? -1n : 1n;
  const divisor = gcd(numerator, denominator);
  return { numerator: (numerator / divisor) * sign, denominator: (denominator / divisor) * sign };
}

function numberFraction(value: string): Fraction {
  const [whole, decimal = ''] = value.split('.');
  const scale = 10n ** BigInt(decimal.length);
  return fraction(BigInt(whole) * scale + BigInt(decimal || '0'), scale);
}

/** Evaluate the complete expression with exact intermediate arithmetic and round once to cents. */
export function calculateAmount(expression: string): {
  cents: number | null;
  error: 'incomplete' | 'division' | 'negative' | 'range' | null;
} {
  if (!expression || /[+−×÷.]$/.test(expression)) return { cents: null, error: 'incomplete' };
  if (!/^\d+(?:\.\d+)?(?:[+−×÷]\d+(?:\.\d+)?)*$/.test(expression)) {
    return { cents: null, error: 'incomplete' };
  }
  const tokens = expression.match(/\d+(?:\.\d+)?|[+−×÷]/g) ?? [];
  let total = fraction(0n, 1n);
  let term = numberFraction(tokens[0] ?? '0');
  let sign = 1n;
  for (let i = 1; i < tokens.length; i += 2) {
    const operator = tokens[i];
    const next = numberFraction(tokens[i + 1]);
    if (operator === '×') term = fraction(term.numerator * next.numerator, term.denominator * next.denominator);
    else if (operator === '÷') {
      if (next.numerator === 0n) return { cents: null, error: 'division' };
      term = fraction(term.numerator * next.denominator, term.denominator * next.numerator);
    } else {
      total = fraction(
        total.numerator * term.denominator + sign * term.numerator * total.denominator,
        total.denominator * term.denominator,
      );
      term = next;
      sign = operator === '+' ? 1n : -1n;
    }
  }
  total = fraction(
    total.numerator * term.denominator + sign * term.numerator * total.denominator,
    total.denominator * term.denominator,
  );
  const scaled = total.numerator * 100n;
  if (scaled < 0n) return { cents: null, error: 'negative' };
  const rounded = (scaled * 2n + total.denominator) / (2n * total.denominator);
  if (rounded > MAX_CENTS) return { cents: null, error: 'range' };
  return { cents: Number(rounded), error: null };
}

export function pressCalculator(expression: string, key: string): string {
  if (key === '⌫') return expression.slice(0, -1);
  if (/^[+−×÷]$/.test(key)) {
    if (!expression) return expression;
    if (/[+−×÷]$/.test(expression)) return expression.slice(0, -1) + key;
    if (expression.endsWith('.')) return expression;
    return expression.length < 120 ? expression + key : expression;
  }
  const current = expression.split(/[+−×÷]/).pop() ?? '';
  const operand = pressAmountDigit(current, key);
  const next = expression.slice(0, expression.length - current.length) + operand;
  return next.length <= 120 ? next : expression;
}

export function pressAmountDigit(current: string, key: string): string {
  if (key === '⌫') return current.slice(0, -1);
  if (key === '.') return current.includes('.') ? current : (current || '0') + '.';
  if (!/^\d$/.test(key)) return current;
  const [whole, decimal] = current.split('.');
  if (decimal === undefined ? whole.length >= INTEGER_DIGITS : decimal.length >= 2) return current;
  return current === '0' ? key : current + key;
}

export function calculatorDisplay(expression: string, attemptedExit: boolean) {
  const result = calculateAmount(expression);
  const incomplete = result.error === 'incomplete';
  const preview = incomplete ? calculateAmount(expression.replace(/[+−×÷.]$/, '')) : result;
  const hasOperator = /[+−×÷]/.test(expression);
  const invalid = preview.error === 'incomplete' ? null : preview.error;
  const error = invalid ?? (expression && incomplete && attemptedExit ? 'incomplete' : null);
  const raw = invalid ? null : hasOperator ? String((preview.cents ?? 0) / 100) : expression;
  return { raw, cents: result.cents, complete: !expression || (!result.error && !invalid), error, hasOperator };
}
