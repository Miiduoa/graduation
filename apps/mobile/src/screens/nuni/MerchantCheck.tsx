import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text } from 'react-native';
import { useTheme } from '../../state/theme';

export function MerchantCheck({
  children,
  checked,
  disabled,
  onPress,
}: {
  children: string;
  checked: boolean;
  disabled: boolean;
  onPress(): void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={children}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: 48, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={24} color={theme.colors.text} />
      <Text style={{ flexShrink: 1, color: theme.colors.text, fontSize: 16, lineHeight: 24 }}>
        {children}
      </Text>
    </Pressable>
  );
}
