import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionPressable } from '../interactive/ActionPressable';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

export type EntryRowProps = {
  /** The entry name. There is deliberately no subtitle/description prop (DEVELOPMENT.md). */
  name: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  onPress?: () => void;
  /** Selected choice (e.g. current workspace): soft green fill and a check instead of the chevron. */
  selected?: boolean;
  /** Danger entry, e.g. 撥打校安專線 / 刪除帳號. */
  danger?: boolean;
  disabled?: boolean;
  /** Optional trailing status (StatusPill) or count badge — data, not a caption. */
  trailing?: React.ReactNode;
  /** Opens outside the app: shows an open-in icon instead of the chevron. */
  external?: boolean;
  /** Conditions a screen reader needs (sign-in required, not enabled…). */
  accessibilityHint?: string;
  accessibilityLabel?: string;
  testID?: string;
  /** Inside an EntryGroup: no own card background, a divider above. */
  grouped?: boolean;
  /** Set by EntryGroup on rows after the first. */
  divider?: boolean;
};

/** 60px entry row: icon, name, chevron. One line, no grey caption. */
export function EntryRow({
  name,
  icon,
  onPress,
  selected = false,
  danger = false,
  disabled = false,
  trailing,
  external = false,
  accessibilityHint,
  accessibilityLabel,
  testID,
  grouped = false,
  divider = false,
}: EntryRowProps) {
  useThemeVersion();
  const fg = danger ? theme.colors.danger : theme.colors.text;
  const iconColor = danger ? theme.colors.danger : theme.colors.accent;
  const trailingIcon = selected ? 'checkmark' : external ? 'open-outline' : 'chevron-forward';

  return (
    <ActionPressable
      testID={testID}
      onPress={onPress}
      disabled={disabled || !onPress}
      pressScale={1}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? name}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || !onPress, selected }}
      style={({ pressed }) => ({
        minHeight: kitSize.entryRow,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: grouped ? 0 : kitSize.controlRadius,
        borderTopWidth: divider ? StyleSheet.hairlineWidth : 0,
        borderTopColor: theme.colors.separator,
        borderWidth: grouped ? undefined : StyleSheet.hairlineWidth,
        borderColor: grouped ? undefined : selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected
          ? theme.colors.accentSoft
          : pressed
            ? theme.colors.surface2
            : grouped
              ? 'transparent'
              : theme.colors.surface,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {icon ? (
        <View accessible={false} importantForAccessibility="no-hide-descendants">
          <Ionicons name={icon} size={kitSize.icon} color={iconColor} />
        </View>
      ) : null}
      <Text style={{ ...kitType.label, color: fg, flex: 1, minWidth: 0 }} numberOfLines={2}>
        {name}
      </Text>
      {trailing ? <View>{trailing}</View> : null}
      <View accessible={false} importantForAccessibility="no-hide-descendants">
        <Ionicons
          name={trailingIcon}
          size={20}
          color={selected ? theme.colors.accent : theme.colors.muted}
        />
      </View>
    </ActionPressable>
  );
}

/** A white card of entry rows separated by dividers (e.g. 設定, 住宿備忘). */
export function EntryGroup({ children, testID }: { children: React.ReactNode; testID?: string }) {
  useThemeVersion();
  const rows = React.Children.toArray(children).filter(React.isValidElement);
  return (
    <View
      testID={testID}
      style={{
        backgroundColor: theme.colors.surface,
        borderRadius: kitSize.controlRadius,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        overflow: 'hidden',
      }}
    >
      {rows.map((row, index) =>
        React.cloneElement(row as React.ReactElement<EntryRowProps>, {
          grouped: true,
          divider: index > 0,
        }),
      )}
    </View>
  );
}
