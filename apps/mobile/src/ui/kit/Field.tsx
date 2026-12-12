import React, { forwardRef, useState } from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionPressable } from '../interactive/ActionPressable';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

type FieldChromeProps = {
  label: string;
  /** Inline error (announced). The only secondary text a field shows. */
  error?: string;
  /** Screen-reader-only condition (format, required…). Never shown on screen. */
  accessibilityHint?: string;
  testID?: string;
};

function FieldLabel({ label }: { label: string }) {
  return (
    <Text style={{ ...kitType.small, fontWeight: '500', color: theme.colors.text }}>{label}</Text>
  );
}

function FieldError({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{ ...kitType.small, color: theme.colors.danger }}
    >
      {error}
    </Text>
  );
}

function boxStyle(focused: boolean, error: boolean, disabled: boolean) {
  return {
    minHeight: kitSize.field,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: kitSize.controlRadius,
    borderWidth: focused || error ? 2 : 1,
    borderColor: error ? theme.colors.danger : focused ? theme.colors.accent : theme.colors.border,
    backgroundColor: disabled ? theme.colors.surface2 : theme.colors.surface,
  };
}

export type FieldInputProps = FieldChromeProps &
  Omit<TextInputProps, 'style' | 'secureTextEntry' | 'accessibilityHint'> & {
    /** Secure entry with a 「顯示／隱藏」 toggle. */
    secure?: boolean;
    disabled?: boolean;
  };

/** Detail field — Single input: label 14/22 above a 56px input. */
export const FieldInput = forwardRef<TextInput, FieldInputProps>(function FieldInput(
  {
    label,
    error,
    accessibilityHint,
    testID,
    secure = false,
    disabled = false,
    onFocus,
    onBlur,
    ...input
  },
  ref,
) {
  useThemeVersion();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <FieldLabel label={label} />
      <View style={boxStyle(focused, !!error, disabled)}>
        <TextInput
          {...input}
          ref={ref}
          testID={testID}
          editable={!disabled && input.editable !== false}
          secureTextEntry={secure && !revealed}
          accessibilityLabel={input.accessibilityLabel ?? label}
          accessibilityHint={[error, accessibilityHint].filter(Boolean).join('。') || undefined}
          accessibilityState={{ disabled }}
          placeholderTextColor={theme.colors.muted}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[
            kitType.body,
            { flex: 1, minHeight: kitSize.field - 4, color: theme.colors.text, paddingVertical: 0 },
          ]}
        />
        {secure ? (
          <ActionPressable
            onPress={() => setRevealed((value) => !value)}
            pressScale={1}
            accessibilityRole="button"
            accessibilityLabel={revealed ? `隱藏${label}` : `顯示${label}`}
            style={{
              minHeight: kitSize.touch,
              minWidth: kitSize.touch,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <Text style={{ ...kitType.small, fontWeight: '600', color: theme.colors.accent }}>
              {revealed ? '隱藏' : '顯示'}
            </Text>
          </ActionPressable>
        ) : null}
      </View>
      <FieldError error={error} />
    </View>
  );
});

export type FieldTextareaProps = FieldInputProps & { rows?: number };

/** Detail field — Textarea (multi-line, grows from `rows` lines). */
export const FieldTextarea = forwardRef<TextInput, FieldTextareaProps>(function FieldTextarea(
  {
    label,
    error,
    accessibilityHint,
    testID,
    disabled = false,
    rows = 4,
    onFocus,
    onBlur,
    ...input
  },
  ref,
) {
  useThemeVersion();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <FieldLabel label={label} />
      <View
        style={[
          boxStyle(focused, !!error, disabled),
          { alignItems: 'flex-start', paddingVertical: 12 },
        ]}
      >
        <TextInput
          {...input}
          ref={ref}
          testID={testID}
          multiline
          textAlignVertical="top"
          editable={!disabled && input.editable !== false}
          accessibilityLabel={input.accessibilityLabel ?? label}
          accessibilityHint={[error, accessibilityHint].filter(Boolean).join('。') || undefined}
          accessibilityState={{ disabled }}
          placeholderTextColor={theme.colors.muted}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[
            kitType.body,
            {
              flex: 1,
              minHeight: rows * kitType.body.lineHeight,
              color: theme.colors.text,
              paddingVertical: 0,
            },
          ]}
        />
      </View>
      <FieldError error={error} />
    </View>
  );
});

export type FieldPickerProps = FieldChromeProps & {
  /** Current value; when empty the placeholder shows. */
  value?: string;
  placeholder?: string;
  /** Opens the picker / sheet. Without it the field is read-only. */
  onPress?: () => void;
  disabled?: boolean;
};

/** Detail field — read-only value or picker (學校, 日期, 發表到…): looks like an input, opens a chooser. */
export function FieldPicker({
  label,
  error,
  accessibilityHint,
  testID,
  value,
  placeholder,
  onPress,
  disabled = false,
}: FieldPickerProps) {
  useThemeVersion();
  const readOnly = !onPress;
  return (
    <View style={{ gap: 8 }}>
      <FieldLabel label={label} />
      <ActionPressable
        testID={testID}
        onPress={onPress}
        disabled={disabled || readOnly}
        pressScale={1}
        accessibilityRole={readOnly ? 'text' : 'button'}
        accessibilityLabel={`${label}：${value || placeholder || '未選擇'}`}
        accessibilityHint={[error, accessibilityHint].filter(Boolean).join('。') || undefined}
        accessibilityState={{ disabled: disabled || readOnly }}
        style={({ pressed }) => [
          boxStyle(false, !!error, disabled || readOnly),
          pressed ? { backgroundColor: theme.colors.surface2 } : null,
        ]}
      >
        <Text
          numberOfLines={1}
          style={{
            ...kitType.body,
            flex: 1,
            color: value ? theme.colors.text : theme.colors.muted,
          }}
        >
          {value || placeholder || ''}
        </Text>
        {readOnly ? null : (
          <Ionicons name="chevron-down" size={20} color={theme.colors.muted} accessible={false} />
        )}
      </ActionPressable>
      <FieldError error={error} />
    </View>
  );
}
