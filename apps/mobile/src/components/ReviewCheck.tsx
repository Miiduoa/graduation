import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { kitSize, kitType } from '../ui/kit';

/**
 * 「我已核對內容」 checkbox that gates a confirm button (ConfirmPanel pattern).
 * 44px touch target; announced as a checkbox with its checked state.
 */
export function ReviewCheck({
  checked,
  onChange,
  label = '我已核對內容',
  disabled,
  testID,
}: {
  checked: boolean;
  onChange(next: boolean): void;
  label?: string;
  disabled?: boolean;
  testID?: string;
}) {
  useThemeVersion();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={{ minHeight: kitSize.touch, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 6,
          borderWidth: 2,
          borderColor: checked ? theme.colors.accent : theme.colors.border,
          backgroundColor: checked ? theme.colors.accent : theme.colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? <Ionicons name="checkmark" size={16} color={theme.colors.onAccent} /> : null}
      </View>
      <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}
