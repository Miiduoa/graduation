import React from 'react';
import { Text } from 'react-native';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { ActionPressable } from './ActionPressable';

/**
 * Plain text action. Text links dim while pressed (the platform convention for
 * borderless buttons) instead of scaling, and keep a 44pt touch height.
 */
export function TextAction({
  label,
  onPress,
  accessibilityLabel = label,
  accessibilityRole = 'button',
  tone = 'accent',
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'link';
  tone?: 'accent' | 'neutral' | 'danger';
  disabled?: boolean;
}) {
  useThemeVersion();
  const color = tone === 'neutral' ? theme.colors.textSecondary : theme.colors[tone];
  return (
    <ActionPressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      pressScale={1}
      hitSlop={{ left: 8, right: 8 }}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        alignSelf: 'flex-start',
        opacity: disabled ? 0.45 : pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ color, fontSize: 15, fontWeight: '600' }}>{label}</Text>
    </ActionPressable>
  );
}
