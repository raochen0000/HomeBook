/**
 * 首次记账庆祝（PRD §4.3 S1）：居中弹窗，半透明遮罩 + 🎉 + 文案，用户手动关闭。
 * 在记账面板「关闭之后」由父层展示（不叠在面板之上），见 app/index.tsx 的 onDismiss 接线。
 * 视觉中性（DESIGN v0.5.0 去礼花的彩色装饰，仅保留一个 emoji 点缀）。
 */
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { t } from '@/i18n';
import { FixedColors, Radius, Space, usePalette } from '@/constants/design';

export function FirstRecordCelebration({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const palette = usePalette();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.scrim}>
        <View style={[styles.card, { backgroundColor: palette.elevated, borderColor: palette.separator }]}>
          <Text style={styles.emoji}>🎉</Text>
          <Text style={[styles.title, { color: palette.textPrimary }]}>{t('home.firstTitle')}</Text>
          <Text style={[styles.sub, { color: palette.textSecondary }]}>{t('home.firstBody')}</Text>
          <Pressable
            onPress={onClose}
            style={({ pressed }) => [
              styles.btn,
              { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
            ]}
          >
            <Text style={[styles.btnText, { color: palette.primaryButton.fg }]}>{t('common.ok')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Space[8],
    backgroundColor: FixedColors.dialogScrim,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: Space[6],
    paddingHorizontal: Space[5],
    alignItems: 'center',
    gap: Space[3],
  },
  emoji: { fontSize: 48 },
  title: { fontSize: 20, fontWeight: '700', textAlign: 'center' },
  sub: { fontSize: 14, textAlign: 'center', lineHeight: 21 },
  btn: {
    marginTop: Space[3],
    height: 46,
    alignSelf: 'stretch',
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: { fontSize: 16, fontWeight: '600' },
});
