import React, { useCallback, useContext, useRef, useState } from 'react';
import { findSchoolById } from '@campus/shared/src/schools';
import { hasAdmittedTronClassSchoolSession } from '@campus/shared/src/tronClassSchoolSession';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { clearAllFoodPendingForAccount } from '../state/foodPersistence';

import { Alert, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { AIScreen } from '../ui/aiFirst';
import { FigmaAccountIcon } from '../components/FigmaAccountIcon';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { useAuth } from '../state/auth';
import { useNuniSession } from '../state/nuniSession';
import { usePermissions } from '../hooks/usePermissions';
import { safeNavigate } from '../utils/safeNavigate';
import { loadFailureCopy } from '../utils/loadFailureCopy';
import { rootNavigateNested, rootNavigateNested2 } from '../app/rootNavigation';
import { accountRows, isMeRowVisible, meRowGroups, type AccountRow } from './meRowModel';
import { useSignOutFeedback } from './useSignOutFeedback';

type Styles = ReturnType<typeof createStyles>;

function AccountRowItem({
  row,
  onPress,
  first,
  styles: s,
}: {
  row: AccountRow;
  onPress: () => void;
  first?: boolean;
  styles: Styles;
}) {
  return (
    <ActionPressable
      accessible
      testID={row.testID}
      accessibilityRole="button"
      accessibilityLabel={row.title}
      onPress={onPress}
      pressScale={1}
      style={({ pressed }) => [s.row, !first && s.rowBorder, pressed && s.rowPressed]}
    >
      <FigmaAccountIcon name={row.id === 'friends' ? 'people' : row.id === 'socialAndMessages' || row.id === 'socialProfile' || row.id === 'publicSocialPage' ? 'social' : row.id === 'savedEvents' ? 'calendar' : row.id === 'timetableAssistant' ? 'course' : row.id === 'profile' ? 'profile' : 'services'} />
      <View style={s.rowCopy} accessible={false}>
        <Text accessible={false} style={s.rowTitle}>{row.title}</Text>
      </View>
      <FigmaAccountIcon name="arrow" />
    </ActionPressable>
  );
}

function StatusChip({ label, styles: s }: { label: string; styles: Styles }) {
  return (
    <View style={s.chip}>
      <Ionicons name="checkmark-circle" size={14} color={theme.colors.success} />
      <Text style={s.chipText}>{label}</Text>
    </View>
  );
}

export default function MeAiFirstScreen() {
  const s = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const auth = useAuth();
  const platform = useNuniSession();
  const confirmSignedOut = useSignOutFeedback();
  const bottomPadding = useTabBarContentBottomPadding();
  const { signOutWithWarning } = auth;
  const { isStudent } = usePermissions();
  const platformReady = !!platform.session && !platform.loading && !platform.error && !platform.pendingLogout;
  const uid = auth.user?.uid;
  const profile = auth.profile?.uid === uid ? auth.profile : null;
  const schoolScope = useContext(SchoolSessionOwnerContext);
  const unified = platformReady && hasAdmittedTronClassSchoolSession(auth.user, schoolScope);
  const logoutScope = useRef({ uid, schoolScope, unified });
  if (logoutScope.current.uid !== uid || logoutScope.current.schoolScope !== schoolScope || logoutScope.current.unified !== unified)
    logoutScope.current = { uid, schoolScope, unified };
  const currentLogoutScope = logoutScope.current;
  const signingOut = useRef(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const busy = Boolean(uid && busyUid === uid);
  const displayName = profile?.displayName?.trim() || auth.user?.displayName?.trim() || '我的帳號';
  const details = [profile?.schoolId ? findSchoolById(profile.schoolId)?.name : null, profile?.department, profile?.studentId ? `學號 ${profile.studentId}` : null]
    .filter(Boolean)
    .join(' · ');
  // Each chip reflects a verified state; nothing is shown for an unknown or missing one.
  const statusChips = [
    uid && profile ? '學校帳號 已登入' : null,
    unified && uid && profile?.schoolId && !auth.profileLoading && !auth.tokenExpired && !auth.error ? '校園身分已確認' : null,
    platformReady && !unified ? 'nuni 帳號 已登入' : null,
  ].filter((chip): chip is string => Boolean(chip));
  const go = (screen: string) => () => safeNavigate(navigation, screen);
  const openRow = (row: AccountRow) => () => {
    if (row.id === 'nfcAndScan') {
      Alert.alert('NFC 與掃描', undefined, [
        ...(isStudent && profile ? [{ text: 'NFC 學生證', onPress: () => safeNavigate(navigation, 'StudentCard', { section: 'nfc' }) }] : []),
        { text: '掃描 QR 碼', onPress: () => safeNavigate(navigation, 'QRCode', { openScanMode: true }) },
        { text: '取消', style: 'cancel' },
      ]);
      return;
    }
    if (row.id === 'socialAndMessages') { rootNavigateNested2('我的', '訊息', 'CampusSocialScreen'); return; }
    if (row.id === 'friends') { rootNavigateNested2('我的', '訊息', 'FriendsManage'); return; }
    if (row.id === 'dorm') { rootNavigateNested2('助理', '校園', 'Dormitory'); return; }
    if (row.id === 'assistantAwareness') { rootNavigateNested('助理', 'AssistantAwareness'); return; }
    if (row.id === 'assistantMemory') { rootNavigateNested('助理', 'AssistantMemory'); return; }
    if (row.id === 'publicSocialPage') {
      if (uid) rootNavigateNested2('我的', '訊息', 'CreatorProfile', { memberUid: uid });
      return;
    }
    if (!row.screen) return;
    if (row.params) safeNavigate(navigation, row.screen, row.params);
    else safeNavigate(navigation, row.screen);
  };

  const confirmLogout = useCallback(() => {
    if (!uid || signingOut.current) return;
    const requestedUid = uid;
    const session = unified ? platform.session : null;
    Alert.alert(unified ? '登出帳號' : '登出學校帳號', unified ? '將結束本次 nuni 與校園登入，不會解除帳號連結。' : '確定要登出學校帳號嗎？Google 帳號會保留登入。', [
      { text: '取消', style: 'cancel' },
      {
        text: '確定登出',
        style: 'destructive',
        onPress: async () => {
          if (logoutScope.current !== currentLogoutScope || signingOut.current) return;
          if (unified && (!session || !platform.isSessionCurrent(session.platformAccountId, session.context))) return;
          signingOut.current = true;
          setBusyUid(requestedUid);
          try {
            // An outcome only once the sign-out has actually completed; failures explain themselves.
            if (unified && session) {
              // The platform logout fence hides the derived school session and prevents re-admission.
              const [result, cleanup] = await Promise.allSettled([
                platform.logout(), clearAllFoodPendingForAccount(session.platformAccountId),
              ]);
              if (result.status === 'rejected') throw result.reason;
              if (cleanup.status === 'rejected') throw cleanup.reason;
              return; // The controller reports pending/error state; resolution alone is not success.
            }
            if (await signOutWithWarning()) confirmSignedOut();
          } catch {
            if (logoutScope.current === currentLogoutScope) Alert.alert('無法登出', '請稍後重試。');
          } finally {
            signingOut.current = false;
            setBusyUid((value) => (value === requestedUid ? null : value));
          }
        },
      },
    ]);
  }, [uid, currentLogoutScope, unified, platform, signOutWithWarning, confirmSignedOut]);

  return (
    // me-home must sit on the ScrollView (like explore-screen): a plain View
    // wrapper is not an iOS accessibility element, so Maestro cannot see it.
    <AIScreen
      testID="me-home"
      contentContainerStyle={s.content}
      bottomPadding={bottomPadding}
      delayContentTouches={false}
    >
      <Text accessibilityRole="header" style={s.pageTitle}>我的</Text>
      <View style={s.identityBlock}>
        <View style={s.identityCopy}>
          <Text accessibilityRole="header" accessibilityLabel={displayName} style={s.displayName}>{displayName}</Text>
          {details ? <Text style={s.details}>{details}</Text> : null}
        </View>
        {!profile ? <Text accessibilityRole={auth.profileLoading ? undefined : 'alert'} style={s.profileAlertText}>
          {auth.profileLoading ? '正在讀取帳號資料' : uid && !auth.profile ? auth.error || loadFailureCopy() : '目前無法讀取個人檔案，請確認登入狀態。'}
        </Text> : null}
        <View style={s.list}>
          {isStudent && profile ? <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="數位學生證，查看卡面與出示學號"
            onPress={go('StudentCard')}
            pressScale={1}
            style={({ pressed }) => [s.row, pressed && s.rowPressed]}
          >
            <FigmaAccountIcon name="profile" />
            <Text style={[s.rowTitle, s.rowCopy]}>數位學生證</Text>
            <FigmaAccountIcon name="arrow" />
          </ActionPressable> : null}
          <AccountRowItem row={accountRows.nfcAndScan} onPress={openRow(accountRows.nfcAndScan)} styles={s} />
          <AccountRowItem row={accountRows.schoolAccount} onPress={openRow(accountRows.schoolAccount)} styles={s} />
        </View>
      </View>

      {meRowGroups.map((group) => {
        const rows = group.rows
          .filter((id) => isMeRowVisible(id, { platformReady, signedIn: !!uid }))
          .map((id) => accountRows[id]);
        return (
          <View key={group.id} style={s.section} testID={`me-group-${group.id}`}>
            <Text accessibilityRole="header" style={s.sectionTitle}>{group.title}</Text>
            {group.id === 'account' ? <View style={s.accountMeta}>
              <Text style={s.metaValue}>{auth.user?.email || profile?.email || '尚未提供電子郵件'}</Text>
              {statusChips.length ? <View testID="me-account-status" style={s.chips} accessible accessibilityLabel={`帳號狀態：${statusChips.join('，')}`}>
                {statusChips.map(chip => <StatusChip key={chip} label={chip} styles={s} />)}
              </View> : null}
            </View> : null}
            <View style={s.list}>
              {rows.map((row, index) => <AccountRowItem key={row.id} first={index === 0} row={row} onPress={openRow(row)} styles={s} />)}
            </View>
          </View>
        );
      })}

      <View style={s.signOutSection}>
        <ActionPressable
          testID="me-school-sign-out"
          accessibilityRole="button"
          accessibilityLabel={busy ? '正在登出…' : unified ? '登出帳號' : '登出學校帳號'}
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          onPress={busy ? undefined : confirmLogout}
          pressScale={1}
          style={({ pressed }) => [
            s.signOutRow,
            busy && s.signOutDisabled,
            pressed && !busy && s.rowPressed,
          ]}
        >
          <Text style={s.signOutText}>{busy ? '正在登出…' : unified ? '登出帳號' : '登出學校帳號'}</Text>
        </ActionPressable>
      </View>
    </AIScreen>
  );
}

const createStyles = () => StyleSheet.create({
  content: {
    width: '100%', maxWidth: 680, alignSelf: 'center',
    paddingHorizontal: theme.layout.screenHorizontalPadding,
    paddingTop: theme.layout.contentPaddingTop,
  },
  pageTitle: { fontFamily: pageTitleFont, color: theme.colors.text, fontSize: 20, lineHeight: 30, fontWeight: '700', marginBottom: theme.space.lg },
  identityBlock: {
    padding: theme.layout.cardPadding, borderWidth: 1, borderColor: theme.colors.border,
    borderRadius: 14, backgroundColor: theme.colors.surface, gap: theme.space.md,
  },
  identityCopy: { minWidth: 0, gap: theme.space.sm },
  displayName: { color: theme.colors.text, fontSize: 17, lineHeight: 26, fontWeight: '600' },
  details: { color: theme.colors.text, fontSize: 16, lineHeight: 26 },
  accountMeta: { gap: theme.space.sm },
  metaValue: { color: theme.colors.text, fontSize: 16, lineHeight: 26 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm },
  chip: {
    minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: theme.space.xs,
    paddingHorizontal: 10, borderRadius: theme.radius.full, backgroundColor: theme.colors.successSoft,
  },
  chipText: { color: theme.colors.text, fontSize: 13, lineHeight: 22, fontWeight: '500' },
  profileAlertText: { color: theme.colors.danger, fontSize: 16, lineHeight: 26 },
  section: {
    marginTop: theme.space.md, padding: theme.layout.cardPadding,
    gap: theme.space.sm, borderWidth: 1, borderColor: theme.colors.border,
    borderRadius: 14, backgroundColor: theme.colors.surface,
  },
  sectionTitle: { color: theme.colors.text, fontSize: 17, lineHeight: 26, fontWeight: '600' },
  list: { gap: 2 },
  row: {
    minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: theme.space.sm,
    paddingVertical: 12, paddingHorizontal: 12, borderRadius: theme.radius.sm,
  },
  rowBorder: {},
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: { color: theme.colors.text, fontSize: 15, lineHeight: 24, fontWeight: '500' },
  signOutSection: {
    marginTop: theme.space.md, marginBottom: theme.space.sm, borderWidth: 1,
    borderColor: theme.colors.border, borderRadius: 14, backgroundColor: theme.colors.surface,
  },
  signOutRow: { minHeight: 52, justifyContent: 'center', alignItems: 'center', padding: theme.space.md },
  signOutDisabled: { opacity: 0.5 },
  signOutText: { color: theme.colors.danger, fontSize: 15, lineHeight: 24, fontWeight: '500' },
  rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
});
