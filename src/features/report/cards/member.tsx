import { SymbolView } from 'expo-symbols';
import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ThemedText } from '@/components/themed-text';
import { UserAvatar } from '@/components/user-avatar';
import { Radius, Space, usePalette } from '@/constants/design';
import { ReportCardHeader, ReportPreviewCard } from '@/features/report/presentation';
import { t } from '@/i18n';
import type { Member } from './types';

export function MonthlyMemberCard({
  header,
  members,
  maxCount,
  periodText = t('dates.thisMonth'),
  palette,
  hidden,
  onOpen,
}: {
  header?: ReactNode;
  members: Member[];
  maxCount: number;
  periodText?: string;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpen: () => void;
}) {
  return (
    <ReportPreviewCard onPress={onOpen} style={[styles.card, { backgroundColor: palette.card }]}>
      {header ?? <ReportCardHeader title={t('report.memberAnalysis')} />}
      {members.length === 0 ? (
        <View style={styles.emptyBox}>
          <SymbolView name="person.2" tintColor={palette.textTertiary} size={34} />
          <ThemedText style={{ color: palette.textSecondary }}>
            {t('report.noMemberRecords', { period: periodText })}
          </ThemedText>
        </View>
      ) : (
        <View style={styles.memberList}>
          {members.map((member) => (
            <View
              key={member.id}
              style={styles.memberRow}
              accessible
              accessibilityLabel={`${member.name}，${t('report.countWithUnit', { count: hidden ? '****' : member.count })}`}
            >
              <UserAvatar avatarUrl={member.avatarUrl} nickname={member.avatarName} size={32} />
              <View style={styles.memberBarWrap}>
                <View style={[styles.memberBarTrack, { backgroundColor: palette.base }]}>
                  <View
                    style={[
                      styles.memberBarFill,
                      { backgroundColor: palette.accent, width: `${(member.count / maxCount) * 100}%` },
                    ]}
                  />
                </View>
              </View>
              <ThemedText style={[styles.memberCount, { color: palette.textPrimary }]} numberOfLines={1}>
                {hidden ? '****' : member.count}
              </ThemedText>
            </View>
          ))}
        </View>
      )}
    </ReportPreviewCard>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4] },
  emptyBox: { alignItems: 'center', justifyContent: 'center', gap: Space[2], paddingVertical: Space[6] },
  memberList: { gap: Space[3] },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  memberBarWrap: { flex: 1 },
  memberBarTrack: { height: 10, borderRadius: Radius.full, overflow: 'hidden' },
  memberBarFill: { height: '100%', borderRadius: Radius.full },
  memberCount: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'right' },
});
