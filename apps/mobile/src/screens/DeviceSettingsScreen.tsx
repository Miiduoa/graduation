import React from 'react';
import { Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AIDetailScreen, AICard, AIRow } from '../ui/aiFirst';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useI18n, LANGUAGE_OPTIONS, type Language } from '../i18n';
import { accentOptions, type Accent } from '../state/appearancePreference';
import { useThemeMode } from '../state/theme';
import type { PreAuthStackParamList } from './preAuthTypes';
import { useEffectiveFontScale } from '../ui/useEffectiveFontScale';

// N34 uses the same 14px corner for cards and choices.
const preferenceRadius = 14;

function PreferenceChoices<Value extends string>({
  options,
  selected,
  onChange,
  vertical = false,
}: {
  options: readonly { value: Value; label: string }[];
  selected: Value;
  onChange: (value: Value) => void;
  vertical?: boolean;
}) {
  useThemeVersion();
  const fontScale = useEffectiveFontScale();
  const stack = vertical || fontScale > 1.3;
  return (
    <View style={{ flexDirection: stack ? 'column' : 'row', gap: vertical ? 12 : theme.space.sm }}>
      {options.map(({ value, label }) => {
        const checked = selected === value;
        return (
          <ActionPressable
            key={value}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityState={{ checked }}
            aria-checked={checked}
            onPress={() => onChange(value)}
            style={({ pressed }) => ({
              flexGrow: stack ? 0 : 1,
              flexBasis: stack ? 'auto' : 0,
              minHeight: 48,
              minWidth: 44,
              paddingHorizontal: theme.space.sm,
              paddingVertical: theme.space.sm,
              borderRadius: preferenceRadius,
              borderWidth: 1,
              borderColor: checked ? theme.colors.accent : theme.colors.border,
              backgroundColor: checked
                ? pressed ? theme.colors.accentHover : theme.colors.accent
                : pressed ? theme.colors.surface2 : theme.colors.surface,
              justifyContent: 'center',
              alignItems: 'center',
            })}
          >
            <Text style={{ fontSize: 15, lineHeight: 24, fontWeight: '500', textAlign: 'center', color: checked ? theme.colors.onAccent : theme.colors.accent }}>
              {label}
            </Text>
          </ActionPressable>
        );
      })}
    </View>
  );
}

function PreferenceCard({ title, children }: { title: string; children: React.ReactNode }) {
  useThemeVersion();
  return (
    <AICard title={title} style={{ borderWidth: 1, borderRadius: preferenceRadius, padding: theme.space.md, marginBottom: theme.space.md }}>
      <View style={{ paddingTop: theme.space.xs, gap: theme.space.sm }}>{children}</View>
    </AICard>
  );
}

export function AccentControl() {
  const { language } = useI18n();
  const { accent, setAccent } = useThemeMode();
  return (
    <PreferenceCard title={language === 'en' ? 'Accent color' : '重點色彩'}>
      <PreferenceChoices
        selected={accent}
        onChange={setAccent}
        vertical
        options={(Object.keys(accentOptions) as Accent[]).map((value) => ({
          value,
          label: language === 'en' ? accentOptions[value].en : accentOptions[value].label,
        }))}
      />
    </PreferenceCard>
  );
}

export function LanguageControl({ allLanguages = false, onMoreLanguages, onSelect }: {
  allLanguages?: boolean;
  onMoreLanguages?: () => void;
  /** Lets a screen report whether the chosen language was actually saved. */
  onSelect?: (language: Language) => void | Promise<void>;
}) {
  const { language, setLanguage } = useI18n();
  const options = LANGUAGE_OPTIONS.filter((option) =>
    allLanguages || option.code === 'zh-TW' || option.code === 'en' || option.code === language,
  );
  return (
    <PreferenceCard title={language === 'en' ? 'Display language' : '介面語言'}>
      <PreferenceChoices<Language>
        selected={language}
        onChange={(value) => void (onSelect ? onSelect(value) : setLanguage(value))}
        vertical={allLanguages}
        options={options.map((option) => ({ value: option.code, label: option.nativeName }))}
      />
      {onMoreLanguages ? (
        <AIRow title={language === 'en' ? 'More languages' : '其他語言'} onPress={onMoreLanguages} />
      ) : null}
    </PreferenceCard>
  );
}

export function DeviceSettingsScreen({ navigation }: NativeStackScreenProps<PreAuthStackParamList, 'DeviceSettings'>) {
  const { language } = useI18n();
  const { appearanceMode, setMode } = useThemeMode();
  return (
    <AIDetailScreen testID="device-settings" title={language === 'en' ? 'Appearance and language' : '外觀與語言'} onBack={() => navigation.goBack()}>
      <View style={{ paddingTop: theme.space.md }}>
        <PreferenceCard title={language === 'en' ? 'Appearance' : '外觀'}>
          <PreferenceChoices
            selected={appearanceMode}
            onChange={setMode}
            options={[
              { value: 'system', label: language === 'en' ? 'System' : '系統' },
              { value: 'light', label: language === 'en' ? 'Light' : '淺色' },
              { value: 'dark', label: language === 'en' ? 'Dark' : '深色' },
            ] as const}
          />
        </PreferenceCard>
        <AccentControl />
        <LanguageControl onMoreLanguages={() => navigation.navigate('LanguageSettings')} />
      </View>
    </AIDetailScreen>
  );
}
