import { BottomSheet, Group, Host, RNHostView } from '@expo/ui/swift-ui';
import {
  interactiveDismissDisabled,
  presentationBackground,
  presentationDragIndicator,
} from '@expo/ui/swift-ui/modifiers';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { SheetHeader, SHEET_CONTENT_TOP_PADDING } from '@/components/sheet-header';
import { CategoryColors, Radius, Space, useSheetPalette } from '@/constants/design';
import { t } from '@/i18n';
import {
  EXPENSE_COLOR_OPTIONS,
  categoryColorChoice,
  normalizeCategoryHex,
  type CustomCategoryColorKey,
  type ExpenseColorOption,
} from '@/lib/category-style';

const RAINBOW = ['#FF453A', '#FF9F0A', '#FFD60A', '#30D158', '#64D2FF', '#0A84FF', '#BF5AF2', '#FF375F'] as const;
const FIELD_HEIGHT = 180;
const HUE_BAR = 28;

type Hsv = { h: number; s: number; v: number };

function polar(cx: number, cy: number, radius: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  return { x: cx + radius * Math.cos(radians), y: cy + radius * Math.sin(radians) };
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function hsvToHex(h: number, s: number, v: number): `#${string}` {
  const chroma = v * s;
  const x = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - chroma;
  let red = 0;
  let green = 0;
  let blue = 0;
  if (h < 60) [red, green, blue] = [chroma, x, 0];
  else if (h < 120) [red, green, blue] = [x, chroma, 0];
  else if (h < 180) [red, green, blue] = [0, chroma, x];
  else if (h < 240) [red, green, blue] = [0, x, chroma];
  else if (h < 300) [red, green, blue] = [x, 0, chroma];
  else [red, green, blue] = [chroma, 0, x];
  const channel = (value: number) =>
    Math.round((value + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return normalizeCategoryHex(`#${channel(red)}${channel(green)}${channel(blue)}`) ?? '#FF453A';
}

function hexToHsv(value: string): Hsv {
  const hex = normalizeCategoryHex(value) ?? '#FF453A';
  const red = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const green = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const blue = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let hue = 0;
  if (delta !== 0) {
    if (max === red) hue = ((green - blue) / delta) % 6;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { h: hue, s: max === 0 ? 0 : delta / max, v: max };
}

function RainbowDisc({ size }: { size: number }) {
  const sweep = 360 / RAINBOW.length;
  return (
    <Svg width={size} height={size}>
      <Defs>
        <ClipPath id="category-rainbow-disc">
          <Circle cx={size / 2} cy={size / 2} r={size / 2} />
        </ClipPath>
      </Defs>
      <G clipPath="url(#category-rainbow-disc)">
        {RAINBOW.map((color, index) => {
          const start = polar(size / 2, size / 2, size / 2, index * sweep - 90);
          const end = polar(size / 2, size / 2, size / 2, (index + 1) * sweep - 90);
          return (
            <Path
              key={color}
              d={`M ${size / 2} ${size / 2} L ${start.x} ${start.y} A ${size / 2} ${size / 2} 0 0 1 ${end.x} ${end.y} Z`}
              fill={color}
            />
          );
        })}
      </G>
    </Svg>
  );
}

function selectionHex(value: CustomCategoryColorKey): string {
  const hex = normalizeCategoryHex(value);
  if (hex) return hex;
  const preset = EXPENSE_COLOR_OPTIONS.find((key) => key === value);
  return CategoryColors.light[preset ?? EXPENSE_COLOR_OPTIONS[0]];
}

function SimpleColorPicker({ hsv, width, onChange }: { hsv: Hsv; width: number; onChange: (hsv: Hsv) => void }) {
  const hsvRef = useRef(hsv);
  useEffect(() => {
    hsvRef.current = hsv;
  }, [hsv]);
  const hue = hsvToHex(hsv.h, 1, 1);
  const updateField = (event: GestureResponderEvent) => {
    if (width <= 0) return;
    const next = {
      ...hsvRef.current,
      s: clamp01(event.nativeEvent.locationX / width),
      v: 1 - clamp01(event.nativeEvent.locationY / FIELD_HEIGHT),
    };
    hsvRef.current = next;
    onChange(next);
  };
  const updateHue = (event: GestureResponderEvent) => {
    if (width <= 0) return;
    const next = { ...hsvRef.current, h: clamp01(event.nativeEvent.locationX / width) * 360 };
    hsvRef.current = next;
    onChange(next);
  };

  return (
    <View style={styles.picker}>
      <View
        accessibilityLabel={t('category.moreColors')}
        style={[styles.field, { width }]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={updateField}
        onResponderMove={updateField}
      >
        <View style={styles.fieldFill}>
          <Svg width={width} height={FIELD_HEIGHT}>
            <Defs>
              <LinearGradient id="category-sat" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#FFFFFF" stopOpacity="1" />
                <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
              </LinearGradient>
              <LinearGradient id="category-val" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#000000" stopOpacity="0" />
                <Stop offset="1" stopColor="#000000" stopOpacity="1" />
              </LinearGradient>
            </Defs>
            <Rect width={width} height={FIELD_HEIGHT} fill={hue} />
            <Rect width={width} height={FIELD_HEIGHT} fill="url(#category-sat)" />
            <Rect width={width} height={FIELD_HEIGHT} fill="url(#category-val)" />
          </Svg>
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            { left: hsv.s * width, top: (1 - hsv.v) * FIELD_HEIGHT, backgroundColor: hsvToHex(hsv.h, hsv.s, hsv.v) },
          ]}
        />
      </View>
      <View
        accessibilityLabel={t('category.moreColors')}
        style={[styles.hueBar, { width }]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={updateHue}
        onResponderMove={updateHue}
      >
        <View style={styles.hueFill}>
          <Svg width={width} height={HUE_BAR}>
            <Defs>
              <LinearGradient id="category-hue" x1="0" y1="0" x2="1" y2="0">
                {['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FF0000'].map((color, index) => (
                  <Stop key={`${color}-${index}`} offset={index / 6} stopColor={color} />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width={width} height={HUE_BAR} fill="url(#category-hue)" />
          </Svg>
        </View>
        <View
          pointerEvents="none"
          style={[styles.thumb, { left: (hsv.h / 360) * width, top: HUE_BAR / 2, backgroundColor: hue }]}
        />
      </View>
    </View>
  );
}

export function CategoryColorOptions({
  value,
  onChange,
}: {
  value: CustomCategoryColorKey;
  onChange: (value: CustomCategoryColorKey) => void;
}) {
  const palette = useSheetPalette();
  const insets = useSafeAreaInsets();
  const slots: readonly (ExpenseColorOption | 'more')[] = [...EXPENSE_COLOR_OPTIONS, 'more'];
  const rows = [slots.slice(0, 6), slots.slice(6, 12)];
  const customSelected = value.startsWith('#');
  const [open, setOpen] = useState(false);
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(selectionHex(value)));
  const [fieldWidth, setFieldWidth] = useState(280);

  const confirm = () => {
    onChange(categoryColorChoice(hsvToHex(hsv.h, hsv.s, hsv.v), CategoryColors.light));
    setOpen(false);
  };

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t('category.color')}
      style={[styles.grid, { backgroundColor: palette.card }]}
    >
      {rows.map((row) => (
        <View key={row.join('-')} style={styles.row}>
          {row.map((slot) => (
            <View key={slot} style={styles.slot}>
              {slot === 'more' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('category.moreColors')}
                  accessibilityState={{ selected: customSelected }}
                  onPress={() => {
                    setHsv(hexToHsv(selectionHex(value)));
                    setOpen(true);
                  }}
                  style={styles.hit}
                >
                  <View style={[styles.ring, customSelected && { borderColor: palette.iconMuted }]}>
                    <RainbowDisc size={26} />
                  </View>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel={t('category.colorA11y', {
                    label: t(`categoryColors.${slot}`),
                    selected: value === slot ? t('category.selected') : '',
                  })}
                  accessibilityState={{ selected: value === slot }}
                  onPress={() => {
                    setOpen(false);
                    onChange(slot);
                  }}
                  style={styles.hit}
                >
                  <View style={[styles.ring, value === slot && { borderColor: palette.iconMuted }]}>
                    <View style={[styles.dot, { backgroundColor: CategoryColors.light[slot] }]} />
                  </View>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      ))}
      <Host style={styles.sheetAnchor}>
        <BottomSheet
          isPresented={open}
          fitToContents
          onIsPresentedChange={(presented) => {
            if (!presented) setOpen(false);
          }}
        >
          <Group
            modifiers={[
              presentationDragIndicator('hidden'),
              presentationBackground(palette.base),
              interactiveDismissDisabled(true),
            ]}
          >
            <RNHostView matchContents={{ vertical: true }}>
              <View
                style={[
                  styles.sheet,
                  { backgroundColor: palette.base, paddingBottom: Math.max(insets.bottom, Space[4]) },
                ]}
              >
                <View
                  style={styles.sheetBody}
                  onLayout={(event) => {
                    const next = Math.max(160, event.nativeEvent.layout.width);
                    setFieldWidth((current) => (current === next ? current : next));
                  }}
                >
                  <SimpleColorPicker hsv={hsv} width={fieldWidth} onChange={setHsv} />
                </View>
                <SheetHeader title="" onClose={() => setOpen(false)} onConfirm={confirm} />
              </View>
            </RNHostView>
          </Group>
        </BottomSheet>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    gap: Space[2],
    padding: Space[3],
    borderRadius: Radius.lg,
  },
  row: { flexDirection: 'row', alignItems: 'center' },
  slot: { flex: 1, alignItems: 'center' },
  sheetAnchor: { position: 'absolute', width: 1, height: 1 },
  sheet: { paddingTop: SHEET_CONTENT_TOP_PADDING },
  sheetBody: { paddingHorizontal: Space[6] },
  hit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 26, height: 26, borderRadius: 13 },
  picker: { gap: Space[4] },
  field: { height: FIELD_HEIGHT },
  fieldFill: { borderRadius: Radius.md, overflow: 'hidden' },
  hueBar: { height: HUE_BAR },
  hueFill: { borderRadius: HUE_BAR / 2, overflow: 'hidden' },
  thumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    marginLeft: -11,
    marginTop: -11,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 0 },
  },
});
