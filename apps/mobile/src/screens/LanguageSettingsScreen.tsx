import React from 'react';
import { AIDetailScreen } from '../ui/aiFirst';
import { useI18n } from '../i18n';
import { LanguageControl } from './DeviceSettingsScreen';

type Props = { navigation?: { goBack?: () => void } };

export function LanguageSettingsScreen({ navigation }: Props) {
  const { t } = useI18n();
  return (
    <AIDetailScreen title={t.settings.language} onBack={() => navigation?.goBack?.()}>
      <LanguageControl allLanguages />
    </AIDetailScreen>
  );
}
