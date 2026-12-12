import { NextClassLiveActivitySetting } from '../widgets/NextClassLiveActivitySetting';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { hasAdmittedTronClassSchoolSession } from '@campus/shared/src/tronClassSchoolSession';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { clearAllFoodPendingForAccount } from '../state/foodPersistence';

import { Alert, Linking, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { AIDetailScreen, AISection, AIRow, AICard, AIButton, aiTokens } from '../ui/aiFirst';
import { SegmentedControl } from '../ui/interactive/SegmentedControl';
import { useAuth } from '../state/auth';
import { useOptionalNuniSession } from '../state/nuniSession';
import { AccentControl } from './DeviceSettingsScreen';
import { useI18n } from '../i18n';
import { useThemeMode } from '../state/theme';
import { getLegalUrl } from '../services/release';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { AgentAwarenessSettings } from '../components/AgentAwarenessSettings';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { useSignOutFeedback } from './useSignOutFeedback';

type Navigation = { goBack?: () => void; navigate?: (screen: string, params?: Record<string, unknown>) => void };

export default function SettingsAiFirstScreen({
  navigation,
  route,
}: { navigation?: Navigation; route?: { name?: string } }) {
  const auth = useAuth();
  const confirmSignedOut = useSignOutFeedback();
  const bottomPadding = useTabBarContentBottomPadding();
  const platform = useOptionalNuniSession();
  const { t } = useI18n();
  const { mode, appearanceMode, setMode } = useThemeMode();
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
  const platformAccountSubtitle = platformAccountStatus === 'ready'
    ? '已登入 nuni 帳號；管理學校資格與連線狀態'
    : platformAccountStatus === 'logout-pending'
      ? '登出尚未完成；前往帳號管理重試'
      : platformAccountStatus === 'checking'
        ? '正在確認登入狀態'
        : platformAccountStatus === 'unverified'
          ? '無法確認登入狀態；前往帳號管理重試'
          : '登入 nuni 帳號或管理學校資格';
  const accountHeading = uid
    ? '目前登入帳號'
    : platformAccountStatus === 'logout-pending'
      ? 'nuni 帳號登出處理中'
      : platformAccountStatus === 'checking'
        ? '正在確認 nuni 帳號'
        : platformAccountStatus === 'unverified'
          ? '無法確認 nuni 帳號'
          : hasPlatformSession
            ? 'nuni 帳號已登入'
            : '尚未登入';
  const accountDescription = hasPlatformSession
    ? '尚未登入學校帳號'
    : platformAccountStatus === 'logout-pending'
      ? '請完成 nuni 帳號登出後再使用助理權限。'
      : platformAccountStatus === 'checking'
        ? '正在確認登入狀態，學校登入仍可使用。'
        : platformAccountStatus === 'unverified'
          ? '請確認連線，並前往 Google 帳號與連線管理登入狀態。'
          : '';
  const profile = auth.profile?.uid === uid ? auth.profile : null;
  // A return to the same UID is still a new identity scope after a switch.
  const schoolScope = useContext(SchoolSessionOwnerContext);
  const unified = hasPlatformSession && hasAdmittedTronClassSchoolSession(auth.user, schoolScope);
  const identity = useRef({ uid, schoolScope, unified });
  if (identity.current.uid !== uid || identity.current.schoolScope !== schoolScope || identity.current.unified !== unified)
    identity.current = { uid, schoolScope, unified };
  const scope = identity.current;
  const mounted = useRef(true);
  const signingOut = useRef(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const legalRequest = useRef(0);
  const [legalError, setLegalError] = useState<{ scope: typeof scope; message: string } | null>(null);
  const [logoutError, setLogoutError] = useState<{ scope: typeof scope; message: string } | null>(null);
  const busy = Boolean(uid && busyUid === uid);
  const version = Constants.expoConfig?.version;
  const privacyUrl = getLegalUrl('privacy');
  const termsUrl = getLegalUrl('terms');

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
  const openLegal = async (url: string | null) => {
    if (!url) return;
    const requestedScope = scope;
    const request = ++legalRequest.current;
    setLegalError(null);
    try {
      await Linking.openURL(url);
    } catch {
      if (mounted.current && identity.current === requestedScope && legalRequest.current === request) {
        setLegalError({ scope: requestedScope, message: '無法開啟網頁，請確認網路連線後重試。' });
      }
    }
  };

  const confirmLogout = () => {
    if (!uid || signingOut.current) return;
    const requestedUid = uid;
    const requestedScope = scope;
    const session = unified ? platform?.session : null;
    Alert.alert(unified ? '登出帳號' : '登出學校帳號', unified ? '將結束本次 nuni 與校園登入，不會解除帳號連結。' : '確定要登出學校帳號嗎？不會登出 Google 帳號。', [
      { text: '取消', style: 'cancel' },
      {
        text: '確定登出',
        style: 'destructive',
        onPress: async () => {
          if (!mounted.current || identity.current !== requestedScope || signingOut.current) return;
          if (unified && (!session || !platform?.isSessionCurrent(session.platformAccountId, session.context))) return;
          signingOut.current = true;
          setBusyUid(requestedUid);
          setLogoutError(null);
          try {
            // An outcome only once the sign-out has completed; its own dialogs cover the rest.
            if (unified && session && platform) {
              // The platform logout fence hides the derived school session and prevents re-admission.
              const [result, cleanup] = await Promise.allSettled([
                platform.logout(), clearAllFoodPendingForAccount(session.platformAccountId),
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
    ]);
  };

  const dataActions = (
    <>
      <AIRow
        testID="settings-blocked-users"
        title="已封鎖的對象"
        hint="查看你封鎖的人，或移除封鎖"
        onPress={go('BlockedUsers')}
      />
      <AIRow
        testID="settings-export-data"
        title="匯出我的資料"
        onPress={go('DataExport')}
      />
    </>
  );
  const legalActions = (
    <>
      <AIRow
        title="服務條款"
        tag={termsUrl ? undefined : '暫無連結'}
        tagTone="warning"
        disabled={!termsUrl}
        onPress={() => void openLegal(termsUrl)}
      />
      <AIRow
        title="隱私政策"
        tag={privacyUrl ? undefined : '暫無連結'}
        tagTone="warning"
        disabled={!privacyUrl}
        onPress={() => void openLegal(privacyUrl)}
      />
      {legalError?.scope === scope ? (
        <Text testID="settings-legal-error" accessibilityRole="alert" style={{ color: aiTokens.danger, padding: 12 }}>
          {legalError.message}
        </Text>
      ) : null}
    </>
  );
  const deleteAction = (
    <AIRow
      title="刪除帳號"
      disabled={busy}
      onPress={go('AccountDeletion')}
    />
  );

  if (route?.name === 'PrivacySettings') {
    return (
      <AIDetailScreen
        title="隱私與資料"
        bottomPadding={bottomPadding}
        onBack={() => navigation?.goBack?.()}
      >
        {uid ? (
          <>
            <AISection title="目前使用的資料">
              <AIRow title="課程與作業" tag="學校連線" static />
              <AIRow title="校園動態" tag="依公開範圍" static />
              <AIRow title="助理權限" hint="送出操作前，逐次核對內容" onPress={go('AssistantPermissions')} />
            </AISection>
            <AISection title="資料權利">{dataActions}</AISection>
          </>
        ) : null}
        <AISection title="政策">{legalActions}</AISection>
        {uid ? <AISection title="帳號管理">{deleteAction}</AISection> : null}
      </AIDetailScreen>
    );
  }

  return (
    <AIDetailScreen
      testID="settings-screen"
      title={t.settings.title}
      keyboardShouldPersistTaps="handled"
      bottomPadding={bottomPadding}
      onBack={() => navigation?.goBack?.()}
    >
      <AICard
        title={accountHeading}
        titleTestID="settings-current-account"
      >
        <View style={{ gap: 8 }}>
          {uid || accountDescription ? (
            <Text style={{ color: aiTokens.text, fontSize: 17, fontWeight: '600' }}>
              {uid
                ? profile?.displayName?.trim() || auth.user?.displayName?.trim() || '我的帳號'
                : accountDescription}
            </Text>
          ) : null}
          {uid ? (
            <Text style={{ color: aiTokens.muted, lineHeight: 22 }}>
              {auth.user?.email || profile?.email || '尚未提供電子郵件'}
            </Text>
          ) : (
            <>
              {hasPlatformSession ? (
                <Text style={{ color: aiTokens.muted, lineHeight: 22 }}>
                  仍可管理助理權限；登入學校帳號後可管理校園個人資料。
                </Text>
              ) : null}
              <AIButton label="學校登入" onPress={go('SSOLogin')} />
            </>
          )}
        </View>
      </AICard>

      {platform ? (
        <AIRow
          testID="settings-google-account"
          title="Google 帳號與連線"
          subtitle={platformAccountSubtitle}
          onPress={go('NuniWorkspace', { tab: 'account' })}
        />
      ) : null}

      {uid && Constants.expoConfig?.extra?.release?.features?.widgets === true ? (
        <NextClassLiveActivitySetting />
      ) : null}

      <AISection title="校園">
        <SchoolBrowsingControl />
      </AISection>

      <AISection title={t.settings.appearance}>
        <AICard title="介面主題">
          <View style={{ gap: 12 }}>
            <Text style={{ color: aiTokens.muted }}>
              目前使用{mode === 'dark' ? '深色' : '淺色'}模式。
            </Text>
            <SegmentedControl
              selected={appearanceMode}
              options={[
                { id: 'system', label: '跟隨系統' },
                { id: 'light', label: '淺色' },
                { id: 'dark', label: '深色' },
              ]}
              onChange={setMode}
            />
          </View>
        </AICard>
        <AccentControl />
        <AIRow
          testID="settings-accessibility"
          title="無障礙設定"
          hint="查看裝置輔助功能與閱讀設定"
          onPress={go('AccessibilitySettings')}
        />
        <AIRow
          testID="settings-language"
          title={t.settings.language}
          onPress={go('LanguageSettings')}
        />
      </AISection>

      {uid || hasPlatformSession ? (
        <AISection title="AI 助理">
          <AIRow
            title="nuni 注意到"
            hint="只在這支手機：留意課表、截止與你交代的事。調整留意、提醒與系統通知"
            onPress={go('AgentPerceptionSettings')}
          />
          {hasPlatformSession ? <AgentAwarenessSettings /> : null}
          <AIRow
            title="助理權限"
            hint="逐項開關助理可執行的代辦動作（預設開啟，每次執行仍需確認）"
            onPress={go('AssistantPermissions')}
          />
        </AISection>
      ) : null}

      {uid ? (
        <>
          <AISection title="通知與個人資料">
            <AIRow title="隱私與資料" onPress={go('PrivacySettings')} />
            <AIRow
              title="通知設定"
              onPress={go('NotificationSettings')}
            />
            <AIRow
              title="個人資料"
              onPress={go('ProfileEdit')}
            />
            {dataActions}
          </AISection>
          <AICard title="學校帳號與密碼">
            <Text style={{ color: aiTokens.muted, lineHeight: 22 }}>
              學校帳號的密碼由校方管理。如需變更或重設，請使用學校帳號服務。
            </Text>
          </AICard>
        </>
      ) : null}

      <AISection title="關於 nuni">
        {version ? <AIRow title="版本" tag={version} static /> : null}
        {legalActions}
        <AIRow title="意見回饋" onPress={go('Feedback')} />
      </AISection>

      {uid ? (
        <AISection title="帳號管理">
          <AIRow
            title={busy ? '正在登出…' : unified ? '登出帳號' : '登出學校帳號'}
            disabled={busy}
            onPress={confirmLogout}
          />
          {logoutError?.scope === scope ? (
            <Text testID="settings-logout-error" accessibilityRole="alert" style={{ color: aiTokens.danger, padding: 12 }}>
              {logoutError.message}
            </Text>
          ) : null}
          {deleteAction}
        </AISection>
      ) : null}
    </AIDetailScreen>
  );
}
