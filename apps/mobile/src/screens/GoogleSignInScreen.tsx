/**
 * M73 使用 Google 登入. One handoff card: the device account picker is the only way to
 * choose an account (the app cannot read a "current" Google account), so there is no
 * 「使用目前的帳號」 shortcut. Success is only claimed after the platform session readback.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';

import { useNuniSession } from '../state/nuniSession';
import { getGoogleCredentialCapability } from '../services/nuniGoogle';
import { Screen } from '../ui/components';
import { ActionButton, PageTitle, StatePanel, SummaryCard, kitType } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useHaptics } from '../ui/haptics';

export const GOOGLE_SIGN_IN_ERROR = '目前無法開始 Google 登入，請再試一次或改用校園帳號。';

type Nav = {
  navigate?: (screen: string, params?: Record<string, unknown>) => void;
  replace?: (screen: string, params?: Record<string, unknown>) => void;
  goBack?: () => void;
  getState?: () => { index?: number; routes?: { name?: string }[] } | undefined;
};

export function GoogleSignInScreen({ navigation }: { navigation?: Nav } = {}) {
  const routeNavigation = useNavigation() as unknown as Nav;
  const nav = navigation ?? routeNavigation;
  const auth = useNuniSession();
  const styles = useThemeStyleSheet(createStyles);
  const haptics = useHaptics();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const running = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const switchToSchoolAccount = () => {
    // Reached from 登入 nuni: go back to that form instead of stacking a second one.
    const state = nav.getState?.();
    const previous =
      state?.routes && typeof state.index === 'number' ? state.routes[state.index - 1] : undefined;
    if (previous?.name === 'SSOLogin' && nav.goBack) nav.goBack();
    else if (nav.replace) nav.replace('SSOLogin');
    else nav.navigate?.('SSOLogin');
  };
  const openAccount = () => nav.navigate?.('NuniWorkspace');

  const capability = getGoogleCredentialCapability();
  const signedIn = !!auth.session && !auth.loading && !auth.error && !auth.pendingLogout;

  const start = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const outcome = await auth.signIn();
      if (!mounted.current) return;
      // Cancelled: stay on this screen without an error.
      if (outcome === 'signed-in') {
        haptics.success();
        openAccount();
      }
    } catch {
      if (mounted.current) setError(GOOGLE_SIGN_IN_ERROR);
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <Screen noPadding>
      <ScrollView testID="google-sign-in" contentContainerStyle={styles.content}>
        <PageTitle title="使用 Google 登入" />
        {signedIn ? (
          <StatePanel
            kind="done"
            title="Google 已登入"
            primaryAction={{ label: '開始使用', onPress: openAccount }}
          />
        ) : auth.pendingLogout || auth.error ? (
          <StatePanel
            kind="error"
            title={auth.pendingLogout ? '登出尚未完成' : '目前無法確認登入狀態'}
            message={auth.error || undefined}
            primaryAction={{ label: '查看登入問題', onPress: openAccount }}
          />
        ) : !capability.available ? (
          <StatePanel kind="unavailable" title="這個版本無法使用 Google 登入" />
        ) : (
          <SummaryCard testID="google-handoff-card">
            <View style={styles.handoffHead}>
              <View
                style={styles.avatar}
                accessible={false}
                importantForAccessibility="no-hide-descendants"
              >
                <Ionicons name="person-outline" size={24} color={theme.colors.accent} />
              </View>
              <View style={styles.handoffText}>
                <Text accessibilityRole="header" style={styles.handoffTitle}>
                  選擇 Google 帳號
                </Text>
              </View>
            </View>
            {error ? (
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
                {error}
              </Text>
            ) : null}
            <ActionButton
              testID="google-sign-in-start"
              label={busy || auth.loading ? '正在前往 Google…' : '選擇 Google 帳號'}
              loading={busy || auth.loading}
              accessibilityHint="繼續登入 nuni"
              onPress={() => void start()}
            />
          </SummaryCard>
        )}
        <ActionButton
          variant="ghost"
          label="改用學校帳號"
          onPress={switchToSchoolAccount}
          disabled={busy}
        />
      </ScrollView>
    </Screen>
  );
}

const createStyles = () =>
  StyleSheet.create({
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      paddingBottom: theme.space.xl,
      gap: 20,
    },
    handoffHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    avatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.accentSoft,
    },
    handoffText: { flex: 1, minWidth: 0 },
    handoffTitle: { ...kitType.subheading, color: theme.colors.text },
    error: { ...kitType.small, color: theme.colors.danger },
  });

export default GoogleSignInScreen;
