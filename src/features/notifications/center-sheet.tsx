/**
 * 通知中心（流程 13，App 内）：展示最新 100 条消息，已读继续保留。
 * 有未读时显示「一键已读」；有消息时显示「全部清除」；没有消息时两个按钮都不显示。
 * 标题左侧圆形关闭按钮点击关闭面板，下滑关闭仍然保留。
 * 系统推送由 iOS 的 Expo Push → APNs 链路唤回；通知中心只展示 channel=in_app 的消息。
 */
import { Button, HStack, Image, Text as NativeText, Section, Spacer, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityHint,
  accessibilityLabel,
  buttonStyle,
  contentShape,
  controlSize,
  disabled,
  font,
  foregroundColor,
  frame,
  layoutPriority,
  shapes,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';
import { ActivityIndicator, Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  useAllNotifications,
  useDeleteNotifications,
  useMarkNotificationsRead,
  useMyFamily,
  useMyProfile,
  type Notification,
} from '@/api';
import { PageSheet } from '@/components/page-sheet';
import { SHEET_CONTENT_TOP_PADDING, SheetHeader } from '@/components/sheet-header';
import { dangerActionColor } from '@/constants/action-colors';
import { Space, Typography, useSheetPalette } from '@/constants/design';
import { notificationCenterActions } from '@/features/notifications/center-actions';
import { budgetAlertBodyKey, memberJoinedName } from '@/features/notifications/notification-copy';
import { notificationHrefForItem } from '@/features/notifications/notification-routes';
import { SettingsList } from '@/features/settings/native-list';
import { CacheInlineNotice, hasSettledRefreshFailure } from '@/features/sync/cache-inline-notice';
import { i18n, t, useLocalePreference } from '@/i18n';
import { fromI18nLanguage, INTL_LOCALE } from '@/i18n/locale';
import { isNetworkAvailable } from '@/lib/query-network';

type Payload = Record<string, unknown> | null;
type NotificationTone = 'accent' | 'danger' | 'info' | 'success' | 'warning';
type NoticeDescription = {
  icon: ComponentProps<typeof Image>['systemName'];
  title: string;
  body: string;
  tone: NotificationTone;
};

function famName(p: Payload): string {
  return typeof p?.family_name === 'string'
    ? t('notifications.quotedFamily', { name: p.family_name })
    : t('notifications.familyFallback');
}

/** 通知 → 图标、语义色、标题与正文。 */
function describe(n: Notification): NoticeDescription {
  const p = (n.payload ?? null) as Payload;
  switch (n.type) {
    case 'removed':
      return p?.reason === 'dissolved'
        ? {
            icon: 'person.2.slash',
            title: t('notifications.dissolvedTitle'),
            body: t('notifications.dissolvedBody', { family: famName(p) }),
            tone: 'danger',
          }
        : {
            icon: 'person.2.slash',
            title: t('notifications.removedTitle'),
            body: t('notifications.removedBody', { family: famName(p) }),
            tone: 'danger',
          };
    case 'transfer':
      return p?.new_owner_user_id === n.user_id
        ? {
            icon: 'arrow.left.arrow.right',
            title: t('notifications.transferTitle'),
            body: t('notifications.transferSelf', { family: famName(p) }),
            tone: 'info',
          }
        : {
            icon: 'arrow.left.arrow.right',
            title: t('notifications.transferTitle'),
            body: t('notifications.transferOther', {
              name:
                typeof p?.new_owner_name === 'string'
                  ? t('notifications.quotedFamily', { name: p.new_owner_name })
                  : t('notifications.aMember'),
              family: famName(p),
            }),
            tone: 'info',
          };
    case 'member_joined': {
      const rawName = memberJoinedName(p?.member_name);
      return {
        icon: 'person.badge.plus',
        title: t('notifications.memberJoinedTitle'),
        body: t('notifications.memberJoinedBody', {
          name: rawName ? t('notifications.quotedFamily', { name: rawName }) : t('notifications.aMember'),
        }),
        tone: 'info',
      };
    }
    case 'succession':
      return {
        icon: 'person.crop.circle.badge.exclamationmark',
        title: t('notifications.successionTitle'),
        body: t('notifications.successionBody'),
        tone: 'info',
      };
    case 'goal_achieved':
      return {
        icon: 'target',
        title: t('notifications.goalTitle'),
        body: t('notifications.goalBody', {
          name:
            typeof p?.goal_name === 'string'
              ? t('notifications.quotedFamily', { name: p.goal_name })
              : t('notifications.aGoal'),
        }),
        tone: 'success',
      };
    case 'budget_alert':
      return {
        icon: 'exclamationmark.triangle',
        title: t('notifications.budgetTitle'),
        body: t(budgetAlertBodyKey(p?.level)),
        tone: 'warning',
      };
    case 'monthly_summary':
      return {
        icon: 'doc.text',
        title: t('notifications.summaryTitle'),
        body: t('notifications.summaryBody', {
          period: typeof p?.period === 'string' ? p.period : t('notifications.lastMonth'),
        }),
        tone: 'accent',
      };
    default:
      return { icon: 'bell', title: t('notifications.untitled'), body: '', tone: 'accent' };
  }
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (diffMin < 1) return t('dates.justNow');
  if (diffMin < 60) return t('dates.minutesAgo', { count: diffMin });
  const loc = INTL_LOCALE[fromI18nLanguage(i18n.language)];
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) {
    const time = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return `${t('dates.today')} ${time}`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return t('dates.yesterday');
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(loc, { month: 'long', day: 'numeric' });
  return d.toLocaleDateString(loc, { year: 'numeric', month: 'long', day: 'numeric' });
}

export function NotificationCenterSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <PageSheet visible={visible} onClose={onClose} allowSwipeDismissal>
      <Body onClose={onClose} />
    </PageSheet>
  );
}

function Body({ onClose }: { onClose: () => void }) {
  const palette = useSheetPalette();
  useLocalePreference();
  const listQ = useAllNotifications();
  const familyQ = useMyFamily();
  const profileQ = useMyProfile();
  const markRead = useMarkNotificationsRead();
  const deleteAll = useDeleteNotifications();
  const router = useRouter();

  const items = listQ.data ?? [];
  const actions = notificationCenterActions(items);
  const pending = markRead.isPending || deleteAll.isPending;

  const openItem = (item: Notification) => {
    const open = () => {
      onClose();
      router.push(notificationHrefForItem(item));
    };
    if (item.read_at != null) {
      open();
      return;
    }
    markRead.mutate([item.id], { onSuccess: open });
  };

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.flex}>
        <View style={styles.content}>
          {listQ.data ? (
            <CacheInlineNotice
              failed={hasSettledRefreshFailure([listQ, familyQ, profileQ])}
              updatedAt={listQ.dataUpdatedAt}
            />
          ) : null}

          {!listQ.data ? (
            <View style={styles.center}>
              {listQ.isError || familyQ.isError || profileQ.isError || !isNetworkAvailable() ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void familyQ.refetch();
                    void profileQ.refetch();
                    void listQ.refetch();
                  }}
                >
                  <Text style={{ color: palette.textSecondary }}>
                    {t(isNetworkAvailable() ? 'common.loadFailed' : 'common.noCachedData')} · {t('common.retry')}
                  </Text>
                </Pressable>
              ) : (
                <ActivityIndicator />
              )}
            </View>
          ) : items.length === 0 ? (
            <View style={styles.center}>
              <SymbolView name="bell.slash" tintColor={palette.iconMuted} size={48} />
              <Text selectable style={[styles.emptyTitle, { color: palette.textPrimary }]}>
                {t('notifications.empty')}
              </Text>
              <Text selectable style={[styles.emptyBody, { color: palette.textSecondary }]}>
                {t('notifications.emptySub')}
              </Text>
            </View>
          ) : (
            <SettingsList>
              <Section
                header={
                  <NotificationListHeader
                    count={items.length}
                    pending={pending}
                    showMarkAllRead={actions.showMarkAllRead}
                    showClearAll={actions.showClearAll}
                    onMarkAllRead={() =>
                      markRead.mutate(items.filter((item) => item.read_at == null).map((item) => item.id))
                    }
                    onClearAll={() => deleteAll.mutate(items.map((item) => item.id))}
                  />
                }
              >
                {items.map((item) => (
                  <NotificationRow key={item.id} item={item} pending={pending} onOpen={() => openItem(item)} />
                ))}
              </Section>
            </SettingsList>
          )}
        </View>
        <SheetHeader title={t('notifications.center')} onClose={onClose} />
      </SafeAreaView>
    </View>
  );
}

/** insetGrouped 的自定义 header 会按自身宽度居中，定宽后左右才能对齐分组卡片。 */
const LIST_HEADER_SIDE_INSET = 20;

function NotificationListHeader({
  count,
  pending,
  showMarkAllRead,
  showClearAll,
  onMarkAllRead,
  onClearAll,
}: {
  count: number;
  pending: boolean;
  showMarkAllRead: boolean;
  showClearAll: boolean;
  onMarkAllRead: () => void;
  onClearAll: () => void;
}) {
  const palette = useSheetPalette();
  const headerWidth = Dimensions.get('window').width - LIST_HEADER_SIDE_INSET * 2;
  const label = [font({ size: 13 }), foregroundColor(palette.textSecondary)] as const;

  return (
    <VStack alignment="leading" spacing={Space[3]} modifiers={[frame({ width: headerWidth, alignment: 'leading' })]}>
      <HStack alignment="center" spacing={Space[2]}>
        <NativeText modifiers={[...label, layoutPriority(1)]}>{t('notifications.latestCount', { count })}</NativeText>
        <Spacer />
        <HStack alignment="center" spacing={Space[3]}>
          {showMarkAllRead ? (
            <Button
              label={t('notifications.markAllRead')}
              onPress={onMarkAllRead}
              modifiers={[buttonStyle('glass'), controlSize('small'), tint(palette.accent), disabled(pending)]}
            />
          ) : null}
          {showClearAll ? (
            <Button
              role="destructive"
              label={t('notifications.clearAll')}
              onPress={onClearAll}
              modifiers={[buttonStyle('glass'), controlSize('small'), tint(dangerActionColor), disabled(pending)]}
            />
          ) : null}
        </HStack>
      </HStack>
      <NativeText modifiers={[...label]}>{t('notifications.latest')}</NativeText>
    </VStack>
  );
}

function NotificationRow({ item, pending, onOpen }: { item: Notification; pending: boolean; onOpen: () => void }) {
  const palette = useSheetPalette();
  const notice = describe(item);
  const time = timeLabel(item.created_at);
  const unread = item.read_at == null;
  const colors = palette.state[notice.tone === 'accent' ? 'info' : notice.tone];
  const iconColor = unread ? (notice.tone === 'accent' ? palette.accent : colors.foreground) : palette.iconMuted;
  const titleColor = unread ? colors.foreground : palette.textSecondary;
  const bodyColor = unread ? colors.body : palette.textHint;

  return (
    <Button
      onPress={onOpen}
      modifiers={[
        buttonStyle('plain'),
        disabled(pending),
        accessibilityLabel(
          [t(unread ? 'notifications.unread' : 'notifications.read'), notice.title, notice.body, time]
            .filter(Boolean)
            .join(' · '),
        ),
        accessibilityHint(t('notifications.open')),
      ]}
    >
      <HStack alignment="top" spacing={Space[3]} modifiers={[contentShape(shapes.rectangle())]}>
        <Image systemName={notice.icon} size={20} color={iconColor} />
        <VStack alignment="leading" spacing={Space[1]}>
          <HStack alignment="center" spacing={Space[2]}>
            {unread ? <Image systemName="circle.fill" size={8} color={palette.unreadBadge} /> : null}
            <NativeText
              modifiers={[
                font({ size: 16, weight: unread ? 'semibold' : 'regular' }),
                foregroundColor(titleColor),
                layoutPriority(1),
              ]}
            >
              {notice.title}
            </NativeText>
            <Spacer />
            {time ? (
              <NativeText modifiers={[font({ size: 12 }), foregroundColor(palette.textHint)]}>{time}</NativeText>
            ) : null}
          </HStack>
          {notice.body ? (
            <NativeText modifiers={[font({ size: 14 }), foregroundColor(bodyColor)]}>{notice.body}</NativeText>
          ) : null}
        </VStack>
      </HStack>
    </Button>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  content: { flex: 1, paddingTop: SHEET_CONTENT_TOP_PADDING },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Space[2] },
  emptyTitle: Typography.headline,
  emptyBody: Typography.subheadline,
});
