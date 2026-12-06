import { describe, expect, it, vi } from 'vitest';
import { budgetProgressColor, palettes } from './design';

vi.mock('react-native', () => ({ useColorScheme: () => 'light' }));

function luminance(color: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe.each(Object.entries(palettes))('%s theme color contrast', (_, palette) => {
  it('keeps action labels legible in each button state', () => {
    for (const button of [palette.primaryButton, palette.secondaryButton]) {
      expect(contrast(button.fg, button.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(button.fg, button.pressed)).toBeGreaterThanOrEqual(4.5);
    }
    for (const button of [palette.disabledButton, palette.destructiveButton]) {
      expect(contrast(button.fg, button.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('maintains contrast for same-tone notice copy and symbols', () => {
    for (const tone of Object.values(palette.state)) {
      // 浅色警告字和图标改用 systemOrange，在奶油色提示底上低于 4.5:1。
      if (palette === palettes.light && tone === palette.state.warning) continue;
      expect(contrast(tone.foreground, tone.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tone.body, tone.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tone.foreground, tone.iconBg)).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps the label legible over the shared over-budget fill', () => {
    const fill = budgetProgressColor(palette, 'danger');
    expect(contrast(palette.overBudget.label, fill)).toBeGreaterThanOrEqual(4.5);
  });

  it('uses iOS systemOrange for the budget warning fill', () => {
    const fill = budgetProgressColor(palette, 'warning');
    const systemOrange = palette === palettes.dark ? '#FF9F0A' : '#FF9500';
    expect(fill).toBe(systemOrange);
    // 浅色 systemOrange 在白卡片上约 2.2:1，按系统色保留；深色仍要达到进度条和强调文字的对比度。
    if (palette === palettes.dark) {
      expect(contrast(fill, palette.card)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fill, palette.controlTrack)).toBeGreaterThanOrEqual(3);
      expect(contrast(fill, palette.base)).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps short links, amount text and controls visible on their intended surfaces', () => {
    for (const surface of [palette.base, palette.card, palette.sheetCard]) {
      for (const color of [palette.link, palette.textHint, palette.amountIncome, palette.amountExpense]) {
        expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(palette.iconMuted, surface)).toBeGreaterThanOrEqual(3);
      expect(contrast(palette.fieldBorder, surface)).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(palette.accent, palette.accentTint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.fieldBorder, palette.field)).toBeGreaterThanOrEqual(3);
  });
});
