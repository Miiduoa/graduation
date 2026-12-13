import React, { useEffect, useState } from 'react';
import { Keyboard, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize } from './tokens';

export type ActionFooterProps = {
  /** One Primary, or a Secondary + Primary pair (ActionButton). */
  children: React.ReactNode;
  /** Extra bottom offset when the floating tab bar stays visible on this screen. */
  bottomOffset?: number;
  /** Hide while the keyboard is open so it never covers the focused field (default true). */
  hideWithKeyboard?: boolean;
  /** Lay out two buttons side by side instead of stacked. */
  row?: boolean;
  testID?: string;
};

/**
 * Fixed bottom action footer (84px + safe area, surface, top border).
 * Render it as the last child of a `flex: 1` screen, after the ScrollView.
 */
export function ActionFooter({
  children,
  bottomOffset = 0,
  hideWithKeyboard = true,
  row = false,
  testID,
}: ActionFooterProps) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (!hideWithKeyboard) return;
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setKeyboardOpen(true),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardOpen(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [hideWithKeyboard]);

  if (keyboardOpen) return null;

  return (
    <View
      testID={testID ?? 'action-footer'}
      style={{
        minHeight: kitSize.footer,
        paddingHorizontal: 16,
        paddingTop: 16,
        paddingBottom: Math.max(insets.bottom, 16) + bottomOffset,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
        flexDirection: row ? 'row' : 'column',
        gap: 12,
      }}
    >
      {row
        ? React.Children.map(children, (child) =>
            child ? <View style={{ flex: 1 }}>{child}</View> : null,
          )
        : children}
    </View>
  );
}
