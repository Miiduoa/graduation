import React, { useCallback, useContext, useRef, useState } from 'react';
import { hasAdmittedTronClassSchoolSession } from '@campus/shared/src/tronClassSchoolSession';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { clearAllFoodPendingForAccount } from '../state/foodPersistence';

import { Alert, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { AIScreen } from '../ui/aiFirst';
import { AppActionIcon } from '../ui/AppActionIcon';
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
import { rootNavigateNested } from '../app/rootNavigation';
import { primaryTabsForRole } from '../app/primaryTabs';
import { MESSAGE_TAB } from '../app/tabsWithMessages';
import { unreadBadgeLabel, useUnreadMessagingBadge } from '../app/unreadMessagingBadge';
import type { GeneratedButtonIconId } from '../ui/generatedButtonIcons';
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
      <View style={s.rowIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {row.glyph ? (
          <Ionicons name={row.glyph} size={18} color={theme.colors.textSecondary} />
        ) : (
          <AppActionIcon name={row.icon} fallback="ionicon" size={18} color={theme.colors.textSecondary} />
        )}
      </View>
      <View style={s.rowCopy} accessible={false}>
        <Text accessible={false} style={s.rowTitle}>{row.title}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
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

function AppRow({
  appKey,
  title,
  icon,
  unread = 0,
  first,
  onPress,
  styles: s,
}: {
  appKey: string;
  title: string;
  icon: GeneratedButtonIconId;
  unread?: number;
  first?: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  return (
    <ActionPressable
      accessible
      testID={`me-app-${appKey}`}
      accessibilityRole="button"
      accessibilityLabel={unread > 0 ? `${title}，${unread} 則未讀訊息` : title}
      onPress={onPress}
      pressScale={1}
      style={({ pressed }) => [s.row, !first && s.rowBorder, pressed && s.rowPressed]}
    >
      <View style={s.rowIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <AppActionIcon name={icon} size={18} fallback="ionicon" color={theme.colors.textSecondary} />
      </View>
      <View style={s.rowCopy} accessible={false}>
        <Text accessible={false} style={s.rowTitle}>{title}</Text>
      </View>
      {unread > 0 ? (
        <View
          testID={`me-app-${appKey}-unread`}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={s.unreadBadge}
        >
          <Text style={s.unreadText}>{unreadBadgeLabel(unread)}</Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
    </ActionPressable>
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
  const { isStudent, tabs: roleTabs } = usePermissions();
  const unreadDms = useUnreadMessagingBadge();
  // 分頁列只留 今天｜nuni｜我；探索、課務（店家帳號為「店家」）與交流從這裡進入。
  const apps = primaryTabsForRole(roleTabs ?? []).apps;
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
  const monogram = displayName.charAt(0) || '帳';
  const details = [profile?.department, profile?.studentId ? `學號 ${profile.studentId}` : null]
    .filter(Boolean)
    .join(' · ');
  // Each chip reflects a verified state; nothing is shown for an unknown or missing one.
  const statusChips = [
    uid && profile ? '學校帳號 已登入' : null,
    platformReady && !unified ? 'nuni 帳號 已登入' : null,
  ].filter((chip): chip is string => Boolean(chip));
  const go = (screen: string) => () => safeNavigate(navigation, screen);
  const openRow = (row: AccountRow) => () => {
    if (row.id === 'publicSocialPage') {
      if (uid) rootNavigateNested('訊息', 'CreatorProfile', { memberUid: uid });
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
            const signedOut = await signOutWithWarning();
            if (signedOut) confirmSignedOut(signedOut);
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
    <AIScreen contentContainerStyle={s.content} bottomPadding={bottomPadding} delayContentTouches={false}>
      <View style={s.identityBlock}>
        <View style={s.identityHeader}>
          <View
            style={s.monogram}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Text style={s.monogramText}>{monogram}</Text>
          </View>
          <View style={s.identityCopy}>
            <Text
              testID="me-home"
              accessibilityRole="header"
              accessibilityLabel={displayName}
              style={s.displayName}
            >
              {displayName}
            </Text>
            {details ? <Text style={s.details}>{details}</Text> : null}
          </View>
        </View>

        <View style={s.accountMeta}>
          <Text style={s.metaLabel}>
            {auth.profileLoading ? '正在讀取帳號資料' : '目前登入帳號'}
          </Text>
          <Text style={s.metaValue}>
            {auth.user?.email || profile?.email || '尚未提供電子郵件'}
          </Text>
          {statusChips.length ? (
            <View
              testID="me-account-status"
              style={s.chips}
              accessible
              accessibilityLabel={`帳號狀態：${statusChips.join('，')}`}
            >
              {statusChips.map((chip) => (
                <StatusChip key={chip} label={chip} styles={s} />
              ))}
            </View>
          ) : null}
          {!profile && !auth.profileLoading ? (
            <View style={s.profileAlert}>
              <Text accessibilityRole="alert" style={s.profileAlertText}>
                {uid && !auth.profile
                  ? auth.error || loadFailureCopy()
                  : '目前無法讀取個人檔案，請確認登入狀態。'}
              </Text>
            </View>
          ) : null}
        </View>

        {isStudent && profile ? (
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="數位學生證，查看卡面與出示學號"
            onPress={go('StudentCard')}
            pressScale={0.985}
            style={({ pressed }) => [s.primaryCardAction, pressed && s.primaryCardActionPressed]}
          >
            <Ionicons name="id-card-outline" size={20} color={theme.colors.onAccent} />
            <View style={s.rowCopy}>
              <Text style={s.primaryCardTitle}>數位學生證</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.colors.onAccent} />
          </ActionPressable>
        ) : null}
      </View>

      {apps.length > 0 ? (
        <View style={s.section} testID="me-apps">
          <Text accessibilityRole="header" style={s.sectionTitle}>應用</Text>
          <View style={s.list}>
            {apps.map((app, index) => (
              <AppRow
                key={app.key}
                appKey={app.key}
                title={app.label}
                icon={app.icon}
                first={index === 0}
                unread={app.key === MESSAGE_TAB.key ? unreadDms : 0}
                // 切換到該分頁並保留它原本的頁面堆疊；route 仍註冊在分頁導覽中。
                onPress={() => (navigation as { navigate?: (name: string) => void } | undefined)?.navigate?.(app.key)}
                styles={s}
              />
            ))}
          </View>
        </View>
      ) : null}

      {meRowGroups.map((group) => {
        const rows = group.rows
          .filter((id) => isMeRowVisible(id, { platformReady, signedIn: !!uid }))
          .map((id) => accountRows[id]);
        return (
          <View key={group.id} style={s.section} testID={`me-group-${group.id}`}>
            <Text accessibilityRole="header" style={s.sectionTitle}>{group.title}</Text>
            <View style={s.list}>
              {rows.map((row, index) => (
                <AccountRowItem key={row.id} first={index === 0} row={row} onPress={openRow(row)} styles={s} />
              ))}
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

const createStyles = () =>
  StyleSheet.create({
    content: {
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      paddingHorizontal: 22,
      paddingTop: 20,
    },
    identityBlock: {
      paddingBottom: 20,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
      gap: 16,
    },
    identityHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },
    monogram: {
      width: 48,
      height: 48,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monogramText: {
      color: theme.colors.accent,
      fontSize: 20,
      fontWeight: '700',
    },
    identityCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    displayName: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      fontSize: 26,
      lineHeight: 34,
      fontWeight: '700',
      letterSpacing: -0.4,
    },
    details: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 20,
      fontVariant: ['tabular-nums'],
    },
    accountMeta: {
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
      gap: 3,
    },
    metaLabel: {
      color: theme.colors.muted,
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '500',
    },
    metaValue: {
      color: theme.colors.text,
      fontSize: 14,
      lineHeight: 21,
      fontWeight: '500',
    },
    chips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: theme.space.sm,
      marginTop: theme.space.sm,
    },
    chip: {
      minHeight: 28,
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.space.xs,
      paddingHorizontal: 10,
      borderRadius: theme.radius.full,
      backgroundColor: theme.colors.successSoft,
    },
    chipText: {
      color: theme.colors.text,
      fontSize: 12,
      lineHeight: 16,
      fontWeight: '600',
    },
    profileAlert: {
      marginTop: 8,
      paddingLeft: 10,
      paddingVertical: 4,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.danger,
    },
    profileAlertText: {
      color: theme.colors.muted,
      fontSize: 13,
      lineHeight: 20,
    },
    primaryCardAction: {
      minHeight: 58,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 10,
      backgroundColor: theme.colors.accent,
    },
    primaryCardActionPressed: {
      backgroundColor: theme.colors.accentHover,
    },
    primaryCardTitle: {
      color: theme.colors.onAccent,
      fontSize: 15,
      lineHeight: 21,
      fontWeight: '600',
    },
    section: {
      marginTop: theme.space.lg,
      gap: 6,
    },
    sectionTitle: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
    },
    list: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    row: {
      minHeight: 54,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 13,
      paddingHorizontal: 2,
    },
    rowBorder: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    rowIcon: {
      width: 30,
      height: 30,
      borderRadius: theme.radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.surface2,
    },
    rowCopy: {
      flex: 1,
      minWidth: 0,
    },
    rowTitle: {
      color: theme.colors.text,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '600',
    },
    signOutSection: {
      marginTop: 28,
      marginBottom: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    signOutRow: {
      minHeight: 50,
      justifyContent: 'center',
      paddingVertical: 12,
      paddingHorizontal: 2,
    },
    signOutDisabled: {
      opacity: 0.5,
    },
    signOutText: {
      color: theme.colors.danger,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '600',
    },
    rowPressed: {
      backgroundColor: theme.colors.surfaceInteractive,
    },
    unreadBadge: {
      minWidth: 20,
      height: 20,
      paddingHorizontal: 6,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.danger,
    },
    unreadText: {
      color: theme.colors.onDanger,
      fontSize: 11,
      fontWeight: '700',
    },
  });
