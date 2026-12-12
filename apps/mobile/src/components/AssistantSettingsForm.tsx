import React from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { AICard } from '../ui/aiFirst';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';

// N02/N04 use 14 px cards and 10 px fields, like the existing N34 preference form.
const cardRadius = 14;
const fieldRadius = 10;

/** N02/N04: the same labelled fields and inset cards in both account settings. */
export function AssistantSettingsCard({ title, children }: {
  title: string;
  children: React.ReactNode;
}) {
  const s = useAssistantSettingsStyles();
  return <AICard title={title} style={s.card}><View style={s.fields}>{children}</View></AICard>;
}

export function AssistantToggleField({ label, accessibilityLabel = label, accessibilityHint, value, disabled, onChange }: {
  label: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const s = useAssistantSettingsStyles();
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <ActionPressable accessibilityRole="switch" accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      aria-checked={value} aria-disabled={!!disabled} disabled={disabled}
      onPress={() => onChange(!value)} pressScale={1}
      style={({ pressed }) => [s.control, disabled && s.disabled, pressed && s.pressed]}>
      <Text accessible={false} style={s.value}>{value ? '開啟' : '關閉'}</Text>
      <View accessible={false} accessibilityElementsHidden aria-hidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
        <Switch accessible={false} value={value} disabled={disabled}
          trackColor={{ false: theme.colors.border, true: theme.colors.accent }} />
      </View>
    </ActionPressable>
  </View>;
}

export function useAssistantSettingsStyles() {
  return useThemeStyleSheet(createStyles);
}

export function AssistantChoice({ label, selected, disabled, onPress }: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const s = useAssistantSettingsStyles();
  return <ActionPressable accessibilityRole="radio" accessibilityLabel={label}
    accessibilityState={{ checked: selected, disabled: !!disabled }} disabled={disabled} onPress={onPress}
    aria-checked={selected} aria-disabled={!!disabled}
    style={({ pressed }) => [s.choice, selected && s.choiceSelected, (disabled || pressed) && s.disabled]}>
    <Text style={[s.choiceText, selected && s.choiceTextSelected]}>{label}</Text>
  </ActionPressable>;
}

const createStyles = () => StyleSheet.create({
  card: {
    marginHorizontal: theme.layout.screenHorizontalPadding,
    marginBottom: theme.space.md,
    padding: theme.layout.cardPadding,
    borderWidth: 1,
    borderRadius: cardRadius,
  },
  fields: { gap: theme.space.md },
  field: { gap: theme.space.sm },
  label: { color: theme.colors.text, fontSize: 16, lineHeight: 26, fontWeight: '500' },
  control: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: fieldRadius,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  value: { flex: 1, color: theme.colors.text, fontSize: 16, lineHeight: 26 },
  input: {
    minHeight: 52,
    color: theme.colors.text,
    fontSize: 16,
    lineHeight: 26,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: fieldRadius,
    paddingHorizontal: 12,
    paddingVertical: 12,
    textAlignVertical: 'top',
  },
  disabled: { opacity: 0.55 },
  pressed: { backgroundColor: theme.colors.surfaceInteractive },
  status: { color: theme.colors.textSecondary, fontSize: 16, lineHeight: 26 },
  error: { color: theme.colors.danger, fontSize: 16, lineHeight: 26 },
  success: { color: theme.colors.success, fontSize: 16, lineHeight: 26 },
  actions: { gap: theme.space.sm },
  choice: {
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: cardRadius,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  choiceSelected: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
  choiceText: { color: theme.colors.accent, fontSize: 15, lineHeight: 24, fontWeight: '500' },
  choiceTextSelected: { color: theme.colors.onAccent },
});
