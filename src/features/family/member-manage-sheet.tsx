/**
 * 成员管理（流程 5/6 收口）：户主在此查看成员名册、转让户主、移除成员，并可邀请家人。
 * 从家庭协作卡进入，户主可管理其他成员。
 * 点其他成员弹系统操作单（转让 / 移除）；移除 / 转让复用 DangerConfirmSheet 的「输入昵称 + 滑动确认」闸门。
 * 邀请面板由成员管理页打开，关闭后回到成员名册。
 */
import { Button, HStack, Image, ProgressView, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  buttonStyle,
  contentShape,
  disabled,
  font,
  foregroundColor,
  lineLimit,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { ActionSheetIOS, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useMemberships, useMyProfile, useRemoveMember, useTransferOwnership, type FamilyMembership } from '@/api';
import { ListUserAvatar } from '@/components/list-user-avatar';
import { Space, useSheetPalette } from '@/constants/design';
import { MAX_FAMILY_MEMBERS } from '@/constants/family';
import { useAvatarFiles } from '@/features/home/use-avatar-files';
import { SettingsList } from '@/features/settings/native-list';
import { t, useLocalePreference } from '@/i18n';

import { DangerConfirmSheet } from './danger-confirm-sheet';

function joinLabel(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

export function MemberManageScreen({ onClose, onRequestInvite }: { onClose: () => void; onRequestInvite: () => void }) {
  return <Body onClose={onClose} onRequestInvite={onRequestInvite} />;
}

function Body({ onClose, onRequestInvite }: { onClose: () => void; onRequestInvite: () => void }) {
  const palette = useSheetPalette();
  useLocalePreference();
  const profileQ = useMyProfile();
  const membershipsQ = useMemberships();
  const removeM = useRemoveMember();
  const transferM = useTransferOwnership();

  const myId = profileQ.data?.id;
  const members = membershipsQ.data ?? [];
  const full = members.length >= MAX_FAMILY_MEMBERS;
  const avatars = useAvatarFiles(members.map((member) => ({ id: member.userId, avatar_url: member.avatarUrl })));

  const [removeTarget, setRemoveTarget] = useState<FamilyMembership | null>(null);
  const [transferTarget, setTransferTarget] = useState<FamilyMembership | null>(null);

  // 点其他成员 → 系统操作单（无输入的「选操作」，DESIGN §9.9 规则 1）；自己 / 户主无可用操作。
  const onMemberTap = (m: FamilyMembership) => {
    if (m.userId === myId || m.role === 'owner') return;
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: m.nickname,
        message: t('member.joined', { date: joinLabel(m.joinedAt) }),
        options: [t('member.transferTo'), t('member.remove'), t('common.cancel')],
        destructiveButtonIndex: 1,
        cancelButtonIndex: 2,
      },
      (i) => {
        if (i === 0) setTransferTarget(m);
        else if (i === 1) setRemoveTarget(m);
      },
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.flex}>
        <SettingsList>
          <Section
            title={t('family.memberCountOf', { count: members.length, max: MAX_FAMILY_MEMBERS })}
            footer={<Text>{t('member.manageHint')}</Text>}
          >
            <Button
              label={full ? t('member.full') : t('family.invite')}
              systemImage="person.crop.circle.badge.plus"
              onPress={onRequestInvite}
              modifiers={[disabled(!membershipsQ.data || full)]}
            />
            {!membershipsQ.data ? (
              membershipsQ.isPending ? (
                <ProgressView />
              ) : (
                <Button label={t('common.retry')} onPress={() => void membershipsQ.refetch()} />
              )
            ) : null}
            {members.map((member) => {
              const actionable = !!myId && member.userId !== myId && member.role !== 'owner';
              const row = (
                <HStack spacing={Space[3]} modifiers={[contentShape(shapes.rectangle())]}>
                  <ListUserAvatar uri={avatars.get(member.userId) ?? null} nickname={member.nickname} size={44} />
                  <VStack alignment="leading" spacing={2}>
                    <HStack spacing={Space[2]}>
                      <Text modifiers={[font({ size: 16, weight: 'semibold' }), lineLimit(1)]}>
                        {member.nickname + (member.userId === myId ? t('member.meSuffix') : '')}
                      </Text>
                      <Text modifiers={[font({ size: 12 }), foregroundColor(palette.textSecondary)]}>
                        {t(member.role === 'owner' ? 'common.owner' : 'common.member')}
                      </Text>
                    </HStack>
                    <Text modifiers={[font({ size: 13 }), foregroundColor(palette.textSecondary)]}>
                      {t('member.joinedAt', { date: joinLabel(member.joinedAt) })}
                    </Text>
                  </VStack>
                  <Spacer />
                  {actionable ? <Image systemName="chevron.right" size={14} color={palette.textTertiary} /> : null}
                </HStack>
              );
              return actionable ? (
                <Button key={member.id} onPress={() => onMemberTap(member)} modifiers={[buttonStyle('plain')]}>
                  {row}
                </Button>
              ) : (
                <VStack key={member.id} alignment="leading">
                  {row}
                </VStack>
              );
            })}
          </Section>
        </SettingsList>
      </SafeAreaView>

      {/* 移除二次确认 */}
      <DangerConfirmSheet
        visible={!!removeTarget}
        title={removeTarget ? t('member.removeTitle', { name: removeTarget.nickname }) : ''}
        message={t('member.removeBody')}
        matchLabel={removeTarget ? t('member.removeMatch', { name: removeTarget.nickname }) : ''}
        matchValue={removeTarget?.nickname ?? ''}
        slideLabel={t('member.removeSlide')}
        onConfirm={async () => {
          if (removeTarget) await removeM.mutateAsync(removeTarget.userId);
        }}
        onClose={() => setRemoveTarget(null)}
      />

      {/* 转让二次确认 */}
      <DangerConfirmSheet
        visible={!!transferTarget}
        title={transferTarget ? t('member.transferTitle', { name: transferTarget.nickname }) : ''}
        message={t('member.transferBody')}
        matchLabel={transferTarget ? t('member.transferMatch', { name: transferTarget.nickname }) : ''}
        matchValue={transferTarget?.nickname ?? ''}
        slideLabel={t('member.transferSlide')}
        onConfirm={async () => {
          if (transferTarget) await transferM.mutateAsync(transferTarget.userId);
        }}
        // 确认框退出后返回家庭页并刷新为普通成员。
        onSuccess={onClose}
        onClose={() => setTransferTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
});
