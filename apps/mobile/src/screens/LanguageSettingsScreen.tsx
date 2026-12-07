import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AIDetailScreen, AICard } from '../ui/aiFirst';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { useTheme } from '../state/theme';
import { useI18n, LANGUAGE_OPTIONS } from '../i18n';

type Props = { navigation?: { goBack?: () => void } };

export function LanguageSettingsScreen({ navigation }: Props) {
  const theme = useTheme();
  const haptics = useHaptics();
  const { language, setLanguage, t } = useI18n();
  return (
    <AIDetailScreen
      title={t.settings.language}
      onBack={() => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      <AICard title="介面語言">
        <View accessibilityRole="radiogroup" style={{ gap: theme.space.sm }}>
          {LANGUAGE_OPTIONS.map((option) => {
            const selected = language === option.code;
            return (
              // Full-width options only change their background when pressed.
              <ActionPressable
                key={option.code}
                pressScale={1}
                onPress={() => {
                  if (selected) return;
                  haptics.selection();
                  void setLanguage(option.code);
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                accessibilityLabel={option.nativeName}
                style={({ pressed }) => ({
                  minHeight: 56,
                  padding: theme.layout.cardPadding,
                  borderRadius: theme.radius.md,
                  borderWidth: 1,
                  borderColor: selected ? theme.colors.accent : theme.colors.border,
                  backgroundColor: selected
                    ? theme.colors.accentSoft
                    : pressed
                      ? theme.colors.surfaceInteractive
                      : theme.colors.surface,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: theme.space.md,
                })}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      ...theme.typography.body,
                      color: theme.colors.text,
                      fontWeight: selected ? '600' : '400',
                    }}
                  >
                    {option.nativeName}
                  </Text>
                  {option.nativeName !== option.name ? (
                    <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted }}>
                      {option.name}
                    </Text>
                  ) : null}
                </View>
                {/* The radio state is announced; the check mark is visual only. */}
                <Ionicons
                  name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                  size={22}
                  color={selected ? theme.colors.accent : theme.colors.border}
                  accessible={false}
                />
              </ActionPressable>
            );
          })}
        </View>
      </AICard>
      <AICard title="翻譯範圍">
        <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted }}>
          尚未翻譯的頁面仍會顯示繁體中文；課程、公告與活動內容維持發布時的語言。
        </Text>
      </AICard>
    </AIDetailScreen>
  );
}
