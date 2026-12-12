import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AIDetailScreen, AICard } from '../ui/aiFirst';
import { useTheme } from '../state/theme';
import { useI18n, LANGUAGE_OPTIONS, type Language } from '../i18n';

type Props = { navigation?: { goBack?: () => void } };

export function LanguageSettingsScreen({ navigation }: Props) {
  const theme = useTheme();
  const { language, setLanguage, t } = useI18n();
  const current = useRef(language);
  current.current = language;
  const [result, setResult] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [pending, setPending] = useState<Language | null>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    // setLanguage swallows storage errors; only report 「已更新」 once the saved language applies.
    if (result !== 'saving' || !pending) return;
    if (language === pending) setResult('saved');
    else if (settled) setResult('failed');
  }, [language, pending, result, settled]);
  const choose = async (code: Language) => {
    if (code === current.current || result === 'saving') return;
    setPending(code);
    setSettled(false);
    setResult('saving');
    await setLanguage(code);
    setSettled(true);
  };
  const coverageHint = '尚未翻譯的頁面仍顯示繁體中文；課程、公告與活動維持發布時的語言。';
  return (
    <AIDetailScreen title={t.settings.language} onBack={() => navigation?.goBack?.()}>
      <AICard title="介面語言">
        <View style={{ gap: theme.space.sm }}>
          {LANGUAGE_OPTIONS.map((option) => {
            const selected = language === option.code;
            return (
              <Pressable
                key={option.code}
                onPress={() => void choose(option.code)}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                aria-checked={selected}
                accessibilityLabel={option.nativeName}
                accessibilityHint={
                  option.nativeName !== option.name ? `${option.name}。${coverageHint}` : coverageHint
                }
                style={({ pressed }) => ({
                  minHeight: 56,
                  padding: theme.layout.cardPadding,
                  borderRadius: theme.radius.md,
                  borderWidth: 1,
                  borderColor: selected ? theme.colors.accent : theme.colors.border,
                  backgroundColor: selected ? theme.colors.accentSoft : theme.colors.surface,
                  opacity: pressed ? 0.75 : 1,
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
                </View>
                {selected ? (
                  <Ionicons name="checkmark-circle" size={22} color={theme.colors.accent} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </AICard>
      {result === 'saved' ? (
        <Text
          testID="language-saved"
          accessibilityRole="alert"
          accessibilityHint={coverageHint}
          style={{
            ...theme.typography.bodySmall,
            color: theme.colors.success,
            paddingHorizontal: theme.space.lg,
            marginTop: theme.space.md,
          }}
        >
          語言已更新
        </Text>
      ) : null}
      {result === 'failed' ? (
        <Text
          accessibilityRole="alert"
          style={{
            ...theme.typography.bodySmall,
            color: theme.colors.danger,
            paddingHorizontal: theme.space.lg,
            marginTop: theme.space.md,
          }}
        >
          語言未更新，請再試一次。
        </Text>
      ) : null}
    </AIDetailScreen>
  );
}
