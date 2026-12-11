import React from 'react';
import { Text, View } from 'react-native';
import { theme } from './theme';
import { useThemeVersion } from './useThemeStyleSheet';

/** The nuni mark is decorative; the tab itself supplies its accessible name. */
export function AssistantTabMark({ active }: { active: boolean }) {
  useThemeVersion();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center',
        backgroundColor: active ? theme.colors.accent : 'transparent',
        borderColor: active ? theme.colors.accent : theme.colors.textSecondary, borderWidth: 1.5 }}>
      <Text accessible={false} allowFontScaling={false}
        style={{ color: active ? theme.colors.onAccent : theme.colors.textSecondary,
          fontSize: 18, lineHeight: 21, fontWeight: '800' }}>n</Text>
    </View>
  );
}
