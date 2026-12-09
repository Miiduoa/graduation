import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

export type TeachingLearningMode = 'teaching' | 'studying';

const OPTIONS: Array<{ mode: TeachingLearningMode; label: string; hint: string }> = [
  { mode: 'teaching', label: '授課', hint: '查看授課課程、點名與待批改' },
  { mode: 'studying', label: '修課', hint: '查看自己修習的課程與作業' },
];

/**
 * 授課者也可能同時修課。學習分頁頂端提供切換；兩邊各自依課程成員角色讀取資料，
 * 這裡只決定顯示哪一份，不代表任何課程權限。
 */
export function TeachingLearningSwitch({
  mode,
  onChange,
}: {
  mode: TeachingLearningMode;
  onChange(mode: TeachingLearningMode): void;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <View accessibilityRole="tablist" accessibilityLabel="切換授課或修課" style={s.row}>
      {OPTIONS.map((option) => {
        const selected = option.mode === mode;
        return (
          <Pressable
            key={option.mode}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityHint={option.hint}
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) onChange(option.mode);
            }}
            style={({ pressed }) => [s.tab, selected && s.selected, pressed && s.pressed]}
          >
            <Text style={[s.label, selected && s.labelSelected]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignSelf: 'flex-start',
      padding: 3,
      gap: 3,
      borderRadius: theme.radius.sm,
      backgroundColor: theme.colors.surface2,
    },
    tab: {
      minHeight: 40,
      minWidth: 72,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: theme.radius.sm,
    },
    selected: { backgroundColor: theme.colors.surface },
    pressed: { opacity: 0.7 },
    label: { color: theme.colors.textSecondary, fontSize: 15, lineHeight: 20, fontWeight: '600' },
    labelSelected: { color: theme.colors.text, fontWeight: '800' },
  });
