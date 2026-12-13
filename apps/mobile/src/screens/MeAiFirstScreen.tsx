/**
 * M45 我的 (tab root, under the shared top bar): profile card with one identity status,
 * 學生證, two personal shortcuts, 任務與申請紀錄, 切換工作 and 設定. Sign-out lives in 設定.
 * Everything on the card comes from the signed-in profile and the selected school.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { AIScreen } from '../ui/aiFirst';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { useAuth } from '../state/auth';
import { useNuniSession } from '../state/nuniSession';
import { useOptionalSchool } from '../state/school';
import { safeNavigate } from '../utils/safeNavigate';
import { loadFailureCopy } from '../utils/loadFailureCopy';
import { rootNavigateNested } from '../app/rootNavigation';
import { ActionButton, ButtonPair, EntryGroup, EntryRow, PageTitle, kitSize, kitType } from '../ui/kit';
import { accountRows } from './meRowModel';
import { useWorkspaceRoles } from './workspaceRoles';
import { hasPermission } from '../services/permissions';

type IdentityState = 'loading' | 'verified' | 'unverified' | 'error' | 'signedOut';

export default function MeAiFirstScreen() {
  const s = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const auth = useAuth();
  const platform = useNuniSession();
  const schoolContext = useOptionalSchool();
  const bottomPadding = useTabBarContentBottomPadding();
  const platformReady =
    !!platform.session && !platform.loading && !platform.error && !platform.pendingLogout;
  const uid = auth.user?.uid;
  const profile = auth.profile?.uid === uid ? auth.profile : null;
  const workspaces = useWorkspaceRoles(platform, { read: Boolean(uid) || platformReady });

  // An expired school token is not a verified campus identity; it asks to confirm again.
  const identity: IdentityState = uid
    ? auth.tokenExpired
      ? 'unverified'
      : profile
      ? 'verified'
      : auth.profileLoading
        ? 'loading'
        : 'error'
    : platformReady
      ? 'unverified'
      : platform.loading || auth.loading
        ? 'loading'
        : 'signedOut';
  const signedIn = Boolean(uid) || platformReady;
  // 成就紀錄 needs achievements.view from the verified profile of this uid. No role is
  // assumed while the profile loads, belongs to another account or the token expired.
  const canViewAchievements =
    identity === 'verified' &&
    !!profile?.role &&
    hasPermission(profile.role, 'achievements.view');

  const displayName =
    profile?.displayName?.trim() ||
    auth.user?.displayName?.trim() ||
    (identity === 'signedOut' ? '尚未登入' : '我的帳號');
  const monogram = identity === 'signedOut' ? '' : displayName.charAt(0);
  const schoolName = uid ? schoolContext?.school.name?.trim() : '';
  const affiliation = [schoolName, profile?.department?.trim()].filter(Boolean).join('・');

  const go = (screen: string, params?: Record<string, unknown>) => () => {
    if (params) safeNavigate(navigation, screen, params);
    else safeNavigate(navigation, screen);
  };
  const settingsRow = accountRows.settings;

  return (
    // me-home must sit on the AIScreen ScrollView: a plain View wrapper is not an
    // iOS accessibility element, so Maestro cannot see it.
    <AIScreen
      testID="me-home"
      style={s.page}
      contentContainerStyle={s.content}
      bottomPadding={bottomPadding}
    >
      <PageTitle title="我的" />

      <View style={s.card} testID="me-profile-card">
        <View style={s.identityRow}>
          <View style={s.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {monogram ? (
              <Text style={s.monogram}>{monogram}</Text>
            ) : (
              <Ionicons name="person-outline" size={34} color={theme.colors.accent} />
            )}
          </View>
          <View style={s.identityCopy}>
            <Text accessibilityRole="header" accessibilityLabel={displayName} style={s.name}>
              {displayName}
            </Text>
            {affiliation ? <Text style={s.affiliation}>{affiliation}</Text> : null}
          </View>
        </View>

        {identity === 'verified' ? (
          <View style={s.statusRow} testID="me-identity-status" accessible accessibilityLabel="校園身分已確認">
            <Ionicons name="checkmark-circle" size={20} color={theme.colors.accent} />
            <Text style={s.statusVerified}>校園身分已確認</Text>
          </View>
        ) : identity === 'unverified' ? (
          <View style={s.statusBlock}>
            <Text testID="me-identity-status" style={s.statusPlain}>尚未確認校園身分</Text>
            <ActionButton variant="ghost" label="確認校園身分" onPress={go('SSOLogin')} />
          </View>
        ) : identity === 'loading' ? (
          <Text testID="me-identity-status" accessibilityRole="progressbar" style={s.statusMuted}>
            正在確認帳號
          </Text>
        ) : identity === 'error' ? (
          <View style={s.statusBlock}>
            <Text accessibilityRole="alert" style={s.statusError}>
              {auth.error || loadFailureCopy()}
            </Text>
            <ActionButton variant="ghost" label="重新讀取" onPress={() => void auth.refreshProfile?.()} />
          </View>
        ) : (
          <ActionButton label="登入" onPress={go('SSOLogin')} testID="me-sign-in" />
        )}
      </View>

      {uid ? (
        <EntryRow
          testID="me-student-card"
          icon="id-card-outline"
          name="學生證"
          onPress={go('StudentCard')}
        />
      ) : null}

      {signedIn ? (
        <ButtonPair>
          <ActionButton
            variant="secondary"
            label="我的收藏"
            onPress={go('Saved')}
            testID="me-saved"
          />
          <ActionButton
            variant="secondary"
            label="朋友"
            onPress={() => {
              rootNavigateNested('訊息', 'FriendsManage');
            }}
            testID="me-friends"
          />
        </ButtonPair>
      ) : null}

      <EntryGroup>
        {signedIn ? (
          <EntryRow
            testID="me-records"
            icon="document-text-outline"
            name="任務與申請紀錄"
            onPress={go('RecordsHome')}
          />
        ) : null}
        {/* Own campus posts (the social profile) are managed from 我的; the screen needs a school uid. */}
        {uid ? (
          <EntryRow
            testID="me-social-profile"
            icon="chatbubbles-outline"
            name="我的社群"
            onPress={go('MySocialProfile')}
          />
        ) : null}
        {canViewAchievements ? (
          <EntryRow
            testID="me-achievements"
            icon="trophy-outline"
            name="成就紀錄"
            onPress={go('Achievements')}
          />
        ) : null}
        {signedIn && workspaces.entries.length ? (
          <EntryRow
            testID="me-workspace-switch"
            icon="swap-horizontal-outline"
            name="切換工作"
            onPress={go('WorkspaceSwitch')}
          />
        ) : null}
        <EntryRow
          testID={settingsRow.testID}
          icon="settings-outline"
          name={settingsRow.title}
          onPress={go(settingsRow.screen)}
        />
      </EntryGroup>
    </AIScreen>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      gap: 16,
    },
    card: {
      gap: 16,
      padding: kitSize.cardPadding,
      borderRadius: kitSize.cardRadius,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    identityRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    avatar: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: theme.colors.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monogram: { ...kitType.heading, color: theme.colors.accent },
    identityCopy: { flex: 1, minWidth: 0, gap: 2 },
    name: { ...kitType.heading, color: theme.colors.text },
    affiliation: { ...kitType.small, color: theme.colors.textSecondary },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    statusBlock: { gap: 12 },
    statusVerified: { ...kitType.label, color: theme.colors.accent },
    statusPlain: { ...kitType.label, color: theme.colors.text },
    statusMuted: { ...kitType.small, color: theme.colors.textSecondary },
    statusError: { ...kitType.small, color: theme.colors.danger },
  });
