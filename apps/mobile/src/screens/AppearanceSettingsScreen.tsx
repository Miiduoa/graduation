/**
 * SV693 外觀 (release build). Only controls backed by real theme state are shown: the
 * display mode. Text size and motion stay in 無障礙設定; there is no custom accent yet.
 */
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useThemeMode } from '../state/theme';
import { PageTitle, SectionHeading, SegmentedTabs } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';

type Mode = 'system' | 'light' | 'dark';

export function AppearanceSettingsScreen() {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  const { appearanceMode, setMode } = useThemeMode();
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
