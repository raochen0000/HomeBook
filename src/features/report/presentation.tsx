import { BottomSheet, Group, Host, Popover, RNHostView, Spacer, Text as NativeText } from '@expo/ui/swift-ui';
import {
  fixedSize,
  frame,
  padding,
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
} from '@expo/ui/swift-ui/modifiers';
import { SymbolView } from 'expo-symbols';
import { useState, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderGlassButton } from '@/components/header-glass-button';
import { SHEET_CONTENT_TOP_PADDING, SheetHeader } from '@/components/sheet-header';
import { UserAvatar } from '@/components/user-avatar';
import { Radius, Space, usePalette, useSheetPalette } from '@/constants/design';
import { useAvatarFiles } from '@/features/home/use-avatar-files';
import { t } from '@/i18n';

const INFO_BUTTON_SIZE = 44;

/** Preview cards have one navigation target; chart selection belongs on the analysis page. */
export function ReportPreviewCard({
  children,
  style,
  onPress,
  ...accessibility
}: {
  children: ReactNode;
  style: StyleProp<ViewStyle>;
  onPress?: () => void;
} & Pick<ViewProps, 'accessible' | 'accessibilityLabel'>) {
  if (!onPress)
    return (
      <View {...accessibility} style={style}>
        {children}
      </View>
    );
  return (
    <Pressable
      {...accessibility}
      accessibilityRole="button"
      accessibilityHint={t('report.viewDetails')}
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
    >
      <View pointerEvents="none" style={style}>
        {children}
      </View>
    </Pressable>
  );
}

/** Keep the native host and its content alive throughout the dismissal animation. */
export function ReportDetailsSheet({
  visible,
  title,
  children,
  onClose,
}: {
  visible: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const palette = useSheetPalette();
  const insets = useSafeAreaInsets();
  return (
    <Host style={styles.anchor}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(shown) => {
          if (!shown) onClose();
        }}
      >
        <Group
          modifiers={[
            presentationDetents(['medium', 'large']),
            presentationDragIndicator('visible'),
            presentationBackground(palette.base),
          ]}
        >
          <RNHostView>
            <View style={[styles.sheet, { backgroundColor: palette.base }]}>
              <ScrollView contentContainerStyle={[styles.sheetContent, { paddingBottom: insets.bottom + Space[6] }]}>
                {children}
              </ScrollView>
              <SheetHeader title={title} onClose={onClose} />
            </View>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  );
}

export function ReportDetailText({ children }: { children: ReactNode }) {
  const palette = useSheetPalette();
  return (
    <Text selectable style={[styles.detailText, { color: palette.textPrimary }]}>
      {children}
    </Text>
  );
}

export function ReportFilterButton({
  members,
  filterCount,
  description,
  disabled,
  onPress,
}: {
  members: readonly { id: string; nickname: string; avatarUrl: string | null }[];
  filterCount: number;
  description: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const palette = usePalette();
  const visibleMembers = members.slice(0, 5);
  const avatars = useAvatarFiles(visibleMembers.map((member) => ({ id: member.id, avatar_url: member.avatarUrl })));
  const overflow = members.length - visibleMembers.length;
  const showCount = filterCount > members.length;
  const countBadge = showCount ? (
    <View
      pointerEvents="none"
      style={[styles.filterCount, { backgroundColor: palette.ink, borderColor: palette.base }]}
    >
      <Text style={[styles.filterCountText, { color: palette.onInk }]} maxFontSizeMultiplier={1.15}>
        {filterCount > 99 ? '99+' : filterCount}
      </Text>
    </View>
  ) : null;

  if (visibleMembers.length === 0) {
    return (
      <HeaderGlassButton
        icon="line.3.horizontal.decrease"
        tintColor={filterCount > 0 ? palette.accent : palette.textPrimary}
        label={description}
        hint={t('report.filterHint')}
        disabled={disabled}
        onPress={onPress}
      >
        {countBadge}
      </HeaderGlassButton>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description}
      accessibilityHint={t('report.filterHint')}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.filterButton, { opacity: disabled || pressed ? 0.55 : 1 }]}
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.avatarStack}
      >
        {visibleMembers.map((member, index) => (
          <View
            key={member.id}
            style={[styles.filterAvatar, { marginLeft: index === 0 ? 0 : -14, borderColor: palette.base }]}
          >
            <UserAvatar avatarUrl={avatars.get(member.id) ?? null} nickname={member.nickname} size={30} />
          </View>
        ))}
        {overflow > 0 ? (
          <View
            style={[
              styles.filterAvatar,
              styles.overflowAvatar,
              { borderColor: palette.base, backgroundColor: palette.cardPill },
            ]}
          >
            <Text style={[styles.overflowText, { color: palette.textPrimary }]} maxFontSizeMultiplier={1.15}>
              +{overflow}
            </Text>
          </View>
        ) : null}
      </View>
      {countBadge}
    </Pressable>
  );
}

export function ReportCardHeader({ title, details }: { title: string; details?: ReactNode }) {
  const palette = usePalette();
  const [open, setOpen] = useState(false);
  return (
    <>
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>
            {title}
          </Text>
          {details ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('report.chartInfo', { title })}
              onPress={() => setOpen(true)}
              style={({ pressed }) => [styles.info, { opacity: pressed ? 0.6 : 1 }]}
            >
              <SymbolView name="info.circle" size={17} tintColor={palette.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>
      {details ? (
        <ReportDetailsSheet visible={open} title={title} onClose={() => setOpen(false)}>
          {details}
        </ReportDetailsSheet>
      ) : null}
    </>
  );
}

export function ReportInfoButton({
  title,
  message,
  open,
  onOpenChange,
}: {
  title: string;
  message: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const palette = usePalette();
  const label = t('report.chartInfo', { title });
  return (
    <View style={styles.info}>
      {Platform.OS === 'ios' ? (
        // Anchor the native popover to the button's bounds. The title row lays out the visible icon.
        <Host style={StyleSheet.absoluteFill} ignoreSafeArea="all" pointerEvents="none">
          <Popover isPresented={open} onIsPresentedChange={onOpenChange}>
            <Popover.Trigger>
              <Spacer modifiers={[frame({ width: INFO_BUTTON_SIZE, height: INFO_BUTTON_SIZE })]} />
            </Popover.Trigger>
            <Popover.Content>
              <NativeText
                modifiers={[
                  fixedSize({ horizontal: false, vertical: true }),
                  padding({ all: Space[4] }),
                  frame({ maxWidth: 280, alignment: 'leading' }),
                ]}
              >
                {message}
              </NativeText>
            </Popover.Content>
          </Popover>
        </Host>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => onOpenChange(!open)}
        style={styles.info}
      >
        <SymbolView
          name={{ ios: 'info.circle', android: 'info', web: 'info' }}
          size={17}
          tintColor={palette.textSecondary}
        />
      </Pressable>
    </View>
  );
}

export function ReportDisclosure({
  label,
  value,
  color,
  title,
  children,
  onPress,
}: {
  label: string;
  value?: string;
  color?: string;
  title: string;
  children: ReactNode;
  /** 主要分析内容已迁到独立页时，复用同一行样式而不再打开说明 Sheet。 */
  onPress?: () => void;
}) {
  const palette = usePalette();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={t('report.viewDetails')}
        onPress={onPress ?? (() => setOpen(true))}
        style={({ pressed }) => [styles.disclosure, { borderTopColor: palette.separator, opacity: pressed ? 0.65 : 1 }]}
      >
        <Text style={[styles.rowLabel, { color: palette.textSecondary }]}>{label}</Text>
        {value ? <Text style={[styles.value, { color: color ?? palette.textPrimary }]}>{value}</Text> : null}
        <SymbolView name="chevron.right" size={13} tintColor={palette.textSecondary} />
      </Pressable>
      {!onPress ? (
        <ReportDetailsSheet visible={open} title={title} onClose={() => setOpen(false)}>
          {children}
        </ReportDetailsSheet>
      ) : null}
    </View>
  );
}

export function ReportEmptyGroup({
  title,
  onAdjust,
  children,
}: {
  title: string;
  onAdjust?: () => void;
  children?: ReactNode;
}) {
  const palette = usePalette();
  return (
    <View style={[styles.emptyCard, { backgroundColor: palette.card }]}>
      <View style={styles.emptyHeading}>
        <Text style={[styles.emptyTitle, { color: palette.textSecondary }]}>{title}</Text>
        {onAdjust ? (
          <Pressable
            accessibilityRole="button"
            onPress={onAdjust}
            style={({ pressed }) => [styles.adjust, { opacity: pressed ? 0.65 : 1 }]}
          >
            <Text style={{ color: palette.accent }}>{t('report.adjustFilters')}</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', width: 1, height: 1 },
  sheet: { flex: 1 },
  sheetContent: { paddingTop: SHEET_CONTENT_TOP_PADDING, paddingHorizontal: Space[4], gap: Space[4] },
  detailText: { fontSize: 16, lineHeight: 24 },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: Space[2],
    marginBottom: Space[2],
  },
  titleGroup: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  title: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  info: { width: INFO_BUTTON_SIZE, height: INFO_BUTTON_SIZE, alignItems: 'center', justifyContent: 'center' },
  filterButton: { minWidth: 44, minHeight: 44, paddingHorizontal: 6, justifyContent: 'center', alignItems: 'center' },
  avatarStack: { flexDirection: 'row', alignItems: 'center' },
  filterAvatar: { borderRadius: Radius.full, borderWidth: 2, width: 34, height: 34, overflow: 'hidden' },
  overflowAvatar: { marginLeft: -14, alignItems: 'center', justifyContent: 'center' },
  overflowText: { fontSize: 11, fontWeight: '600' },
  filterCount: {
    position: 'absolute',
    top: -1,
    right: -2,
    minWidth: 20,
    height: 20,
    borderRadius: Radius.full,
    borderWidth: 2,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterCountText: { fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
  disclosure: {
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Space[2],
    paddingVertical: Space[2],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowLabel: { flexGrow: 1, flexShrink: 1, fontSize: 14 },
  value: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  emptyCard: { padding: Space[4], borderRadius: Radius.lg },
  emptyHeading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space[2],
  },
  emptyTitle: { fontSize: 15, flexShrink: 1 },
  adjust: { minHeight: 44, justifyContent: 'center' },
});
