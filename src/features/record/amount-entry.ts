/** 数字键盘按行排布（便于画分割线，形成网格分割感）。 */
export const KEY_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['.', '0', '⌫'],
] as const;

/** 把正在输入的金额字符串拆为「整数（含千分位） + 小数」用于展示。 */
export function displayParts(raw: string): { integer: string; decimal: string; hasDot: boolean } {
  const [intRaw = '', decRaw] = raw.split('.');
  const intNum = intRaw === '' ? 0 : Number(intRaw);
  return { integer: intNum.toLocaleString('en-US'), decimal: decRaw ?? '', hasDot: raw.includes('.') };
}

/** 输入串 → 分（bigint 口径）。 */
export function rawToCents(raw: string): number {
  return Math.round(Number(raw || '0') * 100);
}
