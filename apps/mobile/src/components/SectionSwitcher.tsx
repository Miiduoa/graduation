import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '../ui/theme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

export function SectionSwitcher<T extends string>({
  label,
  items,
  selected,
  onSelect,
}: {
  label: string;
  items: readonly T[];
  selected: T;
  onSelect: (value: NoInfer<T>) => void;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <View accessibilityLabel={label} accessibilityRole="tablist" style={s.list}>
      {items.map((item) => (
        <ActionPressable
          key={item}
          accessibilityRole="tab"
          accessibilityLabel={item}
          accessibilityState={{ selected: item === selected }}
          onPress={() => onSelect(item)}
          pressScale={1}
          style={({ pressed }) => [s.item, item === selected && s.active, pressed && s.pressed]}
        >
          <Text style={[s.label, item === selected && s.selected]}>{item}</Text>
        </ActionPressable>
      ))}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    list: {
      flexDirection: 'row',
      padding: 4,
      gap: 4,
      borderRadius: 16,
      backgroundColor: theme.colors.accentSoft,
    },
    item: {
      flex: 1,
      minHeight: 44,
      paddingVertical: 8,
      borderRadius: 12,
      justifyContent: 'center',
      alignItems: 'center',
    },
    active: { backgroundColor: theme.colors.surface },
    pressed: { backgroundColor: theme.colors.surfaceInteractiveStrong },
    label: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontWeight: '500',
      lineHeight: 20,
      textAlign: 'center',
    },
    selected: { color: theme.colors.accent, fontWeight: '600' },
  });
