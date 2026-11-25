import { useRef, type RefObject } from 'react';
import { usePalette } from '@/constants/design';
import {
  Pressable,
  StyleSheet,
  TextInput,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

type AmountFieldProps = Omit<TextInputProps, 'style'> & {
  ref?: RefObject<TextInputInstance | null>;
  /** 卡片外观：高度、圆角、背景、水平内边距。 */
  containerStyle?: StyleProp<ViewStyle>;
  /** 文字样式：字号、字重、颜色。 */
  style?: StyleProp<TextStyle>;
};

/**
 * 大号金额输入卡片。
 *
 * iOS 单行 TextInput 高于行高时，placeholder 由 UIKit 内部自行垂直居中；
 * Fabric 复用的原生输入框可能沿用旧字号/旧高度下的 placeholder 布局，导致其偏上被裁切。
 * 因此卡片高度由外层容器提供，TextInput 只占一行文字高度，点击卡片空白处转为聚焦输入框。
 */
export function AmountField({ ref, containerStyle, style, editable, ...props }: AmountFieldProps) {
  const palette = usePalette();
  const ownRef = useRef<TextInputInstance>(null);
  const inputRef = ref ?? ownRef;

  return (
    <Pressable
      accessible={false}
      disabled={editable === false}
      onPress={() => inputRef.current?.focus()}
      style={[styles.container, containerStyle]}
    >
      <TextInput
        placeholderTextColor={palette.textHint}
        selectionColor={palette.accent}
        {...props}
        ref={inputRef}
        editable={editable}
        style={[styles.input, style]}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { justifyContent: 'center' },
  input: { padding: 0 },
});
