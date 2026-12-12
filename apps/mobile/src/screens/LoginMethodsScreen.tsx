/**
 * M65 登入方式: the school account and the Google (nuni platform) account, each read from
 * its own session. Nothing here assumes a link exists: a missing session reads 尚未連結.
 * Sign-out and account switching stay in 設定, where the unified sign-out flow lives.
 */
import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { maskStudentId } from '@campus/shared/src/studentCard';

import { useAuth } from '../state/auth';
import { useNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { getGoogleCredentialCapability } from '../services/nuniGoogle';
import { Screen } from '../ui/components';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  StatusPill,
  SummaryCard,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type Nav = { navigate?: (screen: string, params?: Record<string, unknown>) => void };

export function LoginMethodsScreen({ navigation }: { navigation?: Nav } = {}) {
  const routeNavigation = useNavigation() as unknown as Nav;
  const nav = navigation ?? routeNavigation;
  const styles = useThemeStyleSheet(createStyles);
  const { user, profile } = useAuth();
  const { school } = useSchool();
  const platform = useNuniSession();

  const schoolLinked = !!user;
  const maskedId = profile?.studentId ? maskStudentId(profile.studentId) : '';
  const platformState: 'linked' | 'unlinked' | 'unknown' =
    platform.loading || platform.error || platform.pendingLogout
      ? 'unknown'
      : platform.session
        ? 'linked'
        : 'unlinked';
  const googleAvailable = getGoogleCredentialCapability().available;
  const go = (screen: string) => () => nav.navigate?.(screen);

  return (
    <Screen noPadding>
      <ScrollView testID="login-methods" contentContainerStyle={styles.content}>
        <PageTitle title="登入方式" />

        <SummaryCard
          testID="login-methods-school"
          title="學校帳號"
          titleAccessory={
            schoolLinked ? (
              <StatusPill label="主要登入方式" tone="brand" icon={null} />
            ) : undefined
          }
          rows={
            schoolLinked
              ? [
                  { label: '學校', value: school.name || '—' },
                  { label: '帳號', value: maskedId || '—' },
                ]
              : [{ label: '學校帳號', value: '尚未連結' }]
          }
        >
          {schoolLinked ? null : (
            <ActionButton label="連結學校帳號" onPress={go('SSOLogin')} />
          )}
        </SummaryCard>

        <SummaryCard
          testID="login-methods-google"
          title="Google"
          titleAccessory={
            !schoolLinked && platformState === 'linked' ? (
              <StatusPill label="主要登入方式" tone="brand" icon={null} />
            ) : undefined
          }
          rows={[
            {
              label: '連結狀態',
              value:
                platformState === 'linked'
                  ? '已連結'
                  : platformState === 'unknown'
                    ? '待確認'
                    : googleAvailable
                      ? '尚未連結'
                      : '此版本無法連結',
              tone: platformState === 'unknown' ? 'warning' : undefined,
            },
          ]}
        >
          {platformState === 'unlinked' && googleAvailable ? (
            <ActionButton
              label="選擇 Google 帳號"
              accessibilityHint="選擇 Google 帳號後，再核對要連結的校園身分"
              onPress={go('GoogleSignIn')}
            />
          ) : platformState === 'unknown' ? (
            <ActionButton variant="secondary" label="查看登入狀態" onPress={go('NuniWorkspace')} />
          ) : null}
        </SummaryCard>

        {schoolLinked ? (
          <ActionButton
            variant="secondary"
            label="重新確認學校帳號"
            onPress={go('SSOLogin')}
          />
        ) : null}

        <EntryGroup>
          <EntryRow icon="shield-checkmark-outline" name="隱私與資料" onPress={go('PrivacyData')} />
          {schoolLinked ? (
            <EntryRow
              icon="log-out-outline"
              name="登出或切換校方帳號"
              accessibilityHint="在設定中登出目前的學校帳號"
              onPress={go('Settings')}
            />
          ) : null}
        </EntryGroup>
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
  });

export default LoginMethodsScreen;
