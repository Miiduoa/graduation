import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../ui/theme';
import { useThemeMode } from '../state/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import type { safeNavigate } from '../utils/safeNavigate';
import { CalendarScopeSwitch } from '../components/CalendarScopeSwitch';
import { PersonalImportSummary } from '../components/PersonalImportSummary';
import { CalendarPanel } from './unifiedCalendar/CalendarPanel';

type CalendarScreenProps = {
  navigation?: Parameters<typeof safeNavigate>[0];
};

export function UnifiedCalendarScreen(props: CalendarScreenProps) {
  useThemeMode();
  const styles = useThemeStyleSheet(createStyles);
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <CalendarPanel
        {...props}
        header={
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>
              校園行事曆
            </Text>
            <CalendarScopeSwitch scope="campus" />
            <PersonalImportSummary kind="events" />
          </View>
        }
      />
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.colors.bg },
    header: { gap: 12 },
    title: { fontSize: 22, fontWeight: '700', color: theme.colors.text },
  });

export default UnifiedCalendarScreen;
