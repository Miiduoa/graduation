import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type Props = {
  prompts?: readonly string[];
  onPick: (prompt: string) => void;
  onExplore?: () => void;
  labelPrefix: string;
};

export function WorkspaceSuggestions({ prompts, onPick, onExplore, labelPrefix }: Props) {
  const s = useThemeStyleSheet(createStyles);
  const [expanded, setExpanded] = useState(false);
  if (!prompts?.length && !onExplore) return null;
  return (
    <View>
      <View style={s.controls}>
        {prompts?.length ? (
          <Pressable accessibilityRole="button" accessibilityLabel="問題範例"
            accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
            style={({ pressed }) => [s.control, pressed && s.pressed]}>
            <Text style={s.controlText}>問題範例</Text>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={theme.colors.muted} size={14} />
          </Pressable>
        ) : null}
        {onExplore ? (
          <Pressable accessibilityRole="button" accessibilityLabel="探索更多 nuni 用法" onPress={onExplore}
            style={({ pressed }) => [s.control, pressed && s.pressed]}>
            <Text style={s.controlText}>探索用法</Text>
            <Ionicons name="chevron-forward" color={theme.colors.muted} size={14} />
          </Pressable>
        ) : null}
      </View>
      {expanded && prompts?.map((prompt) => (
        <Pressable key={prompt} accessibilityRole="button" accessibilityLabel={labelPrefix + prompt}
          accessibilityHint="填入後可編輯問題。" onPress={() => { setExpanded(false); onPick(prompt); }}
          style={({ pressed }) => [s.prompt, pressed && s.pressed]}>
          <Text style={s.promptText}>{prompt}</Text>
          <Ionicons name="arrow-up-outline" color={theme.colors.muted} size={15} />
        </Pressable>
      ))}
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 16 },
  control: { minHeight: 44, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  controlText: { flexShrink: 1, color: theme.colors.textSecondary, fontSize: 14, lineHeight: 20 },
  prompt: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.separator,
  },
  promptText: { flex: 1, color: theme.colors.text, fontSize: 15, lineHeight: 22 },
  pressed: { opacity: 0.65 },
});
