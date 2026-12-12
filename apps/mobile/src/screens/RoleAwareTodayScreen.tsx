import { pageTitleFont } from '../ui/styles';
import React, { useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DormStaffHome } from './DormStaffHome';
import ShopDockScreen from './ShopDockScreen';
import StudentTodayScreen, { TodayLoadingScreen } from './StudentTodayScreen';
import { DisclosureChevron } from '../components/DisclosureChevron';
import TeacherTodayScreen from './TeacherTodayScreen';
import { useAuth } from '../state/auth';
import { AIButton, AIScreen } from '../ui/aiFirst';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useAnimateNextLayout } from '../ui/motion';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { UnavailableFeatureScreen, type ServiceScreenProps } from './UnavailableFeatureScreen';
import { resolveDashboardRole, type ResolvedDashboardRole } from '../services/dashboardRole';
import { isSchoolLoginEntryAvailable } from '../services/schoolLoginAvailability';
import {
  roleWorkspaceFlow,
  ROLE_DAILY_ACTIONS,
  type RoleWorkspaceAction,
} from '../services/roleWorkspaceFlow';
import { canManageSchoolContent } from '../ui/SchoolManagementGuard';
import { safeNavigate } from '../utils/safeNavigate';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { WorkspaceStart } from '../components/WorkspaceStart';
import { workspaceContextForRole } from '../services/workspaceEntry';
export { resolveDashboardRole, type ResolvedDashboardRole } from '../services/dashboardRole';

function RoleWorkflow({
  role,
  navigation,
  children,
}: ServiceScreenProps & {
  role: ResolvedDashboardRole;
  children?: React.ReactNode;
}) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  const auth = useAuth();
  const [dailyOpen, setDailyOpen] = useState(false);
  const animateNext = useAnimateNextLayout();
  const flow = roleWorkspaceFlow(role, auth.profile?.role, canManageSchoolContent(auth));
  const open = (action: RoleWorkspaceAction) => safeNavigate(navigation, action.route, action.params);
  const daily = ROLE_DAILY_ACTIONS.filter(
    (action) =>
      action.route !== flow.primary.route && !flow.next.some((next) => next.route === action.route),
  );
  const row = (action: RoleWorkspaceAction) => (
    <ActionPressable
      key={action.route}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      onPress={() => open(action)}
      pressScale={1}
      style={({ pressed }) => [s.row, pressed && s.rowPressed]}
    >
      <Text style={s.rowTitle}>{action.label}</Text>
      <Text style={s.arrow} accessibilityElementsHidden importantForAccessibility="no">
        ›
      </Text>
    </ActionPressable>
  );
  return (
    <AIScreen bottomPadding={bottomPadding}>
      <View style={s.heading}>
        <Text accessibilityRole="header" style={s.title}>
          {flow.title}
        </Text>
      </View>
      <View style={s.start}>
        <WorkspaceStart
          navigation={navigation}
          scope={JSON.stringify([auth.user?.uid, auth.profile?.schoolId, role])}
          workContext={workspaceContextForRole(role)}
        />
      </View>
      {children}
      <View style={s.section}>
        <Text accessibilityRole="header" style={s.sectionTitle}>
          常用功能
        </Text>
        <AIButton label={flow.primary.label} onPress={() => open(flow.primary)} />
        <View>{flow.next.map(row)}</View>
      </View>
      <View style={s.section}>
        <ActionPressable
          accessibilityRole="button"
          accessibilityState={{ expanded: dailyOpen }}
          onPress={() => {
            animateNext();
            setDailyOpen((current) => !current);
          }}
          pressScale={1}
          style={({ pressed }) => [s.disclosure, pressed && s.disclosurePressed]}
        >
          <Text style={s.sectionTitle}>日常與帳號</Text>
          <DisclosureChevron expanded={dailyOpen} color={theme.colors.muted} size={18} />
        </ActionPressable>
        {dailyOpen ? <View>{daily.map(row)}</View> : null}
      </View>
    </AIScreen>
  );
}

export function RoleWorkspaceScreen({
  role,
  ...props
}: ServiceScreenProps & { role: ResolvedDashboardRole }) {
  if (role === 'vendor') return <ShopDockScreen navigation={props.navigation} />;
  const workspace = (children?: React.ReactNode) => (
    <RoleWorkflow key={role} {...props} role={role}>
      {children}
    </RoleWorkflow>
  );
  return role === 'staff' ? (
    <DormStaffHome fallback={workspace} onOpen={(route) => safeNavigate(props.navigation, route)} />
  ) : (
    workspace()
  );
}
/** Learn-tab routes that also wait here; their resolved screens are titled 課務. */
const LEARNING_ROUTES = new Set(['LearnHome', 'CoursesHome', 'TeachingHub']);

export default function RoleAwareTodayScreen(props: ServiceScreenProps) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const auth = useAuth();
  if (auth.loading || auth.profileLoading)
    // The same header and skeleton the resolved screen uses, so nothing jumps when the role arrives.
    return (
      <TodayLoadingScreen title={LEARNING_ROUTES.has(props.route?.name ?? '') ? '課務' : '今天'} />
    );
  if (auth.user && auth.profile?.uid !== auth.user.uid)
    return (
      <UnavailableFeatureScreen
        {...props}
        title="確認帳號身分"
        description="目前無法確認帳號身分。請到登入頁重新確認；也可以先查看公開公告。"
        actions={[
          ...(isSchoolLoginEntryAvailable() ? [{ label: '前往學校登入', route: 'SSOLogin' }] : []),
          { label: '查看帳號與登入狀態', route: 'MeHome' },
          { label: '查看校方公告', route: '公告總覽' },
        ]}
      />
    );
  const role = resolveDashboardRole(auth.user ? auth.profile : null);
  if (role === 'student') return <StudentTodayScreen />;
  if (role === 'teacher') return <TeacherTodayScreen />;
  return <RoleWorkspaceScreen key={auth.user?.uid} {...props} role={role} />;
}

const createStyles = () =>
  StyleSheet.create({
    start: { paddingHorizontal: 22 },
    heading: { paddingHorizontal: 22, paddingTop: 24, paddingBottom: 8, gap: 8 },
    title: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      fontSize: 28,
      lineHeight: 36,
      fontWeight: '700',
    },
    section: {
      marginHorizontal: 22,
      marginTop: 20,
      paddingTop: 16,
      gap: 10,
      borderTopWidth: 1,
      borderTopColor: theme.colors.border,
    },
    sectionTitle: { color: theme.colors.text, fontSize: 16, fontWeight: '600' },
    row: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
    rowTitle: { flex: 1, color: theme.colors.text, fontSize: 16, fontWeight: '600' },
    arrow: { color: theme.colors.muted, fontSize: 20 },
    disclosure: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    disclosurePressed: { opacity: 0.6 },
  });
