import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { View } from 'react-native';
import { ThemeProvider } from '../../../apps/mobile/src/state/theme';
import { I18nProvider } from '../../../apps/mobile/src/i18n';
import { DeviceSettingsScreen } from '../../../apps/mobile/src/screens/DeviceSettingsScreen';
import { LanguageSettingsScreen } from '../../../apps/mobile/src/screens/LanguageSettingsScreen';

function PreferencesPreview() {
  const [languagePicker, setLanguagePicker] = useState(false);
  const navigation = {
    navigate: () => setLanguagePicker(true),
    goBack: () => setLanguagePicker(false),
  };
  return (
    <ThemeProvider>
      <I18nProvider>
        <View style={{ height: '100%', width: '100%' }}>
          {languagePicker ? (
            <LanguageSettingsScreen navigation={navigation as never} />
          ) : (
            <DeviceSettingsScreen navigation={navigation as never} route={{ name: 'DeviceSettings', key: 'preview' }} />
          )}
        </View>
      </I18nProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<PreferencesPreview />);
