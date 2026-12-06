/**
 * 登录页（流程 1）：邮箱密码 + Apple，登录即注册、无独立注册页。
 * 作为 `/login` 路由全屏渲染（无 session 时由 Stack.Protected 落到本页），
 * 登录成功后随 session 变化切回已登录栈（见 _layout.tsx）。
 *
 * 设计取舍（2026-06-26 与用户确认）：纯品牌头无插画；忘记密码先占位（toast）；
 * 用户协议 / 隐私政策复用 settings/legal-sheet（与「关于 HomeBook」同一信源）。
 * 走设计令牌、适配 Light/Night。
 *
 * 协议勾选（2026-07-17 改）：默认不勾选，且是硬闸门——未勾选时全部登录入口（邮箱 / Apple）
 * 均被 ensureAgreed 拦下并 toast 提示。原为默认勾选且仅告知，
 * 不符合《个人信息保护法》明示同意与工信部对「默认勾选隐私政策」的认定。
 */
import { BottomSheet, Group, Host, RNHostView } from '@expo/ui/swift-ui';
import {
  interactiveDismissDisabled,
  presentationBackground,
  presentationDragIndicator,
} from '@expo/ui/swift-ui/modifiers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AppleAuthenticationButton,
  AppleAuthenticationButtonStyle,
  AppleAuthenticationButtonType,
} from 'expo-apple-authentication';
import { Image } from 'expo-image';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { SwiftUIPrimaryButton } from '@/components/swift-ui-primary-button';
import { PasswordVisibilityButton, SwiftUITextField } from '@/components/swift-ui-text-field';
import { toast } from '@/components/toast';
import { palettes, Radius, Space, usePalette } from '@/constants/design';
import { t, useLocalePreference } from '@/i18n';
import { isAppleAuthAvailable, resendSignUpConfirmation, signInWithApple, signInWithEmail } from '@/lib/auth';
import { EMAIL_CHANGE_RESEND_SECONDS, emailSendRetryAfterSeconds } from '@/lib/email-auth-flow';

import { isSaveAttemptTimeout, SAVE_NETWORK_TIMEOUT_MS, withDeadline } from '@/features/record/save-attempt';
import { LegalSheet, type LegalKind } from '@/features/settings/legal-sheet';

import { ForgotPasswordSheet } from './forgot-password-sheet';

/** 底部内容区的最小高度。 */
const LOGIN_PANEL_MIN_HEIGHT = 382;

/**
 * 插画区高度的回退值：仅用于卡片高度测出来之前的首帧（见 artHeight）。
 * 实际高度是按卡片顶边算的，不要指望改这里能挪动插画。
 */
const ART_HEIGHT_FALLBACK = 360;
/** 插画底边压进卡片的重叠量，保证渐隐收尾被卡片圆角盖住、不留缝。 */
const ART_CARD_OVERLAP = 10;
/**
 * 插画底部渐隐带高度（仅深色模式）。login-background.png 是索引色、无 alpha，
 * 是一块实心矩形，底边会硬切在插画区底部；这里用纯 alpha 蒙版
 * background-fade.png（smoothstep 0→1）染成 palette.base 盖住底部，让插画溶进页面。
 * 蒙版在插画区底部恰好完全不透明，故那条实心底边被彻底盖掉。
 *
 * 渐隐带底部永远贴着插画区底部（否则硬边会重新露出来），所以只有「长度」可调：
 * 调小 → 化得更晚、更贴卡片；调大 → 提前化完、和卡片之间空出一段纯黑。
 */
const ART_FADE_HEIGHT = 95;
/**
 * 插画整幅亮度只落在 215–254（29 色索引图，26 色挤在 234–254），本质是「一张纸」，
 * 形体全靠极细微的明暗差撑起来——放在浅色页面上才读得出来。
 *
 * 浅色：插画底色 ≈#F4F3F6 与 light base #F2F1F5 几乎同色，0.72 叠上去毫无痕迹，
 *       底边那 1.4 级色差看不见，故浅色不需要渐隐带（挂上反而会把房子下半身一起化掉）。
 * 深色：base 是纯黑，同样的 0.72 会算出 155–183 的亮板 —— 割裂感的来源。
 *       但压暗只能减眩光、消不掉「平板感」（任何 opacity 都只是等比缩放这 215–254），
 *       真正解决靠渐隐带。0.3 是平衡点：再低房子就糊没了。
 */
const ART_OPACITY_LIGHT = 0.72;
const ART_OPACITY_DARK = 0.3;

type RememberedLogin = { rememberMe: boolean; email?: string };

const REMEMBER_LOGIN_KEY = '@homebook/auth/remember-login-v1';

function parseRememberedLogin(raw: string | null): RememberedLogin | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<RememberedLogin>;
    return {
      rememberMe: data.rememberMe !== false,
      email: typeof data.email === 'string' ? data.email : undefined,
    };
  } catch {
    return null;
  }
}

export function LoginScreen() {
  const palette = usePalette();
  useLocalePreference();
  const isDark = useColorScheme() === 'dark';
  const { height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [emailInput, setEmailInput] = useState('');
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [appleSheetOpen, setAppleSheetOpen] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [legal, setLegal] = useState<LegalKind | null>(null);

  useEffect(() => {
    isAppleAuthAvailable().then(setAppleAvailable);
  }, []);

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(REMEMBER_LOGIN_KEY).then((raw) => {
      if (!alive) return;
      const remembered = parseRememberedLogin(raw);
      if (!remembered) return;
      setRememberMe(remembered.rememberMe);
      if (!remembered.rememberMe) return;
      if (remembered.email) setEmailInput(remembered.email);
    });
    return () => {
      alive = false;
    };
  }, []);

  const persistRememberChoice = useCallback(
    async (nextRememberMe: boolean, payload?: Omit<RememberedLogin, 'rememberMe'>) => {
      const next: RememberedLogin = { rememberMe: nextRememberMe };
      if (nextRememberMe && payload?.email) next.email = payload.email.trim().toLowerCase();
      await AsyncStorage.setItem(REMEMBER_LOGIN_KEY, JSON.stringify(next)).catch(() => {});
    },
    [],
  );

  const handleRememberChange = useCallback(
    (next: boolean) => {
      setRememberMe(next);
      void persistRememberChoice(next);
    },
    [persistRememberChoice],
  );

  // 协议闸门：未勾选时拦截所有登录入口并提示。返回 false 表示调用方应中止。
  const ensureAgreed = useCallback(() => {
    if (agreed) return true;
    toast.warning(t('auth.agreePrefix'));
    return false;
  }, [agreed]);

  /**
   * 插画区高度跟着登录卡片走，而不是钉死一个「距屏顶」的常数。
   *
   * 卡片是 flex-end 贴底的，所以它静止时的顶边只由屏高、底部安全区、卡片自身高度决定：
   * 卡片顶边 = screenHeight - insets.bottom - panelHeight。而插画/渐隐是绝对定位、从屏顶起算，
   * 两套坐标系会随屏高线性漂移——6.7" 机型上标题正好掉进渐隐带里。让插画底边跟到卡片上即可对齐。
   *
   * 只测卡片「高度」、不测它的 y：键盘弹出时 KeyboardAvoidingView 会改变 y，
   * 那样插画会跟着键盘缩放抖动；高度不受键盘影响，故取到的始终是静止位置。
   */
  const artHeight =
    panelHeight == null ? ART_HEIGHT_FALLBACK : screenHeight - insets.bottom - panelHeight + ART_CARD_OVERLAP;

  const handleApple = async () => {
    setBusy(true);
    try {
      await signInWithApple();
    } catch (e) {
      toast.error((e as Error).message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <Image
        source={require('@/assets/images/login/login-background.png')}
        style={[styles.backgroundArt, { height: artHeight, opacity: isDark ? ART_OPACITY_DARK : ART_OPACITY_LIGHT }]}
        contentFit="cover"
        pointerEvents="none"
      />
      {/* 渐隐带盖在插画之上、内容之下：只化开底边，不会连带压暗品牌文字。 */}
      {isDark ? (
        <Image
          source={require('@/assets/images/login/background-fade.png')}
          style={[styles.backgroundFade, { top: artHeight - ART_FADE_HEIGHT }]}
          tintColor={palette.base}
          contentFit="fill"
          pointerEvents="none"
        />
      ) : null}
      <SafeAreaView style={styles.flex}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.content}>
            {/* 品牌头 */}
            <View style={styles.brand}>
              <Image source={require('@/assets/images/icon.png')} style={styles.logo} contentFit="contain" />
              <Text style={[styles.logoText, { color: palette.textPrimary }]}>{t('appName')}</Text>
              <Text style={[styles.tagline, { color: palette.textSecondary }]}>{t('auth.tagline')}</Text>
            </View>

            <View
              onLayout={(e) => setPanelHeight(e.nativeEvent.layout.height)}
              style={[
                styles.loginPanel,
                {
                  backgroundColor: palette.card,
                  shadowColor: palette.shadow,
                },
              ]}
            >
              <View style={styles.formArea}>
                <EmailForm
                  palette={palette}
                  busy={busy}
                  rememberMe={rememberMe}
                  setRememberMe={handleRememberChange}
                  email={emailInput}
                  setEmail={setEmailInput}
                  setBusy={setBusy}
                  ensureAgreed={ensureAgreed}
                  onRememberLogin={(payload) => void persistRememberChoice(rememberMe, payload)}
                  onForgot={() => setForgotOpen(true)}
                />
              </View>

              {/* 其它方式登录 */}
              <View style={styles.others}>
                <View style={styles.dividerRow}>
                  <View style={[styles.dividerLine, { backgroundColor: palette.separator }]} />
                  <Text style={[styles.dividerText, { color: palette.textHint }]}>{t('auth.otherWays')}</Text>
                  <View style={[styles.dividerLine, { backgroundColor: palette.separator }]} />
                </View>

                {appleAvailable ? (
                  <AppleLoginEntry
                    palette={palette}
                    label={t('auth.appleLogin')}
                    disabled={busy}
                    onPress={() => {
                      if (!ensureAgreed()) return;
                      Keyboard.dismiss();
                      setAppleSheetOpen(true);
                    }}
                  />
                ) : null}
              </View>

              {/* 协议：未勾选时拦截全部登录入口，点击时 toast 提示 */}
              <View style={styles.agreeRow}>
                <Pressable hitSlop={6} onPress={() => setAgreed((v) => !v)}>
                  <SymbolView
                    name={agreed ? 'checkmark.circle.fill' : 'circle'}
                    tintColor={agreed ? palette.accent : palette.iconMuted}
                    size={16}
                  />
                </Pressable>
                <Text style={[styles.agreeText, { color: palette.textHint }]}>
                  {t('auth.agreeLead')}
                  <Text style={{ color: palette.accent }} onPress={() => setLegal('terms')}>
                    {t('auth.termsLink')}
                  </Text>
                  {t('auth.and')}
                  <Text style={{ color: palette.accent }} onPress={() => setLegal('privacy')}>
                    {t('auth.privacyLink')}
                  </Text>
                </Text>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      <AppleLoginSheet
        visible={appleSheetOpen}
        palette={palette}
        busy={busy}
        onClose={() => setAppleSheetOpen(false)}
        onContinue={async () => {
          await handleApple();
          setAppleSheetOpen(false);
        }}
      />
      <ForgotPasswordSheet visible={forgotOpen} initialEmail={emailInput} onClose={() => setForgotOpen(false)} />
      <LegalSheet kind={legal} onClose={() => setLegal(null)} />
    </View>
  );
}

type FormProps = {
  palette: ReturnType<typeof usePalette>;
  busy: boolean;
  rememberMe: boolean;
  setRememberMe: (b: boolean) => void;
  setBusy: (b: boolean) => void;
  /** 协议未勾选时返回 false（并已提示），调用方须中止。 */
  ensureAgreed: () => boolean;
  onRememberLogin: (payload: Omit<RememberedLogin, 'rememberMe'>) => void;
};

// ── 邮箱密码表单 ──────────────────────────────────────────────────────────────
function EmailForm({
  palette,
  busy,
  rememberMe,
  setRememberMe,
  setBusy,
  ensureAgreed,
  onRememberLogin,
  email,
  setEmail,
  onForgot,
}: FormProps & { email: string; setEmail: (value: string) => void; onForgot: () => void }) {
  useLocalePreference();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [confirmationRequired, setConfirmationRequired] = useState(false);
  const [confirmationCooldown, setConfirmationCooldown] = useState(0);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  // 按钮只看「有没有填写」，不按最短长度点亮，避免从禁用态读出密码规则。
  const canLogin = emailValid && password.length > 0 && !busy;
  const canResendConfirmation = emailValid && confirmationCooldown === 0 && !busy;

  useEffect(() => {
    if (confirmationCooldown === 0) return;
    const timer = setTimeout(() => setConfirmationCooldown((seconds) => Math.max(0, seconds - 1)), 1_000);
    return () => clearTimeout(timer);
  }, [confirmationCooldown]);

  const onLogin = async () => {
    if (!ensureAgreed()) return;
    if (busy) return;
    if (!emailValid) {
      toast.error(t('auth.invalidEmail'));
      return;
    }
    // 过短时不要说明最少几位，和凭据错误使用同一句。
    if (password.length < 6) {
      toast.error(t('auth.emailOrPasswordWrong'));
      return;
    }
    setBusy(true);
    try {
      // 弱网时登录请求可能一直不返回。8 秒后结束按钮等待并提示重试；请求本身不取消，随后成功仍会进入登录态。
      const result = await withDeadline(signInWithEmail(email, password), SAVE_NETWORK_TIMEOUT_MS);
      if (result !== 'signed-in') {
        setConfirmationRequired(true);
        if (result === 'sign-up-confirmation-required') {
          setConfirmationCooldown(EMAIL_CHANGE_RESEND_SECONDS);
        }
        toast[result === 'sign-up-confirmation-required' ? 'success' : 'warning'](
          t(result === 'sign-up-confirmation-required' ? 'auth.confirmEmail' : 'auth.emailNotConfirmed'),
        );
        return;
      }
      onRememberLogin({ email });
      // 成功后 session 变化会卸载本页。
    } catch (err) {
      toast.error(isSaveAttemptTimeout(err) ? t('auth.networkRetry') : ((err as Error).message ?? String(err)));
    } finally {
      setBusy(false);
    }
  };

  const onResendConfirmation = async () => {
    if (!canResendConfirmation) return;
    setBusy(true);
    try {
      await resendSignUpConfirmation(email);
      setConfirmationCooldown(EMAIL_CHANGE_RESEND_SECONDS);
      toast.success(t('auth.confirmationResent'));
    } catch (err) {
      const seconds = emailSendRetryAfterSeconds(err);
      if (seconds != null) {
        setConfirmationCooldown(seconds);
        toast.error(t('auth.resendIn', { seconds }));
      } else {
        toast.error((err as Error).message ?? String(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const onEmailChange = (value: string) => {
    setEmail(value);
    if (value.length === 0) setPassword('');
    setConfirmationRequired(false);
    setConfirmationCooldown(0);
  };

  return (
    <>
      <View style={[styles.field, { backgroundColor: palette.field }]}>
        <SymbolView name="envelope" tintColor={palette.iconMuted} size={16} />
        <View style={styles.fieldGap} />
        <SwiftUITextField
          fillRow
          color={palette.textPrimary}
          placeholder={t('auth.emailPlaceholder')}
          value={email}
          onChangeText={onEmailChange}
          keyboard="email-address"
          contentType="emailAddress"
          editable={!busy}
        />
        {email.length > 0 ? (
          <Pressable hitSlop={8} onPress={() => onEmailChange('')}>
            <SymbolView name="xmark.circle.fill" tintColor={palette.iconMuted} size={16} />
          </Pressable>
        ) : null}
      </View>

      <View style={[styles.field, { backgroundColor: palette.field }]}>
        <SymbolView name="lock" tintColor={palette.iconMuted} size={16} />
        <View style={styles.fieldGap} />
        <SwiftUITextField
          fillRow
          color={palette.textPrimary}
          placeholder={t('auth.passwordPlaceholder')}
          value={password}
          onChangeText={setPassword}
          secure={!showPassword}
          contentType="password"
          editable={!busy}
          onSubmitEditing={onLogin}
          returnKey="go"
        />
        <PasswordVisibilityButton
          visible={showPassword}
          color={palette.textSecondary}
          onPress={() => setShowPassword((v) => !v)}
        />
      </View>

      <LoginOptionsRow palette={palette} rememberMe={rememberMe} setRememberMe={setRememberMe} onForgot={onForgot} />

      <SwiftUIPrimaryButton
        height={52}
        cornerRadius={Radius.full}
        style={styles.primary}
        busy={busy}
        disabled={!canLogin}
        label={t('auth.login')}
        onPress={onLogin}
      />

      {confirmationRequired ? (
        <View style={styles.confirmationRow}>
          <Text style={[styles.confirmationHint, { color: palette.textSecondary }]}>{t('auth.emailNotConfirmed')}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              confirmationCooldown > 0
                ? t('auth.resendIn', { seconds: confirmationCooldown })
                : t('auth.resendConfirmation')
            }
            accessibilityState={{ disabled: !canResendConfirmation }}
            disabled={!canResendConfirmation}
            onPress={onResendConfirmation}
            style={styles.resendConfirmation}
          >
            <Text
              style={[
                styles.resendConfirmationText,
                { color: canResendConfirmation ? palette.link : palette.disabledButton.fg },
              ]}
            >
              {confirmationCooldown > 0
                ? t('auth.resendIn', { seconds: confirmationCooldown })
                : t('auth.resendConfirmation')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.hintRow}>
        <SymbolView name="checkmark.shield" tintColor={palette.iconMuted} size={13} />
        <Text style={[styles.hint, { color: palette.textHint }]}>{t('auth.emailAutoCreate')}</Text>
      </View>
    </>
  );
}

// ── 复用件 ────────────────────────────────────────────────────────────────────
function LoginOptionsRow({
  palette,
  rememberMe,
  setRememberMe,
  onForgot,
}: {
  palette: ReturnType<typeof usePalette>;
  rememberMe: boolean;
  setRememberMe: (b: boolean) => void;
  onForgot?: () => void;
}) {
  useLocalePreference();
  return (
    <View style={styles.optionsRow}>
      <Pressable style={styles.remember} hitSlop={6} onPress={() => setRememberMe(!rememberMe)}>
        <SymbolView
          name={rememberMe ? 'checkmark.square.fill' : 'square'}
          tintColor={rememberMe ? palette.accent : palette.iconMuted}
          size={15}
        />
        <Text style={[styles.rememberText, { color: palette.textHint }]}>{t('auth.rememberMe')}</Text>
      </Pressable>
      {onForgot ? (
        <Pressable hitSlop={6} onPress={onForgot}>
          <Text style={[styles.forgotText, { color: palette.textHint }]}>{t('auth.forgotPassword')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const APPLE_BENEFIT_ICON_SIZE = 40;

function AppleLoginSheet({
  visible,
  palette,
  busy,
  onClose,
  onContinue,
}: {
  visible: boolean;
  palette: ReturnType<typeof usePalette>;
  busy: boolean;
  onClose: () => void;
  onContinue: () => Promise<void>;
}) {
  useLocalePreference();
  const dark = useColorScheme() === 'dark';
  const { height } = useWindowDimensions();
  const [benefitsWidth, setBenefitsWidth] = useState(0);
  const benefitTextWidth = Math.max(0, benefitsWidth - APPLE_BENEFIT_ICON_SIZE - Space[4]);

  return (
    <Host style={styles.appleSheetAnchor}>
      <BottomSheet
        isPresented={visible}
        fitToContents
        onIsPresentedChange={(presented) => {
          if (!presented && visible) onClose();
        }}
      >
        <Group
          modifiers={[
            presentationDragIndicator('visible'),
            presentationBackground(palette.card),
            interactiveDismissDisabled(busy),
          ]}
        >
          <RNHostView matchContents={{ vertical: true }}>
            <View
              style={styles.appleSheetFrame}
              onAccessibilityEscape={() => {
                if (!busy) onClose();
              }}
            >
              <ScrollView style={{ maxHeight: height * 0.85 }} contentContainerStyle={styles.appleSheet}>
                <SymbolView name="apple.logo" tintColor={palette.textPrimary} size={38} />
                <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>{t('auth.appleLogin')}</Text>
                <View
                  style={styles.sheetBenefits}
                  onLayout={({ nativeEvent }) => setBenefitsWidth(nativeEvent.layout.width)}
                >
                  <AppleBenefit
                    palette={palette}
                    textWidth={benefitTextWidth}
                    icon="checkmark.shield"
                    title={t('auth.appleTitle')}
                    text={t('auth.appleBody')}
                  />
                  <AppleBenefit
                    palette={palette}
                    textWidth={benefitTextWidth}
                    icon="person"
                    title={t('auth.shareTitle')}
                    text={t('auth.shareBody')}
                  />
                  <AppleBenefit
                    palette={palette}
                    textWidth={benefitTextWidth}
                    icon="key"
                    title={t('auth.devicesTitle')}
                    text={t('auth.devicesBody')}
                  />
                </View>
                <View style={[styles.sheetRule, { backgroundColor: palette.separator }]} />
                {busy ? (
                  <ActivityIndicator
                    accessibilityLabel={t('common.loading')}
                    color={palette.textPrimary}
                    style={styles.appleButton}
                  />
                ) : (
                  <AppleAuthenticationButton
                    buttonType={AppleAuthenticationButtonType.CONTINUE}
                    buttonStyle={dark ? AppleAuthenticationButtonStyle.WHITE : AppleAuthenticationButtonStyle.BLACK}
                    cornerRadius={Radius.md}
                    style={styles.appleButton}
                    onPress={onContinue}
                  />
                )}
                <Text style={[styles.sheetBottomNote, { color: palette.textHint }]}>{t('auth.appleOnlyForLogin')}</Text>
              </ScrollView>
            </View>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  );
}

function AppleBenefit({
  palette,
  icon,
  title,
  text,
  textWidth,
}: {
  palette: ReturnType<typeof usePalette>;
  icon: SymbolViewProps['name'];
  title: string;
  text: string;
  textWidth: number;
}) {
  return (
    <View style={styles.benefitRow}>
      <View style={[styles.benefitIcon, { backgroundColor: palette.base }]}>
        <SymbolView name={icon} tintColor={palette.textSecondary} size={24} />
      </View>
      <View style={[styles.benefitText, { width: textWidth || undefined }]}>
        <Text style={[styles.benefitTitle, { color: palette.textPrimary }]}>{title}</Text>
        <Text style={[styles.benefitBody, { color: palette.textSecondary }]}>{text}</Text>
      </View>
    </View>
  );
}

function AppleLoginEntry({
  palette,
  label,
  disabled,
  onPress,
}: {
  palette: ReturnType<typeof usePalette>;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const colors = disabled ? palette.disabledButton : { bg: palettes.light.card, fg: palettes.light.accent };
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.secondary,
        {
          backgroundColor: pressed ? palettes.light.pressed : colors.bg,
          borderColor: disabled ? colors.bg : palettes.light.separator,
        },
      ]}
    >
      <SymbolView name="apple.logo" tintColor={colors.fg} size={18} />
      <Text style={[styles.secondaryText, { color: colors.fg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  // height 由 artHeight 动态给（跟随卡片顶边）。
  backgroundArt: {
    position: 'absolute',
    top: 0,
    left: -70,
    right: 0,
  },
  // top 同样动态给；只覆盖屏宽即可：插画左溢出的 70pt 在屏外，不需要化开。
  backgroundFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: ART_FADE_HEIGHT,
  },
  content: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: Space[4],
    paddingTop: Space[8],
    gap: Space[4],
  },

  // 品牌头
  brand: { minHeight: 245, justifyContent: 'flex-end', gap: Space[2], paddingBottom: Space[2] },
  logo: { width: 64, height: 64, borderRadius: Radius.lg, marginBottom: Space[2] },
  logoText: { fontSize: 40, fontWeight: '700' },
  tagline: { fontSize: 17, lineHeight: 24 },

  // 底部登录区域
  loginPanel: {
    minHeight: LOGIN_PANEL_MIN_HEIGHT,
    borderRadius: Radius.lgPlus,
    borderTopLeftRadius: Radius.lgPlus,
    borderTopRightRadius: Radius.lgPlus,
    borderBottomLeftRadius: Radius.lgPlus,
    borderBottomRightRadius: Radius.lgPlus,
    overflow: 'hidden',
    padding: Space[4],
    gap: Space[4],
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 1,
    shadowRadius: 28,
  },
  formArea: { minHeight: 188, gap: Space[3] },
  label: { fontSize: 14, marginTop: Space[2], marginBottom: Space[1] },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    borderRadius: Radius.md,
    paddingHorizontal: Space[4],
  },
  fieldGap: { width: Space[2] },

  primary: { marginTop: Space[3] },

  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[1],
    marginTop: Space[2],
  },
  hint: { flexShrink: 1, fontSize: 12, lineHeight: 16, textAlign: 'center' },
  confirmationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    columnGap: Space[1],
  },
  confirmationHint: { fontSize: 12, lineHeight: 18, textAlign: 'center' },
  resendConfirmation: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space[2] },
  resendConfirmationText: { fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },

  optionsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 },
  remember: { flexDirection: 'row', alignItems: 'center', gap: Space[1] },
  rememberText: { fontSize: 13 },
  forgotText: { fontSize: 13 },

  // 其它方式登录
  others: { gap: Space[3] },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
  dividerText: { fontSize: 13 },
  secondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[2],
    height: 52,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 1,
  },
  secondaryText: { fontSize: 16, fontWeight: '600' },

  // 协议
  agreeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Space[2], paddingHorizontal: Space[1] },
  agreeText: { flex: 1, fontSize: 12, lineHeight: 18 },

  // Apple 登录说明 Sheet：不拉伸，靠内容自然决定高度。
  appleSheetAnchor: { position: 'absolute', width: 0, height: 0 },
  appleSheetFrame: { paddingHorizontal: Space[5] },
  appleSheet: {
    paddingTop: Space[6],
    paddingBottom: Space[5],
    alignItems: 'center',
    gap: Space[2],
  },
  appleButton: { width: '100%', height: 50 },
  sheetTitle: { fontSize: 22, lineHeight: 28, marginBottom: Space[1], textAlign: 'center' },
  sheetBenefits: { alignSelf: 'stretch', gap: Space[6], marginVertical: Space[6] },
  benefitRow: { flexDirection: 'row', gap: Space[4], alignItems: 'flex-start' },
  benefitIcon: {
    width: APPLE_BENEFIT_ICON_SIZE,
    height: APPLE_BENEFIT_ICON_SIZE,
    flexShrink: 0,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  benefitText: { minWidth: 0, flexShrink: 1, gap: Space[1] },
  benefitTitle: { fontSize: 13, lineHeight: 20, fontWeight: '500' },
  benefitBody: { fontSize: 12, lineHeight: 17 },
  sheetRule: { alignSelf: 'stretch', height: StyleSheet.hairlineWidth, marginTop: Space[6] },
  sheetBottomNote: { alignSelf: 'stretch', fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
