/**
 * M48 隱私與資料, plus its two hubs: 資料權利 (export / delete) and 服務與授權 (SV710).
 * Rows show real connection state only; the Figma write-confirmation line is not a setting
 * here, so it is not shown. Saved preferences come from the on-device assistant memory.
 */
import React, { useContext, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { hasAdmittedTronClassSchoolSession } from '@campus/shared/src/tronClassSchoolSession';
import { useAuth } from '../state/auth';
import { useOptionalNuniSession } from '../state/nuniSession';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { useOptionalAgentPerception } from '../state/agentPerceptionContext';
import { AgentAwarenessSettings } from '../components/AgentAwarenessSettings';
import { safeNavigate } from '../utils/safeNavigate';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  StatePanel,
  SummaryCard,
  kitType,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useLegalLinks } from './useLegalLinks';

function usePlatformReady() {
  const platform = useOptionalNuniSession();
  return {
    platform,
    ready: !!platform?.session && !platform.loading && !platform.error && !platform.pendingLogout,
  };
}

function useIdentityScope(uid: string | undefined) {
  const schoolScope = useContext(SchoolSessionOwnerContext);
  const identity = useRef({ uid, schoolScope });
  if (identity.current.uid !== uid || identity.current.schoolScope !== schoolScope)
    identity.current = { uid, schoolScope };
  return { scope: identity.current, schoolScope };
}

function Page({ testID, children }: { testID: string; children: React.ReactNode }) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  return (
    <ScrollView
      testID={testID}
      style={s.page}
      contentContainerStyle={[s.content, { paddingBottom: bottomPadding }]}
    >
      {children}
    </ScrollView>
  );
}

function SavedPreferences({ onManage }: { onManage: () => void }) {
  const s = useThemeStyleSheet(createStyles);
  const perception = useOptionalAgentPerception();
  if (!perception) return null;
  const memories = perception.state?.memories ?? [];
  const latest = [...memories].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return (
    <SummaryCard title="已保存的偏好" testID="privacy-saved-preferences">
      {!perception.ready ? (
        <Text accessibilityRole="progressbar" style={s.muted}>
          正在讀取保存內容
        </Text>
      ) : latest ? (
        <Text style={s.body}>{latest.text}</Text>
      ) : (
        <Text style={s.body}>尚未保存偏好</Text>
      )}
      <ActionButton variant="secondary" label="管理保存內容" onPress={onManage} />
    </SummaryCard>
  );
}

export function PrivacyDataScreen() {
  const s = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const auth = useAuth();
  const uid = auth.user?.uid;
  const { platform, ready } = usePlatformReady();
  const { scope, schoolScope } = useIdentityScope(uid);
  const legal = useLegalLinks(scope);
  const schoolConnected = ready && hasAdmittedTronClassSchoolSession(auth.user, schoolScope);
  const go = (screen: string, params?: Record<string, unknown>) => () => {
    if (params) safeNavigate(navigation, screen, params);
    else safeNavigate(navigation, screen);
  };

  const dataRows = [
    ...(uid || ready
      ? [{ label: '課程與作業', value: schoolConnected ? '學校連線' : '未連線' }]
      : []),
    ...(uid ? [{ label: '校園動態', value: '依公開範圍' }] : []),
  ];

  return (
    <Page testID="privacy-data">
      <PageTitle title="隱私與資料" />
      {dataRows.length ? (
        <SummaryCard title="目前使用的資料" rows={dataRows} testID="privacy-data-use" />
      ) : null}
      <SavedPreferences onManage={go('AgentPerceptionSettings')} />

      <SectionHeading title="資料權利" />
      <EntryGroup>
        {uid ? (
          <EntryRow
            testID="privacy-data-rights"
            icon="download-outline"
            name="申請匯出與刪除資料"
            onPress={go('DataRights')}
          />
        ) : null}
        {uid || ready ? (
          <EntryRow
            testID="privacy-services"
            icon="options-outline"
            name="服務與授權"
            onPress={go('ServicesAuthorization')}
          />
        ) : null}
        <EntryRow
          testID="privacy-policy"
          icon="document-lock-outline"
          name="隱私權政策"
          external={Boolean(legal.urls.privacy)}
          disabled={!legal.urls.privacy}
          accessibilityHint={legal.urls.privacy ? undefined : '使用文件連結尚未提供'}
          onPress={() => void legal.open('privacy')}
        />
      </EntryGroup>
      {!legal.urls.privacy ? <Text style={s.muted}>使用文件連結尚未提供</Text> : null}
      {legal.error ? (
        <Text testID="privacy-legal-error" accessibilityRole="alert" style={s.error}>
          {legal.error}
        </Text>
      ) : null}
      {platform ? (
        <ActionButton
          variant="secondary"
          testID="privacy-school-connection"
          label="管理學校連線"
          onPress={go('NuniWorkspace', { tab: 'account' })}
        />
      ) : null}
    </Page>
  );
}

/** 資料權利: the SV703 list. Each destination keeps its own states (SV741–763). */
export function DataRightsScreen() {
  const navigation = useNavigation();
  const auth = useAuth();
  const go = (screen: string) => () => {
    safeNavigate(navigation, screen);
  };
  return (
    <Page testID="data-rights">
      <PageTitle title="申請匯出與刪除資料" />
      {auth.user ? (
        <EntryGroup>
          <EntryRow
            testID="settings-export-data"
            icon="download-outline"
            name="匯出我的資料"
            onPress={go('DataExport')}
          />
          <EntryRow
            testID="settings-blocked-users"
            icon="person-remove-outline"
            name="已封鎖的對象"
            onPress={go('BlockedUsers')}
          />
          <EntryRow
            testID="settings-delete-account"
            icon="trash-outline"
            name="刪除帳號"
            danger
            onPress={go('AccountDeletion')}
          />
        </EntryGroup>
      ) : (
        <StatePanel
          kind="unavailable"
          title="登入後才能申請"
          primaryAction={{ label: '登入', onPress: go('SSOLogin') }}
        />
      )}
    </Page>
  );
}

/** SV710 服務與授權: assistant permissions and what nuni keeps an eye on. */
export function ServicesAuthorizationScreen() {
  const navigation = useNavigation();
  const auth = useAuth();
  const { ready } = usePlatformReady();
  const go = (screen: string) => () => {
    safeNavigate(navigation, screen);
  };
  const signedIn = Boolean(auth.user) || ready;
  return (
    <Page testID="services-authorization">
      <PageTitle title="服務與授權" />
      {signedIn ? (
        <EntryGroup>
          <EntryRow
            testID="services-assistant-permissions"
            icon="hand-left-outline"
            name="助理權限"
            onPress={go('AssistantPermissions')}
          />
          <EntryRow
            testID="services-perception"
            icon="eye-outline"
            name="nuni 注意到"
            accessibilityHint="只在這支手機留意課表、截止與你交代的事"
            onPress={go('AgentPerceptionSettings')}
          />
        </EntryGroup>
      ) : (
        <StatePanel
          kind="unavailable"
          title="登入後才能管理授權"
          primaryAction={{ label: '登入', onPress: go('SSOLogin') }}
        />
      )}
      {ready ? (
        <View>
          <AgentAwarenessSettings />
        </View>
      ) : null}
    </Page>
  );
}

export default PrivacyDataScreen;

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
    body: { ...kitType.label, color: theme.colors.text },
    muted: { ...kitType.small, color: theme.colors.textSecondary },
    error: { ...kitType.small, color: theme.colors.danger },
  });
