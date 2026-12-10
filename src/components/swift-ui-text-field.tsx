import { Button, Host, SecureField, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  autocorrectionDisabled,
  buttonStyle,
  disabled,
  font,
  foregroundColor,
  frame,
  keyboardType,
  labelStyle,
  lineLimit,
  multilineTextAlignment,
  onSubmit,
  submitLabel,
  textContentType,
  textFieldStyle,
  tint,
  textInputAutocapitalization,
} from '@expo/ui/swift-ui/modifiers';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { I18nManager, useWindowDimensions, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { usePalette } from '@/constants/design';
import { t } from '@/i18n/instance';

/**
 * 单行输入框的稳定行高。
 * Host 若等 SwiftUI 量完再回写高度，pageSheet 滑入时第一次布局的高度往往不是最终一行。
 */
function singleLineHeight(fontSize: number) {
  if (fontSize >= 17) return 24;
  return 22;
}

function placeholderTextAlign(align: 'leading' | 'center' | 'trailing') {
  if (align === 'center') return 'center' as const;
  const leading = I18nManager.isRTL ? 'right' : 'left';
  const trailing = I18nManager.isRTL ? 'left' : 'right';
  return align === 'trailing' ? trailing : leading;
}

export function SwiftUITextField({
  value,
  onChangeText,
  onBlur,
  onSubmitEditing,
  normalize,
  placeholder,
  label = placeholder,
  color,
  editable = true,
  secure = false,
  maxLength,
  keyboard,
  contentType,
  returnKey = 'done',
  align = 'leading',
  fontSize = 16,
  autoFocus = false,
  fillRow = false,
  scaleWithSystem = false,
  style,
}: {
  value: string;
  onChangeText: (value: string) => void;
  onBlur?: (value: string) => void;
  onSubmitEditing?: () => void;
  normalize?: (value: string) => string;
  placeholder: string;
  label?: string;
  color: string;
  editable?: boolean;
  secure?: boolean;
  maxLength?: number;
  keyboard?: Parameters<typeof keyboardType>[0];
  contentType?: Parameters<typeof textContentType>[0];
  returnKey?: Parameters<typeof submitLabel>[0];
  align?: Parameters<typeof multilineTextAlignment>[0];
  fontSize?: number;
  autoFocus?: boolean;
  fillRow?: boolean;
  scaleWithSystem?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = usePalette();
  const { fontScale } = useWindowDimensions();
  const textSize = scaleWithSystem ? fontSize * fontScale : fontSize;
  const lineHeight = scaleWithSystem
    ? Math.max(singleLineHeight(fontSize), Math.ceil(textSize * 1.3))
    : singleLineHeight(fontSize);
  const text = useNativeState(value);
  const lastEdit = useRef(value);
  const [focused, setFocused] = useState(false);
  const field = useRef<ComponentRef<typeof TextField>>(null);
  const secureField = useRef<ComponentRef<typeof SecureField>>(null);

  useEffect(() => {
    // The native binding already holds typed characters. Only apply changes made by the parent.
    if (value !== lastEdit.current) {
      lastEdit.current = value;
      text.set(value);
    }
  }, [text, value]);

  const submit = useCallback(() => {
    void (secure ? secureField.current : field.current)?.blur();
    onSubmitEditing?.();
  }, [onSubmitEditing, secure]);

  const props = {
    text,
    // 系统 prompt 会在聚焦或 sheet 动画后垂直错位。占位由下面的 Text 绘制，这里留空。
    placeholder: '',
    maxLength,
    autoFocus: autoFocus || focused,
    onFocusChange: (next: boolean) => {
      setFocused(next);
      if (!next) onBlur?.(text.get());
    },
    onTextChange: (input: string) => {
      const next = normalize?.(input) ?? input;
      if (next !== input && text.get() === input) text.set(next);
      lastEdit.current = next;
      onChangeText(next);
    },
    modifiers: [
      accessibilityLabel(label),
      textFieldStyle('plain'),
      font({ size: textSize }),
      lineLimit(1),
      frame({ height: lineHeight, alignment: 'center' }),
      foregroundColor(color),
      tint(palette.accent),
      multilineTextAlignment(align),
      ...(contentType
        ? [textContentType(contentType), textInputAutocapitalization('never'), autocorrectionDisabled()]
        : []),
      ...(keyboard ? [keyboardType(keyboard)] : []),
      disabled(!editable),
      submitLabel(returnKey),
      // Expo UI stores the submit callback and invokes it on the native submit event.
      // eslint-disable-next-line react-hooks/refs
      onSubmit(submit),
    ],
  };

  return (
    <View style={[styles.container, fillRow && styles.fillRow, style]}>
      <View pointerEvents="box-none" style={[styles.field, { height: lineHeight }]}>
        {value.length === 0 ? (
          <Text
            allowFontScaling={!scaleWithSystem}
            accessible={false}
            importantForAccessibility="no"
            numberOfLines={1}
            pointerEvents="none"
            style={[
              styles.placeholder,
              {
                height: lineHeight,
                lineHeight,
                fontSize: textSize,
                color: palette.textHint,
                textAlign: placeholderTextAlign(align),
              },
            ]}
          >
            {placeholder}
          </Text>
        ) : null}
        <Host ignoreSafeArea="all" alignment="center" style={{ height: lineHeight, alignSelf: 'stretch' }}>
          {secure ? <SecureField {...props} ref={secureField} /> : <TextField {...props} ref={field} />}
        </Host>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { minWidth: 0, minHeight: 22, justifyContent: 'center' },
  // Grow along horizontal form rows only. Standalone fields keep their caller-specified height.
  fillRow: { flex: 1, alignSelf: 'stretch' },
  field: { alignSelf: 'stretch', justifyContent: 'center' },
  placeholder: { position: 'absolute', left: 0, right: 0, top: 0 },
});

export function PasswordVisibilityButton({
  visible,
  color,
  onPress,
}: {
  visible: boolean;
  color: string;
  onPress: () => void;
}) {
  return (
    <Host matchContents>
      <Button
        label={t(visible ? 'auth.hidePassword' : 'auth.showPasswordOnly')}
        systemImage={visible ? 'eye.slash' : 'eye'}
        onPress={onPress}
        modifiers={[
          labelStyle('iconOnly'),
          buttonStyle('plain'),
          foregroundColor(color),
          font({ size: 18 }),
          frame({ width: 36, height: 40 }),
        ]}
      />
    </Host>
  );
}
