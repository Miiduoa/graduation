import React, { useContext, useEffect, useRef, useState } from 'react';
import { hasAdmittedTronClassSchoolSession } from '@campus/shared/src/tronClassSchoolSession';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { clearAllFoodPendingForAccount } from '../state/foodPersistence';

import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActionButton, EntryGroup, EntryRow, PageTitle, SectionHeading, kitSize, kitType } from '../ui/kit';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useOptionalAccessibility } from '../state/accessibility';
import { useOptionalPreferences } from '../state/preferences';
import { useI18n, LANGUAGE_OPTIONS } from '../i18n';
import { useAuth } from '../state/auth';
import { useOptionalNuniSession } from '../state/nuniSession';
import { useThemeMode } from '../state/theme';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { useSignOutFeedback } from './useSignOutFeedback';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { safeNavigate } from '../utils/safeNavigate';
import { PrivacyDataScreen } from './PrivacyDataScreen';

type Navigation = {
  goBack?: () => void;
  navigate?: (screen: string, params?: Record<string, unknown>) => void;
};

type SettingsProps = { navigation?: Navigation; route?: { name?: string } };

/**
 * M37 設定 (Figma 2026.12): one list (通知偏好、外觀、語言、資料與隱私、說明與支援), then 登出 and the
 * assistant buttons (助理權限、持續留意、記憶). Account and device rows that Figma leaves out stay
 * below them. The legacy PrivacySettings route opens M48 隱私與資料 (one privacy surface).
 */
export default function SettingsAiFirstScreen({ navigation, route }: SettingsProps) {
  if (route?.name === 'PrivacySettings') return <PrivacyDataScreen />;
  return <SettingsContent navigation={navigation} />;
}

function SettingsContent({ navigation }: { navigation?: Navigation }) {
  const auth = useAuth();
  const confirmSignedOut = useSignOutFeedback();
  const bottomPadding = useTabBarContentBottomPadding();
  const platform = useOptionalNuniSession();
  const { appearanceMode } = useThemeMode();
  const styles = useThemeStyleSheet(createStyles);
  const uid = auth.user?.uid;
  // A cached session is not authority while refresh or logout is unresolved.
  const platformAccountStatus = platform?.pendingLogout
    ? 'logout-pending'
    : platform?.loading
      ? 'checking'
      : platform?.error
        ? 'unverified'
        : platform?.session
          ? 'ready'
          : 'guest';
  const hasPlatformSession = platformAccountStatus === 'ready';
  const platformAccountHint =
    platformAccountStatus === 'ready'
      ? '已登入 nuni 帳號'
      : platformAccountStatus === 'logout-pending'
        ? 'nuni 帳號登出尚未完成'
        : platformAccountStatus === 'checking'
          ? '正在確認登入狀態'
          : platformAccountStatus === 'unverified'
            ? '無法確認 nuni 帳號登入狀態'
            : undefined;
  // A return to the same UID is still a new identity scope after a switch.
  const schoolScope = useContext(SchoolSessionOwnerContext);
  const unified = hasPlatformSession && hasAdmittedTronClassSchoolSession(auth.user, schoolScope);
  const identity = useRef({ uid, schoolScope, unified });
  if (
    identity.current.uid !== uid ||
    identity.current.schoolScope !== schoolScope ||
    identity.current.unified !== unified
  )
    identity.current = { uid, schoolScope, unified };
  const scope = identity.current;
  const mounted = useRef(true);
  const signingOut = useRef(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<{ scope: typeof scope; message: string } | null>(
    null,
  );
  const busy = Boolean(uid && busyUid === uid);
  const accessibility = useOptionalAccessibility();
  const preferences = useOptionalPreferences();
  const { language, t } = useI18n();
  const languageLabel =
    LANGUAGE_OPTIONS.find((option) => option.code === language)?.nativeName ?? '繁體中文';
  const appearanceLabel =
    appearanceMode === 'dark' ? '深色' : appearanceMode === 'light' ? '淺色' : '跟隨系統';
  const reduceMotion =
    accessibility?.settings.reduceMotion === true || preferences?.preferences.reduceMotion === true;
  const hapticsOn = accessibility?.settings.hapticFeedback !== false;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const go = (screen: string, params?: Record<string, unknown>) => () => {
    if (typeof navigation?.navigate !== 'function') {
      throw new Error(`設定頁無法開啟「${screen}」。`);
    }
    if (params) navigation.navigate(screen, params);
    else navigation.navigate(screen);
  };
  const confirmLogout = () => {
    if (!uid || signingOut.current) return;
    const requestedUid = uid;
    const requestedScope = scope;
    const session = unified ? platform?.session : null;
    Alert.alert(
      unified ? '登出帳號' : '登出 TronClass 帳號',
      unified
        ? '將結束本次 nuni 與校園登入，不會解除帳號連結。'
        : '確定要登出 TronClass 帳號嗎？不會登出 Google 帳號。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定登出',
          style: 'destructive',
          onPress: async () => {
            if (!mounted.current || identity.current !== requestedScope || signingOut.current)
              return;
            if (
              unified &&
              (!session || !platform?.isSessionCurrent(session.platformAccountId, session.context))
            )
              return;
            signingOut.current = true;
            setBusyUid(requestedUid);
            setLogoutError(null);
            try {
              // An outcome only once the sign-out has completed; its own dialogs cover the rest.
              if (unified && session && platform) {
                // The platform logout fence hides the derived school session and prevents re-admission.
                const [result, cleanup] = await Promise.allSettled([
                  platform.logout(),
                  clearAllFoodPendingForAccount(session.platformAccountId),
                ]);
                if (result.status === 'rejected') throw result.reason;
                if (cleanup.status === 'rejected') throw cleanup.reason;
                return; // The controller reports pending/error state; resolution alone is not success.
              }
              if (await auth.signOutWithWarning()) confirmSignedOut();
            } catch {
              if (mounted.current && identity.current === requestedScope) {
                setLogoutError({ scope: requestedScope, message: '無法登出，請稍後重試。' });
              }
            } finally {
              signingOut.current = false;
              if (mounted.current) setBusyUid((value) => (value === requestedUid ? null : value));
            }
          },
        },
      ],
    );
  };

  // Who is signed in, from verified state only (main's 目前登入帳號 card, in the M47 row style).
  const profile = uid && auth.profile?.uid === uid ? auth.profile : null;
  const accountStatuses = [
    uid && profile ? 'TronClass 帳號 已登入' : null,
    unified && profile?.schoolId && !auth.profileLoading && !auth.tokenExpired && !auth.error
      ? '校園身分已確認'
      : null,
    hasPlatformSession && !unified ? 'nuni 帳號 已登入' : null,
  ].filter((status): status is string => Boolean(status));
  const accountName = uid
    ? profile?.displayName?.trim() || auth.user?.displayName?.trim() || '我的帳號'
    : hasPlatformSession
      ? 'nuni 帳號'
      : '';
  const accountLabel = accountStatuses.length
    ? `${accountName}，帳號狀態：${accountStatuses.join('，')}`
    : accountName;

  const signOutLabel = busy ? '正在登出…' : '登出';
  const signOutAccessibilityLabel = busy
    ? '正在登出…'
    : unified
      ? '登出帳號'
      : '登出 TronClass 帳號';
  const valueText = (value: string) => <Text style={styles.value}>{value}</Text>;
  // Same rule as 隱私與資料 › 服務與授權: a school account or a verified nuni account.
  const signedIn = Boolean(uid) || hasPlatformSession;
  // Cross-device memory needs the nuni account; otherwise 記得的事 lives with 持續留意 on this phone.
  const openMemory = () => {
    if (hasPlatformSession) {
      safeNavigate(navigation, 'AssistantMemory');
      return;
    }
    go('AgentPerceptionSettings')();
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        testID="settings-screen"
        style={styles.page}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
      >
        <PageTitle title={t.settings.title} />

        {accountName ? (
          <View
            testID="settings-current-account"
            collapsable={false}
            accessible
            accessibilityRole="header"
            accessibilityLabel={accountLabel}
            style={styles.account}
          >
            <Ionicons name="person-circle-outline" size={kitSize.icon} color={theme.colors.accent} />
            <Text style={styles.accountName} numberOfLines={2}>
              {accountName}
            </Text>
          </View>
        ) : null}
        {!uid ? (
          <ActionButton label="登入" testID="settings-sign-in" onPress={go('SSOLogin')} />
        ) : null}

        <EntryGroup testID="settings-main">
          {uid ? (
            <EntryRow
              testID="settings-notifications"
              icon="notifications-outline"
              name="通知偏好"
              onPress={go('NotificationSettings')}
            />
          ) : null}
          <EntryRow
            testID="settings-appearance"
            icon="color-palette-outline"
            name="外觀"
            accessibilityLabel={`外觀，${appearanceLabel}`}
            trailing={valueText(appearanceLabel)}
            onPress={go('AppearanceSettings')}
          />
          <EntryRow
            testID="settings-language"
            icon="language-outline"
            name="語言"
            accessibilityLabel={`語言，${languageLabel}`}
            trailing={valueText(languageLabel)}
            onPress={go('LanguageSettings')}
          />
          {signedIn ? (
            <EntryRow
              testID="settings-privacy"
              icon="shield-checkmark-outline"
              name="資料與隱私"
              onPress={go('PrivacyData')}
            />
          ) : null}
          <EntryRow
            testID="settings-support"
            icon="help-circle-outline"
            name="說明與支援"
            onPress={go('Support')}
          />
        </EntryGroup>

        {uid || signedIn ? (
          <View style={styles.actions}>
            {uid ? (
              <ActionButton
                variant="ghost"
                testID="settings-sign-out"
                label={signOutLabel}
                accessibilityLabel={signOutAccessibilityLabel}
                disabled={busy}
                loading={busy}
                onPress={confirmLogout}
              />
            ) : null}
            {uid && logoutError?.scope === scope ? (
              <Text testID="settings-logout-error" accessibilityRole="alert" style={styles.error}>
                {logoutError.message}
              </Text>
            ) : null}
            {signedIn ? (
              <>
                <ActionButton
                  variant="ghost"
                  testID="settings-assistant-permissions"
                  label="助理權限"
                  onPress={go('AssistantPermissions')}
                />
                <ActionButton
                  variant="ghost"
                  testID="settings-perception"
                  label="持續留意"
                  onPress={go('AgentPerceptionSettings')}
                />
                <ActionButton
                  variant="ghost"
                  testID="settings-memory"
                  label="記憶"
                  onPress={openMemory}
                />
              </>
            ) : null}
          </View>
        ) : null}

        <SectionHeading title="帳號" />
        <EntryGroup testID="settings-account">
          {uid || platform ? (
            <EntryRow
              testID="settings-login-methods"
              icon="key-outline"
              name="登入方式"
              accessibilityHint={platformAccountHint}
              onPress={go('LoginMethods')}
            />
          ) : null}
          {uid ? (
            <EntryRow
              testID="settings-profile"
              icon="person-outline"
              name="個人資料"
              onPress={go('ProfileEdit')}
            />
          ) : null}
          <EntryRow
            testID="settings-school-info"
            icon="school-outline"
            name="學校資訊"
            onPress={go('SchoolInfo')}
          />
        </EntryGroup>
        <SchoolBrowsingControl />

        <SectionHeading title="裝置" />
        <EntryGroup testID="settings-preferences">
          <EntryRow
            testID="settings-reduce-motion"
            icon="walk-outline"
            name="減少動態"
            accessibilityLabel={`減少動態，${reduceMotion ? '開啟' : '關閉'}`}
            trailing={valueText(reduceMotion ? '開啟' : '關閉')}
            onPress={go('AccessibilitySettings')}
          />
          <EntryRow
            testID="settings-haptics"
            icon="phone-portrait-outline"
            name="觸覺回饋"
            accessibilityLabel={`觸覺回饋，${hapticsOn ? '開啟' : '關閉'}`}
            trailing={valueText(hapticsOn ? '開啟' : '關閉')}
            onPress={go('AccessibilitySettings')}
          />
          <EntryRow
            testID="settings-sync-status"
            icon="sync-outline"
            name="連線與同步"
            onPress={go('SyncStatus')}
          />
        </EntryGroup>
      </ScrollView>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.colors.bg },
    page: { backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      gap: 16,
    },
    value: { ...kitType.small, color: theme.colors.textSecondary },
    account: {
      minHeight: kitSize.entryRow,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: kitSize.controlRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    accountName: { ...kitType.label, color: theme.colors.text, flex: 1, minWidth: 0 },
    actions: { gap: 12 },
    error: { ...kitType.small, color: theme.colors.danger },
  });
