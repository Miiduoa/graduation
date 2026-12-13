import React, { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { AIDetailScreen } from '../ui/aiFirst';
import { useTheme } from '../state/theme';
import { useI18n, type Language } from '../i18n';
import { LanguageControl } from './DeviceSettingsScreen';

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
  return (
    <AIDetailScreen title={t.settings.language} onBack={() => navigation?.goBack?.()}>
      <LanguageControl allLanguages onSelect={choose} />
      {result === 'saved' ? (
        <Text
          testID="language-saved"
          accessibilityRole="alert"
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
