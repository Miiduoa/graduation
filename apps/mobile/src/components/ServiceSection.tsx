import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

export type ServiceEntry = {
  id?: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  accessibilityHint?: string;
  accessibilityLabel?: string;
  testID?: string;
  expanded?: boolean;
};

/** Shared native list. Row height is a minimum so large text can wrap. */
export function ServiceSection({
  title,
  items,
  children,
}: {
  title?: string;
  items: readonly ServiceEntry[];
  children?: React.ReactNode;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <View style={title ? s.section : s.flat}>
      {title ? (
        <Text accessibilityRole="header" style={s.title}>
          {title}
        </Text>
      ) : null}
      {items.map((item) => (
        <ActionPressable
          key={item.id ?? item.label}
          accessibilityRole="button"
          accessibilityLabel={item.accessibilityLabel ?? item.label}
          accessibilityHint={item.accessibilityHint}
          accessibilityState={item.expanded === undefined ? undefined : { expanded: item.expanded }}
          testID={item.testID}
          onPress={item.onPress}
          pressScale={1}
          style={({ pressed }) => [s.row, !title && s.tile, pressed && s.pressed]}
        >
          <Ionicons name={item.icon} size={22} color={theme.colors.accent} accessible={false} />
          <Text style={s.label}>{item.label}</Text>
          <Ionicons
            name={
              item.expanded === undefined
                ? 'chevron-forward'
                : item.expanded
                  ? 'chevron-up'
                  : 'chevron-down'
            }
            size={20}
            color={theme.colors.textSecondary}
            accessible={false}
          />
        </ActionPressable>
      ))}
      {children}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    flat: { gap: 16 },
    tile: {
      minHeight: 60,
      paddingHorizontal: 16,
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
    },
    section: {
      marginTop: 16,
      padding: 16,
      gap: 12,
      borderRadius: theme.radius.lg,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    title: { color: theme.colors.text, fontSize: 18, fontWeight: '700', lineHeight: 26 },
    row: {
      minHeight: 48,
      borderRadius: theme.radius.md,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 12,
      backgroundColor: theme.colors.surfaceInteractive,
    },
    pressed: { backgroundColor: theme.colors.surfaceInteractiveStrong },
    label: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.text,
      fontSize: 16,
      fontWeight: '500',
      lineHeight: 24,
    },
  });
