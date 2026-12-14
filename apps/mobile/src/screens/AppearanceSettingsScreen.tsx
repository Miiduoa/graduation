/**
 * SV693 外觀 (release build). Only controls backed by real state are shown: the
 * display mode and 字體大小 (stored with the accessibility settings, applied to
 * the shared typography scale). Motion stays in 無障礙設定.
 */
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useThemeMode } from '../state/theme';
import { useOptionalAccessibility, type TextSize } from '../state/accessibility';
import { PageTitle, SectionHeading, SegmentedTabs } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';

type Mode = 'system' | 'light' | 'dark';

export function AppearanceSettingsScreen() {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  const { appearanceMode, setMode } = useThemeMode();
  const accessibility = useOptionalAccessibility();
  return (
    <ScrollView
      testID="appearance-settings"
      style={s.page}
      contentContainerStyle={[s.content, { paddingBottom: bottomPadding }]}
    >
      <PageTitle title="外觀" />
      <SectionHeading title="顯示模式" />
      <SegmentedTabs<Mode>
        testID="appearance-mode"
        accessibilityLabel="顯示模式"
        tabs={[
          { id: 'system', label: '跟隨系統' },
          { id: 'light', label: '淺色' },
          { id: 'dark', label: '深色' },
        ]}
        selected={appearanceMode as Mode}
        onSelect={(mode) => setMode(mode)}
      />
      {accessibility ? (
        <>
          <SectionHeading title="字體大小" />
          <SegmentedTabs<TextSize>
            testID="appearance-text-size"
            accessibilityLabel="字體大小"
            tabs={[
              { id: 'small', label: '小' },
              { id: 'medium', label: '中' },
              { id: 'large', label: '大' },
              { id: 'xlarge', label: '特大' },
            ]}
            selected={accessibility.settings.textSize}
            onSelect={(size) => accessibility.updateSetting('textSize', size)}
          />
        </>
      ) : null}
    </ScrollView>
  );
}

export default AppearanceSettingsScreen;

const createStyles = () =>
  StyleSheet.create({
    page: { backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      gap: 16,
    },
  });
