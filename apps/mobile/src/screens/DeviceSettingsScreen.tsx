import React from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AIDetailScreen, AICard, AIRow } from '../ui/aiFirst';
import { SegmentedControl } from '../ui/interactive/SegmentedControl';
import { useI18n } from '../i18n';
import { accentOptions, type Accent } from '../state/appearancePreference';
import { useThemeMode } from '../state/theme';
import type { PreAuthStackParamList } from './preAuthTypes';

export function AccentControl() {
  const { language } = useI18n();
  const { accent, setAccent } = useThemeMode();
  return (
    <AICard title={language === 'en' ? 'Accent color' : '重點色彩'}>
      <SegmentedControl
        selected={accent}
        options={(Object.keys(accentOptions) as Accent[]).map((id) => ({
          id,
          label: language === 'en' ? accentOptions[id].en : accentOptions[id].label,
        }))}
        onChange={setAccent}
      />
    </AICard>
  );
}

export function DeviceSettingsScreen({
  navigation,
}: NativeStackScreenProps<PreAuthStackParamList, 'DeviceSettings'>) {
  const { language, t } = useI18n();
  const { appearanceMode, setMode } = useThemeMode();
  return (
    <AIDetailScreen title={t.settings.title} onBack={() => navigation.goBack()}>
      <AICard title={t.settings.appearance}>
        <SegmentedControl
          selected={appearanceMode}
          onChange={setMode}
          options={[
            { id: 'system', label: language === 'en' ? 'System' : '系統' },
            { id: 'light', label: t.settings.lightMode },
            { id: 'dark', label: t.settings.darkMode },
          ]}
        />
      </AICard>
      <AccentControl />
      <AIRow title={t.settings.language} onPress={() => navigation.navigate('LanguageSettings')} />
    </AIDetailScreen>
  );
}
