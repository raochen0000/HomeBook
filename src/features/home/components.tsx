import { useFamilyCurrency } from '@/features/family/currency-context';
/**
 * 首页 UI 组件（@expo/ui/swift-ui 原生 SwiftUI 渲染）。
 * 视觉对齐参考图 + DESIGN.md：浅灰底 + 白卡、分类圆底图标、两段式金额、收支语义色。
 */
import { Button, HStack, Image, Section, Spacer, SwipeActions, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  background,
  contentShape,
  cornerRadius,
  fixedSize,
  font,
  foregroundColor,
  frame,
  labelStyle,
  lineLimit,
  listRowInsets,
  multilineTextAlignment,
  onTapGesture,
  opacity,
  padding,
  shapes,
  tint,
  truncationMode,
  zIndex,
} from '@expo/ui/swift-ui/modifiers';
import type { ComponentProps } from 'react';
import { Dimensions } from 'react-native';

import { ListUserAvatar } from '@/components/list-user-avatar';
import { Radius, Space, Typography, usePalette } from '@/constants/design';
import { t } from '@/i18n';
import { budgetLevel, budgetStage } from '@/lib/budget';
import { signForNet } from '@/lib/format';

// ── 两段式金额：整数主字号 + 小数降一档（DESIGN §8）────────────────────────────
export function AmountText({
  cents,
  sign = '',
  color,
  integerSize,
  decimalSize,
  weight = 'bold',
}: {
  cents: number;
  sign?: '+' | '-' | '';
  color: string;
  integerSize: number;
  decimalSize: number;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
}) {
  const { amountParts } = useFamilyCurrency();
  const p = amountParts(cents, sign);
  if (!p) return <Text modifiers={[font({ size: integerSize, weight }), foregroundColor(color)]}>—</Text>;
  return (
    <HStack spacing={0} alignment="firstTextBaseline">
      <Text modifiers={[font({ size: integerSize, weight }), foregroundColor(color)]}>
        {`${p.sign}${p.currency}${p.integer}`}
      </Text>
      <Text modifiers={[font({ size: decimalSize, weight: 'regular' }), foregroundColor(color)]}>
        {`.${p.decimal}`}
      </Text>
    </HStack>
  );
}

// ── 分类圆角方底图标（圆角比例对齐 iOS App 图标的 squircle ≈ 0.2237×边长）──────────
export function CategoryAvatar({ symbol, color, size = 44 }: { symbol: string; color: string; size?: number }) {
  return (
    <Image
      systemName={symbol as ComponentProps<typeof Image>['systemName']}
      size={Math.round(size * 0.42)}
      color="#FFFFFF"
      modifiers={[frame({ width: size, height: size }), background(color), cornerRadius(Math.round(size * 0.2237))]}
    />
  );
}

// ── 成员头像（色板 / 末字规则与 UserAvatar 一致；行内用纯 SwiftUI，不桥 RN）──

export type AvatarInfo = {
  /** 本地缓存的头像文件路径（file://…）；无则走首字母回退。 */
  uri: string | null;
  /** 昵称；缺省头像时由共用组件取昵称末字。 */
  nickname: string;
};

/** 流水行内头像。实现见 ListUserAvatar：List 内不能用 RNHostView。 */
function MemberAvatar({ info, size = 20 }: { info: AvatarInfo; size?: number }) {
  return <ListUserAvatar uri={info.uri} nickname={info.nickname} size={size} />;
}

/** 记录人（+修改者）头像：靠左层叠，记录人压在上层。 */
function AvatarStack({
  recorder,
  editor,
  size = 20,
}: {
  recorder: AvatarInfo;
  editor: AvatarInfo | null;
  size?: number;
}) {
  const overlap = Math.round(size * 0.42);
  return (
    <HStack spacing={0} alignment="center">
      <HStack spacing={0} modifiers={[zIndex(1)]}>
        <MemberAvatar info={recorder} size={size} />
      </HStack>
      {editor ? (
        <HStack spacing={0} modifiers={[padding({ leading: -overlap })]}>
          <MemberAvatar info={editor} size={size} />
        </HStack>
      ) : null}
    </HStack>
  );
}

// ── 单条流水的数据 ────────────────────────────────────────────────────────────
export type RowData = {
  id: string;
  title: string;
  categoryParent?: string;
  symbol: string;
  iconColor: string;
  amountCents: number;
  sign: '+' | '-';
  amountColor: string;
  /** 备注（第二行最右，溢出省略）。 */
  note: string | null;
  /** 24h 时刻（记账时间；被他人修改后为最新修改时间）。 */
  timeLabel: string;
  /** 记录人头像。 */
  recorder: AvatarInfo;
  /** 修改者头像（仅当被「他人」修改时存在）。 */
  editor: AvatarInfo | null;
};

type ContentInsets = { horizontal?: number; vertical?: number };

function TransactionRow({
  row,
  onPress,
  contentVerticalInset,
  hidden,
}: {
  row: RowData;
  onPress?: (id: string) => void;
  contentVerticalInset: number;
  hidden: boolean;
}) {
  const palette = usePalette();
  return (
    <VStack
      spacing={0}
      // 整行（含留白）可点 → 详情弹窗；编辑/删除走左滑，不在此处。
      modifiers={[
        // 垂直 hug：pageSheet 弹出时 List 会把剩余高度 propose 给可见行，禁止行被撑开。
        fixedSize({ horizontal: false, vertical: true }),
        ...(onPress ? [contentShape(shapes.rectangle()), onTapGesture(() => onPress(row.id))] : []),
      ]}
    >
      <HStack spacing={Space[3]} alignment="center" modifiers={[padding({ vertical: contentVerticalInset })]}>
        <CategoryAvatar symbol={row.symbol} color={row.iconColor} />
        <VStack alignment="leading" spacing={Space[1]} modifiers={[frame({ maxWidth: 9999 })]}>
          {/* 第一行：分类名 + 金额（正常字重） */}
          <HStack spacing={0} alignment="firstTextBaseline">
            {row.categoryParent ? (
              <Text
                modifiers={[font({ size: 17 }), foregroundColor(palette.textSecondary)]}
              >{`${row.categoryParent} / `}</Text>
            ) : null}
            <Text modifiers={[font({ size: 17, weight: 'medium' }), foregroundColor(palette.textPrimary)]}>
              {row.title}
            </Text>
            <Spacer />
            {hidden ? (
              <Text modifiers={[font({ size: 17 }), foregroundColor(row.amountColor)]}>****</Text>
            ) : (
              <AmountText
                cents={row.amountCents}
                sign={row.sign}
                color={row.amountColor}
                integerSize={17}
                decimalSize={13}
                weight="regular"
              />
            )}
          </HStack>
          {/* 第二行：记录人/修改者头像 + 时间（左）｜备注（最右，溢出省略隐藏） */}
          <HStack spacing={Space[2]} alignment="center" modifiers={[frame({ maxWidth: 9999 })]}>
            <AvatarStack recorder={row.recorder} editor={row.editor} />
            <Text modifiers={[font({ size: 12 }), foregroundColor(palette.textSecondary)]}>{row.timeLabel}</Text>
            {row.note ? (
              <Text
                modifiers={[
                  font({ size: 12 }),
                  foregroundColor(palette.textTertiary),
                  lineLimit(1),
                  truncationMode('tail'),
                  frame({ maxWidth: 9999, alignment: 'trailing' }),
                ]}
              >
                {row.note}
              </Text>
            ) : (
              <Spacer />
            )}
          </HStack>
        </VStack>
      </HStack>
    </VStack>
  );
}

/** 指定页面边距后的分组标题宽度，用于对齐「今天 / 合计」这一行的左右文字。 */
function contentWidth(horizontalInset: number) {
  return Dimensions.get('window').width - horizontalInset * 2;
}

/** 当日净额颜色：正数沿用收入绿、负数沿用支出红、零为中性。 */
function netColor(cents: number, palette: ReturnType<typeof usePalette>) {
  if (cents > 0) return palette.income;
  if (cents < 0) return palette.expense;
  return palette.textPrimary;
}

// ── 按日分组：原生 List Section（insetGrouped 灰底白卡）+ 行内左滑「编辑/删除」 ──────
// 用作 <List> 的直接子节点；当日合计按红/绿语义着色。
export function DayGroup({
  label,
  totalCents,
  rows,
  onRowPress,
  onEdit,
  onDelete,
  hidden = false,
  headerHorizontalInset = Space[4],
  rowInsets = { horizontal: Space[4], vertical: Space[3] },
}: {
  label: string;
  totalCents: number;
  rows: RowData[];
  onRowPress?: (id: string) => void;
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
  hidden?: boolean;
  /** 日期标题与当日合计相对页面边缘的距离。 */
  headerHorizontalInset?: number;
  /** 流水内容相对分组卡片边缘的内边距。 */
  rowInsets?: ContentInsets;
}) {
  const { formatAmount } = useFamilyCurrency();
  const palette = usePalette();
  // 定宽 = 屏宽 − 页边距：header 在系统默认缩进的可用区内居中，溢出对称，
  // 从而左右边缘与上方 Hero 卡 / 分组白卡对齐（系统 header 缩进不可直接清零）。
  const header = (
    <HStack spacing={0} modifiers={[frame({ width: contentWidth(headerHorizontalInset) })]}>
      <Text modifiers={[font({ size: 13 }), foregroundColor(palette.textSecondary)]}>{label}</Text>
      <Spacer />
      <Text modifiers={[font({ size: 13, weight: 'bold' }), foregroundColor(netColor(totalCents, palette))]}>
        {hidden ? '****' : formatAmount(totalCents, signForNet(totalCents))}
      </Text>
    </HStack>
  );
  return (
    // 每行显式设置四边 inset：左右与 Hero / 横幅对齐，上下保留舒展的行距。
    <Section header={header} modifiers={[listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 })]}>
      {rows.map((row) => (
        <SwipeActions
          key={row.id}
          modifiers={[
            // listRowInsets 会同时重设四边；显式保留上下呼吸感，横向与 Hero / 横幅一致。
            listRowInsets({
              top: Space[4],
              bottom: Space[4],
              leading: rowInsets.horizontal ?? 0,
              trailing: rowInsets.horizontal ?? 0,
            }),
            fixedSize({ horizontal: false, vertical: true }),
          ]}
        >
          <TransactionRow
            row={row}
            onPress={onRowPress}
            contentVerticalInset={rowInsets.vertical ?? 0}
            hidden={hidden}
          />
          {/* allowsFullSwipe=false：滑到底也不自动触发首个动作（否则误触「编辑」）。
              删除按钮不用 role="destructive"（那会让 SwiftUI 在点击时直接把行收起，取消后不复原）；
              改用红色 tint，真正的二次确认与危险色交给 RN Alert。 */}
          <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
            <Button
              systemImage="square.and.pencil"
              label={t('common.edit')}
              onPress={() => onEdit?.(row.id)}
              modifiers={[tint(palette.info), labelStyle('iconOnly')]}
            />
            <Button
              systemImage="trash"
              label={t('common.delete')}
              onPress={() => onDelete?.(row.id)}
              modifiers={[tint(palette.danger), labelStyle('iconOnly')]}
            />
          </SwipeActions.Actions>
        </SwipeActions>
      ))}
    </Section>
  );
}

// ── 本月脉搏卡（预算口径为主，超支预警内联；无预算降级为现金流摘要，DESIGN §5.9）──
/** 金额行固定行高（对齐 DESIGN Typography，避免显/隐切换时行盒高度变化）。 */
function amountLineHeight(integerSize: number): number {
  if (integerSize >= 34) return Typography.largeTitle.lineHeight;
  if (integerSize >= 22) return Typography.title1.lineHeight;
  return Typography.amountRow.lineHeight;
}

/**
 * 金额：隐藏时用透明真实 AmountText 撑开行盒，遮罩层叠在上方；外层 HStack+Spacer 保证左对齐。
 */
function MaskOrAmount({
  cents,
  sign,
  color,
  integerSize,
  decimalSize,
  weight = 'bold',
  hidden,
}: {
  cents: number;
  sign?: '+' | '-' | '';
  color: string;
  integerSize: number;
  decimalSize: number;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  hidden: boolean;
}) {
  const { symbol } = useFamilyCurrency();
  const boxHeight = amountLineHeight(integerSize);
  return (
    <HStack spacing={0} modifiers={[frame({ height: boxHeight })]}>
      <ZStack alignment="topLeading">
        <HStack spacing={0} modifiers={[opacity(hidden ? 0 : 1)]}>
          <AmountText
            cents={cents}
            sign={sign}
            color={color}
            integerSize={integerSize}
            decimalSize={decimalSize}
            weight={weight}
          />
        </HStack>
        {hidden ? (
          <HStack spacing={0} alignment="firstTextBaseline">
            <Text
              modifiers={[font({ size: integerSize, weight }), foregroundColor(color)]}
            >{`${sign ?? ''}${symbol}••••`}</Text>
            <Text modifiers={[font({ size: decimalSize, weight: 'regular' }), foregroundColor(color)]}>.••</Text>
          </HStack>
        ) : null}
      </ZStack>
      <Spacer />
    </HStack>
  );
}

/** 进度条下方「已用 / 距月底」副文案：固定占位行高。 */
function ProgressCaption({
  hidden,
  usedCents,
  totalCents,
  daysLeft,
}: {
  hidden: boolean;
  usedCents: number;
  totalCents: number;
  daysLeft: number;
}) {
  const { formatAmount, symbol } = useFamilyCurrency();
  const palette = usePalette();
  const lineHeight = Typography.footnote.lineHeight;
  const visible = t('home.usedCaption', {
    used: formatAmount(usedCents, ''),
    total: formatAmount(totalCents, ''),
    days: daysLeft,
  });
  const masked = t('home.usedCaptionMasked', { days: daysLeft, symbol });
  const caption = hidden ? masked : visible;
  const textMods = [font({ size: 12 }), foregroundColor(palette.textSecondary), lineLimit(1), truncationMode('tail')];
  return (
    <HStack spacing={0} modifiers={[frame({ height: lineHeight }), frame({ maxWidth: 9999 })]}>
      <ZStack alignment="topLeading">
        <Text modifiers={[...textMods, opacity(0)]}>{caption}</Text>
        <Text modifiers={textMods}>{caption}</Text>
      </ZStack>
      <Spacer />
    </HStack>
  );
}

/** 进度条 4 档颜色（绿→蓝→黄→红）：充裕 绿 / 正常 蓝 / 预警 黄 / 超支 红。 */
function budgetBarColor(stage: 'safe' | 'normal' | 'warning' | 'danger', palette: ReturnType<typeof usePalette>) {
  switch (stage) {
    case 'danger':
      return palette.danger; // 红：超支
    case 'warning':
      return palette.warning; // 黄：≥80%
    case 'normal':
      return palette.info; // 蓝：50%~80%
    default:
      return palette.success; // 绿：<50%（已用占比低 = 充裕）
  }
}

/**
 * 进度条（@expo/ui SwiftUI 无现成可控变色进度件，用定宽轨道 + 比例填充自绘）。
 * 轨道宽 = 屏宽 − 页面边距 − Hero 卡内边距；两者由首页入口统一传入。
 */
function ProgressBar({
  frac,
  color,
  track,
  contentHorizontalInset,
  pageHorizontalInset,
}: {
  frac: number;
  color: string;
  track: string;
  contentHorizontalInset: number;
  pageHorizontalInset: number;
}) {
  const trackW = Dimensions.get('window').width - pageHorizontalInset * 2 - contentHorizontalInset * 2;
  const fillW = Math.round(Math.max(0, Math.min(1, frac)) * trackW);
  return (
    <ZStack
      alignment="leading"
      modifiers={[
        // frame 默认 center；ZStack 只有一个子视图时固有宽=填充宽，必须在 frame 上 leading，否则蓝条居中。
        frame({ width: trackW, height: 8, alignment: 'leading' }),
        background(track),
        cornerRadius(Radius.full),
      ]}
    >
      <HStack
        spacing={0}
        modifiers={[frame({ width: fillW, height: 8 }), background(color), cornerRadius(Radius.full)]}
      >
        <Spacer />
      </HStack>
    </ZStack>
  );
}

/**
 * 本月脉搏卡：整卡可点 → 全屏月度总结（PRD §11）。锁本月、无时间切换。
 * - 已设预算：预算口径主体（剩余可支配 / 进度条 / 已用·距月底）+ 现金流结余行；
 *   80%/超支由进度条变色 + 主数字翻转内联表达（不再用独立顶部红条，DESIGN §5.8）。
 * - 未设预算：降级为现金流摘要（结余 + 支出/收入）+「设置预算」引导（户主可点）。
 */
export function PulseCardSkeleton({
  contentInsets = { horizontal: Space[4], vertical: Space[4] },
  message,
}: {
  contentInsets?: ContentInsets;
  message?: string;
}) {
  const palette = usePalette();
  const status = message ?? t('common.loading');

  return (
    <VStack
      alignment="leading"
      spacing={Space[2]}
      modifiers={[
        listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 }),
        padding({ horizontal: contentInsets.horizontal, vertical: contentInsets.vertical }),
      ]}
    >
      <Text modifiers={[font({ size: 15 }), foregroundColor(palette.textSecondary)]}>{t('home.overview')}</Text>
      <Text modifiers={[font({ size: 22, weight: 'bold' }), foregroundColor(palette.textTertiary)]}>{status}</Text>
    </VStack>
  );
}

export function PulseCard({
  hasBudget,
  totalCents,
  usedCents,
  balanceCents,
  expenseCents,
  incomeCents,
  daysLeft,
  isOwner,
  hidden,
  onToggleHidden,
  onPress,
  onSetBudget,
  showBudgetPrompt = true,
  contentInsets = { horizontal: Space[4], vertical: Space[4] },
  pageHorizontalInset = Space[4],
}: {
  hasBudget: boolean;
  totalCents: number;
  usedCents: number;
  balanceCents: number;
  expenseCents: number;
  incomeCents: number;
  daysLeft: number;
  isOwner: boolean;
  hidden: boolean;
  onToggleHidden: () => void;
  onPress: () => void;
  onSetBudget: () => void;
  /** 本月还没有记账时先不引导设置预算。 */
  showBudgetPrompt?: boolean;
  /** Hero 内容相对卡片边缘的内边距。 */
  contentInsets?: ContentInsets;
  /** Hero 卡片相对页面边缘的距离，用于计算进度条宽度。 */
  pageHorizontalInset?: number;
}) {
  const palette = usePalette();

  // 卡头：标题 + 眼睛（左）/「总结 ›」入口（右，仅此处可点开总结）。
  const header = (label: string) => (
    <HStack alignment="center" spacing={Space[2]}>
      <Text modifiers={[font({ size: 15 }), foregroundColor(palette.textSecondary)]}>{label}</Text>
      <Image
        systemName={hidden ? 'eye.slash' : 'eye'}
        size={15}
        color={palette.textSecondary}
        modifiers={[
          frame({ width: 22, height: 22 }),
          padding({ horizontal: Space[1], vertical: Space[1] }),
          onTapGesture(() => onToggleHidden()),
        ]}
      />
      <Spacer />
      <HStack
        alignment="center"
        spacing={Space[1]}
        modifiers={[padding({ vertical: Space[1] }), contentShape(shapes.rectangle()), onTapGesture(() => onPress())]}
      >
        <Text modifiers={[font({ size: 13 }), foregroundColor(palette.textTertiary)]}>{t('home.summary')}</Text>
        <Image systemName="chevron.right" size={11} color={palette.textTertiary} />
      </HStack>
    </HStack>
  );

  const cardModifiers = [
    listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 }),
    padding({ horizontal: contentInsets.horizontal, vertical: contentInsets.vertical }),
  ];

  // ── 未设预算：现金流摘要降级态 ──
  if (!hasBudget) {
    return (
      <VStack alignment="leading" spacing={Space[2]} modifiers={cardModifiers}>
        {header(t('home.monthBalance'))}
        <MaskOrAmount
          cents={balanceCents}
          sign={signForNet(balanceCents)}
          color={palette.textPrimary}
          integerSize={34}
          decimalSize={17}
          weight="bold"
          hidden={hidden}
        />
        <HStack spacing={Space[8]} modifiers={[padding({ top: Space[2] })]}>
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 13 }), foregroundColor(palette.textSecondary)]}>{t('record.expense')}</Text>
            <MaskOrAmount
              cents={expenseCents}
              color={palette.expense}
              integerSize={22}
              decimalSize={13}
              weight="bold"
              hidden={hidden}
            />
          </VStack>
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 13 }), foregroundColor(palette.textSecondary)]}>{t('record.income')}</Text>
            <MaskOrAmount
              cents={incomeCents}
              color={palette.income}
              integerSize={22}
              decimalSize={13}
              weight="bold"
              hidden={hidden}
            />
          </VStack>
        </HStack>
        {/* 设置预算引导：本月已有记账但未设预算时才出现。户主可点；普通成员只读。 */}
        {showBudgetPrompt ? (
          <HStack
            alignment="center"
            spacing={Space[1]}
            modifiers={[
              padding({ top: Space[2] }),
              ...(isOwner ? [contentShape(shapes.rectangle()), onTapGesture(() => onSetBudget())] : []),
            ]}
          >
            <Image systemName={isOwner ? 'plus.circle' : 'lock'} size={13} color={palette.textTertiary} />
            <Text modifiers={[font({ size: 13 }), foregroundColor(palette.textTertiary)]}>
              {isOwner ? t('home.setBudgetCta') : t('home.waitOwnerBudget')}
            </Text>
            <Spacer />
            {isOwner ? <Image systemName="chevron.right" size={11} color={palette.textTertiary} /> : null}
          </HStack>
        ) : null}
      </VStack>
    );
  }

  // ── 已设预算：预算口径主体 ──
  const pct = totalCents > 0 ? Math.round((usedCents / totalCents) * 100) : 0;
  const level = budgetLevel(pct);
  const remaining = totalCents - usedCents;
  const over = level === 'danger';
  const barColor = budgetBarColor(budgetStage(pct), palette);

  return (
    <VStack alignment="leading" spacing={Space[2]} modifiers={cardModifiers}>
      {header(over ? t('home.monthOver') : t('home.monthAvailable'))}
      <MaskOrAmount
        cents={over ? -remaining : remaining}
        sign=""
        color={over ? palette.danger : palette.textPrimary}
        integerSize={34}
        decimalSize={17}
        weight="bold"
        hidden={hidden}
      />
      <VStack alignment="leading" spacing={Space[1]} modifiers={[padding({ top: Space[1] })]}>
        <ProgressBar
          frac={pct / 100}
          color={barColor}
          track={palette.base}
          contentHorizontalInset={contentInsets.horizontal ?? 0}
          pageHorizontalInset={pageHorizontalInset}
        />
        <ProgressCaption hidden={hidden} usedCents={usedCents} totalCents={totalCents} daysLeft={daysLeft} />
      </VStack>
      {/* 分隔线 + 现金流结余行（对账口径，无环比） */}
      <HStack spacing={0} modifiers={[padding({ top: Space[2] })]}>
        <HStack
          spacing={0}
          modifiers={[frame({ height: 0.5 }), frame({ maxWidth: 9999 }), background(palette.separator)]}
        >
          <Spacer />
        </HStack>
      </HStack>
      <HStack
        spacing={0}
        alignment="center"
        modifiers={[
          padding({ top: Space[1] }),
          frame({ height: Typography.amountRow.lineHeight, alignment: 'center' }),
        ]}
      >
        <Text modifiers={[font({ size: 14 }), foregroundColor(palette.textSecondary)]}>{t('home.monthBalance')}</Text>
        <Spacer />
        <MaskOrAmount
          cents={balanceCents}
          sign={signForNet(balanceCents)}
          color={palette.textPrimary}
          integerSize={17}
          decimalSize={13}
          weight="semibold"
          hidden={hidden}
        />
      </HStack>
    </VStack>
  );
}

// ── 列表到底提示：居中浅灰文案，置于流水列表末尾，表示「没有更多了」。──
export function EndOfListHint({ text }: { text?: string }) {
  const palette = usePalette();
  return (
    <HStack spacing={0} modifiers={[padding({ vertical: Space[2] })]}>
      <Spacer />
      <Text modifiers={[font({ size: 13 }), foregroundColor(palette.textTertiary)]}>{text ?? t('common.noMore')}</Text>
      <Spacer />
    </HStack>
  );
}

// ── 家庭动态提示条（日历图标 + 两行文案）。可点时右侧带箭头并跳转；可关时右侧带「X」。──
export function InsightBanner({
  title,
  subtitle,
  onPress,
  onDismiss,
  contentInsets = { horizontal: Space[4], vertical: Space[4] },
}: {
  title: string;
  subtitle: string;
  onPress?: () => void;
  onDismiss?: () => void;
  /** 横幅内容相对卡片边缘的内边距；与 Hero 保持一致。 */
  contentInsets?: ContentInsets;
}) {
  const palette = usePalette();
  const contentMods = [
    frame({ maxWidth: 9999 }),
    ...(onPress ? [contentShape(shapes.rectangle()), onTapGesture(() => onPress())] : []),
  ];
  return (
    <HStack
      spacing={Space[3]}
      alignment="center"
      modifiers={[
        listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 }),
        padding({ horizontal: contentInsets.horizontal, vertical: contentInsets.vertical }),
      ]}
    >
      <HStack spacing={Space[3]} alignment="center" modifiers={contentMods}>
        <Image systemName="calendar" size={28} color={palette.textSecondary} />
        <VStack alignment="leading" spacing={2} modifiers={[frame({ maxWidth: 9999, alignment: 'leading' })]}>
          <Text
            modifiers={[
              font({ size: 15, weight: 'medium' }),
              foregroundColor(palette.textPrimary),
              multilineTextAlignment('leading'),
              lineLimit(2),
              truncationMode('tail'),
            ]}
          >
            {title}
          </Text>
          <Text
            modifiers={[
              font({ size: 11 }),
              foregroundColor(palette.textSecondary),
              multilineTextAlignment('leading'),
              lineLimit(2),
              truncationMode('tail'),
            ]}
          >
            {subtitle}
          </Text>
        </VStack>
        <Spacer />
        {onPress ? <Image systemName="chevron.right" size={13} color={palette.textTertiary} /> : null}
      </HStack>
      {onDismiss ? (
        <Image
          systemName="xmark.circle.fill"
          size={18}
          color={palette.textTertiary}
          modifiers={[
            padding({ leading: Space[1], vertical: Space[1] }),
            contentShape(shapes.rectangle()),
            onTapGesture(() => onDismiss()),
          ]}
        />
      ) : null}
    </HStack>
  );
}
