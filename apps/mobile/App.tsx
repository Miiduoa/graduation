import { useDormLaundryReminder } from './src/hooks/useDormLaundryReminder';
import { useClassReminders } from './src/hooks/useClassReminders';
import { useNextClassWidget } from './src/widgets/useNextClassWidget';
/* eslint-disable */
import { useOfflineSyncToasts } from './src/app/useOfflineSyncToasts';
import { useSubmittedAssignmentReminders } from './src/app/useSubmittedAssignmentReminders';
import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CommonActions, NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { createBottomTabNavigator, BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { AppActionIcon } from './src/ui/AppActionIcon';
import {
  ActivityIndicator,
  StyleSheet,
  View,
  Text,
  AppState,
  AppStateStatus,
  Modal,
  Pressable,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';

import { useThemeVersion } from './src/ui/useThemeStyleSheet';
import { theme, softShadowStyle } from './src/ui/theme';
import { TAB_BAR_SCROLL_BOTTOM_PADDING } from './src/ui/navigationTheme';
import { SchoolProvider, useSchool } from './src/state/school';
import { FavoritesProvider } from './src/state/favorites';
import { DemoProvider } from './src/state/demo';
import { DemoRoleProvider } from './src/state/demoRole';
import { DemoStoreProvider } from './src/state/demoStore';
import { AuthProvider, useAuth } from './src/state/auth';
import { PersonalImportSyncBridge } from './src/components/PersonalImportSyncBridge';
import { PersonalEventReminderBridge } from './src/components/PersonalEventReminderBridge';
import { PersonalImportAuthorityProvider } from './src/state/personalImportAuthority';
import {
  markPublicNavigationReady,
  markPublicNavigationUnready,
  publicNavigationRef,
} from './src/app/publicNavigation';
import { NuniSessionProvider, useNuniSession } from './src/state/nuniSession';
import { ThemeProvider, useThemeMode } from './src/state/theme';
import { NotificationsProvider } from './src/state/notifications';
import { SearchHistoryProvider } from './src/state/searchHistory';
import { GuestCampusHandoffProvider, useGuestCampusHandoff } from './src/app/guestCampusHandoff';
import { ScheduleProvider } from './src/state/schedule';
import { PreferencesProvider } from './src/state/preferences';
import { AccessibilityProvider } from './src/state/accessibility';
import { I18nProvider } from './src/i18n';
import { analytics } from './src/services/analytics';
import { initOfflineModeSync } from './src/data';
import {
  initNetworkMonitoring,
  syncEssentialData,
  subscribeToConflicts,
  getPendingConflicts,
  resolveConflict,
  clearPendingConflict,
  ConflictInfo,
} from './src/services/offline';
import { ToastProvider, useToast } from './src/ui/Toast';
import { FullScreenLoader } from './src/ui/components';
import { NetworkStatusBanner } from './src/ui/OfflineBanner';
import { ConflictResolutionModal } from './src/ui/ConflictResolutionModal';

import { HomeStack } from './src/screens/HomeStack';
import { LearnStack } from './src/screens/LearnStack';
import { MapStack } from './src/screens/MapStack';
import { MessagesStack } from './src/screens/MessagesStack';
import { MeStack } from './src/screens/MeStack';
import { PreAuthStack } from './src/screens/PreAuthStack';
import { hasReadySchoolSession, publishSchoolSessionReady } from './src/app/SchoolSessionBoundary';
import { AssistantContinuationHost } from './src/components/AssistantContinuationHost';
import { AgentNudgeHost } from './src/components/agentPerception/AgentNudgeHost';
import { AgentNotificationTapBridge } from './src/components/agentPerception/AgentNotificationTapBridge';
import { AgentPerceptionProvider } from './src/state/agentPerception';
import { publicLinkingForHandoff } from './src/app/preAuthLinking';
import { StudentCardLinkHandler } from './src/app/StudentCardLinkHandler';
import { parseStudentCardDeepLink } from './src/app/studentCardDeepLink';
import { DormNotificationHandoff } from './src/app/DormNotificationHandoff';
import { useAIAmbientAwareness } from './src/app/useAIAmbientAwareness';
import { useAIBrainLifecycle } from './src/app/useAIBrain';
import { HeaderDrawerHost } from './src/components/HeaderDrawer';
import { useProactiveAIReporter } from './src/app/useProactiveAIReporter';
import { useProactiveAIAgentLoop } from './src/app/useProactiveAIAgentLoop';
import { useWebLearningSync } from './src/app/useWebLearningSync';
import { initializeRuntimeDataSource } from './src/config/runtime';
import { usePermissions } from './src/hooks/usePermissions';
import { useUnreadMessagingCount } from './src/hooks/useUnreadMessagingCount';
import {
  markSchoolNavigationReady,
  markSchoolNavigationUnready,
  rootNavigateNested,
  rootNavigationRef,
  type RootTabParamList,
} from './src/app/rootNavigation';
import {
  parseGroupAssignmentDeepLink,
  parseGroupAssignmentsListDeepLink,
  parseGroupCourseHubDeepLink,
  isInterceptedMessagingDeepLink,
} from './src/app/assignmentDeepLink';
import {
  navigateFromInboxTask,
  inboxTaskFromLegacyAssignmentActionTarget,
} from './src/services/inboxActions';
import { isTeachingRole } from './src/utils/campusOs';
import type { InboxTask } from './src/data/types';
import { navigateToCourseScreen } from './src/utils/courseNavigation';
import { initCrossModuleConnections } from './src/services/crossModuleConnector';
import { registerCompanionCampusBusBridge } from './src/services/companionBusBridge';
import { schoolLinking } from './src/app/schoolLinking';
import { resolveDeprecatedRouteRedirect } from './src/app/deprecatedRouteRedirect';
import { tabsWithMessages } from './src/app/tabsWithMessages';

/**
 * 主導覽：今天｜課務｜生活｜交流｜我的。
 * 導覽名稱與網頁一致，既有 route key 保持相容。
 */
const Tab = createBottomTabNavigator<RootTabParamList, undefined>();

type TabKey = keyof RootTabParamList;

function assignmentTaskFromDeepLink(parsed: {
  groupId: string;
  assignmentId: string;
  isQuiz?: boolean;
}): InboxTask {
  const isQuiz = !!parsed.isQuiz;
  return {
    id: `deeplink-${parsed.assignmentId}`,
    kind: isQuiz ? 'quiz' : 'assignment',
    groupId: parsed.groupId,
    groupName: '課程',
    title: isQuiz ? '測驗' : '作業',
    subtitle: '',
    assignmentId: parsed.assignmentId,
    priority: 50,
  };
}

const { usingFirebase: USING_FIREBASE } = initializeRuntimeDataSource();

function SyncStatusHandler() {
  const toast = useToast();
  const [conflicts, setConflicts] = useState<ConflictInfo[]>(() => getPendingConflicts());
  const [showConflictModal, setShowConflictModal] = useState(
    () => getPendingConflicts().length > 0,
  );

  useEffect(() => {
    const unsubscribeConflicts = subscribeToConflicts((info) => {
      setConflicts((prev) => {
        const exists = prev.some((c) => c.action.id === info.action.id);
        if (exists) return prev;
        return [...prev, info];
      });
      setShowConflictModal(true);
    });

    return unsubscribeConflicts;
  }, []);

  useOfflineSyncToasts();

  const handleResolveConflict = async (
    actionId: string,
    resolution: 'keep_local' | 'keep_server' | 'merge',
  ) => {
    try {
      await resolveConflict(actionId, resolution);
      clearPendingConflict(actionId);
      setConflicts((prev) => prev.filter((c) => c.action.id !== actionId));

      toast.show({
        message: '衝突已解決',
        type: 'success',
        duration: 2000,
      });
    } catch (error) {
      toast.show({
        message: '解決衝突失敗，請重試',
        type: 'error',
        duration: 3000,
      });
    }
  };

  const handleDismissConflictModal = () => {
    setShowConflictModal(false);
  };

  return (
    <ConflictResolutionModal
      visible={showConflictModal}
      conflicts={conflicts}
      onResolve={handleResolveConflict}
      onDismiss={handleDismissConflictModal}
    />
  );
}

function TokenExpiredModal() {
  const auth = useAuth();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleSignOut = async () => {
    setIsLoggingOut(true);
    try {
      await auth.signOut();
    } finally {
      setIsLoggingOut(false);
    }
  };

  const handleDismiss = () => {
    auth.clearTokenError();
  };

  if (!auth.tokenExpired) return null;

  return (
    <Modal
      visible={auth.tokenExpired}
      transparent
      animationType="fade"
      onRequestClose={handleDismiss}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.6)',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 24,
        }}
      >
        <View
          style={{
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.xl,
            padding: 28,
            width: '100%',
            maxWidth: 340,
            alignItems: 'center',
            borderWidth: 1,
            borderColor: theme.colors.border,
            ...softShadowStyle(theme.shadows.soft),
          }}
        >
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              backgroundColor: theme.colors.dangerSoft,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 16,
            }}
          >
            <AppActionIcon name="ic_session_expired_clock" size={32} />
          </View>

          <Text
            style={{
              color: theme.colors.text,
              fontSize: 18,
              fontWeight: '700',
              textAlign: 'center',
              marginBottom: 8,
            }}
          >
            登入狀態已過期
          </Text>

          <Text
            style={{
              color: theme.colors.muted,
              fontSize: 14,
              textAlign: 'center',
              lineHeight: 22,
              marginBottom: 24,
            }}
          >
            您的登入已過期或在其他裝置登入。為了保護您的帳號安全，請重新登入。
          </Text>

          <View style={{ flexDirection: 'row', gap: 10, width: '100%' }}>
            <Pressable
              onPress={handleDismiss}
              style={({ pressed }) => ({
                flex: 1,
                paddingVertical: 13,
                borderRadius: theme.radius.md,
                backgroundColor: pressed ? theme.colors.surfaceInteractiveStrong : theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: 'center',
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ color: theme.colors.text, fontWeight: '600', fontSize: 14 }}>
                離線繼續
              </Text>
            </Pressable>

            <Pressable
              onPress={handleSignOut}
              disabled={isLoggingOut}
              style={({ pressed }) => ({
                flex: 1,
                paddingVertical: 13,
                borderRadius: theme.radius.md,
                backgroundColor: theme.colors.accent,
                alignItems: 'center',
                opacity: isLoggingOut || pressed ? 0.8 : 1,
              })}
            >
              {isLoggingOut ? (
                <ActivityIndicator size="small" color={theme.colors.onAccent} />
              ) : (
                <Text style={{ color: theme.colors.onAccent, fontWeight: '700', fontSize: 14 }}>
                  重新登入
                </Text>
              )}
            </Pressable>
          </View>

          <Text
            style={{
              color: theme.colors.muted,
              fontSize: 11,
              textAlign: 'center',
              marginTop: 14,
              lineHeight: 16,
            }}
          >
            離線模式下仍可瀏覽已快取的資料
          </Text>
        </View>
      </View>
    </Modal>
  );
}

function TokenErrorHandler() {
  const auth = useAuth();
  const toast = useToast();

  useEffect(() => {
    if (auth.tokenError && auth.tokenError.message !== 'TOKEN_REFRESH_EXHAUSTED') {
      toast.show({
        message: '連線問題，稍後會自動重試',
        type: 'warning',
        duration: 3000,
      });
    }
  }, [auth.tokenError, toast]);

  return <TokenExpiredModal />;
}

function AuthAwareStateProviders({ children }: { children: React.ReactNode }) {
  useNextClassWidget();
  useClassReminders();
  useDormLaundryReminder();
  const auth = useAuth();
  const { schoolId: selectedSchoolId, selectionReady } = useSchool();
  const schoolId = selectionReady ? selectedSchoolId : null;
  const schoolSessionReady = hasReadySchoolSession(auth, schoolId);
  useEffect(() => {
    publishSchoolSessionReady(schoolSessionReady);
  }, [schoolSessionReady]);
  useEffect(() => {
    return () => {
      publishSchoolSessionReady(false);
    };
  }, []);
  const platform = useNuniSession();
  const guestIdentity = JSON.stringify([
    auth.user?.uid, platform.session?.platformAccountId, platform.session?.context, platform.pendingLogout,
  ]);
  const userId = schoolSessionReady ? auth.user!.uid : null;
  const appState = useRef(AppState.currentState);

  useEffect(() => {
    if (userId) {
      analytics.setUserId(userId);
      analytics.setFirebaseUserId(userId);
    } else {
      analytics.setUserId(null);
      analytics.setFirebaseUserId(null);
    }
  }, [userId]);

  useEffect(() => {
    if (schoolId && userId) {
      syncEssentialData(schoolId).catch(console.error);
    }
  }, [schoolId, userId]);

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (
        appState.current.match(/inactive|background/) &&
        nextAppState === 'active' &&
        schoolId &&
        userId
      ) {
        syncEssentialData(schoolId).catch(console.error);
      }
      if (appState.current.match(/inactive|background/) && nextAppState === 'active') {
        import('./src/services/companionEngine')
          .then(({ applyForegroundCompanionTick }) => applyForegroundCompanionTick())
          .catch(() => void 0);
        import('./src/services/productFeedback')
          .then(({ flushFeedbackQueue }) => flushFeedbackQueue())
          .catch(() => void 0);
      }
      appState.current = nextAppState;
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => subscription?.remove();
  }, [schoolId, userId]);

  return (
    <SearchHistoryProvider userId={userId} schoolId={schoolId}>
      <FavoritesProvider userId={userId} schoolId={schoolId}>
        <GuestCampusHandoffProvider identity={guestIdentity} enabled={!schoolSessionReady}>
          <ScheduleProvider>
            {schoolSessionReady ? <SyncStatusHandler /> : null}
            {schoolSessionReady ? <TokenErrorHandler /> : null}
            {children}
          </ScheduleProvider>
        </GuestCampusHandoffProvider>
      </FavoritesProvider>
    </SearchHistoryProvider>
  );
}

function CampusTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const permissions = usePermissions();
  // 訊息 Tab 上的紅色未讀徽章：即時訂閱我自己 DM 未讀數
  const unreadDms = useUnreadMessagingCount();
  const tabs = tabsWithMessages(permissions.tabs);

  const visibleTabKeys = tabs.map((t) => t.key);
  const visibleRoutes = state.routes.filter((r) => visibleTabKeys.includes(r.name));

  const renderTab = (route: (typeof visibleRoutes)[number]) => {
    const originalIndex = state.routes.findIndex((r) => r.key === route.key);
    const { options } = descriptors[route.key];
    const focused = state.index === originalIndex;
    const config = tabs.find((t) => t.key === route.name);
    const iconName = config?.icon ?? 'ic_tab_today';
    const showUnreadBadge = route.name === '訊息' && unreadDms > 0;
    const badgeLabel = unreadDms > 99 ? '99+' : String(unreadDms);

    return (
      <Pressable
        key={route.key}
        testID={`tab-${String(route.name)}`}
        accessibilityRole="tab"
        accessibilityState={focused ? { selected: true } : {}}
        accessibilityLabel={
          options.tabBarAccessibilityLabel ??
          `${config?.label ?? route.name}${showUnreadBadge ? `，${unreadDms} 則未讀訊息` : ''}`
        }
        onPress={() => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
        }}
        onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
        style={({ pressed }) => [
          tabStyles.item,
          { backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent' },
        ]}
      >
        <View style={tabStyles.content}>
          <View style={[tabStyles.indicator, { backgroundColor: focused ? theme.colors.accent : 'transparent' }]} />
          <View>
            <AppActionIcon
              name={iconName}
              size={21}
              fallback="ionicon"
              color={focused ? theme.colors.accent : theme.colors.textSecondary}
            />
            {showUnreadBadge ? (
              <View
                accessibilityLabel={`未讀訊息 ${unreadDms} 則`}
                style={{
                  position: 'absolute',
                  top: -4,
                  right: -10,
                  minWidth: 16,
                  height: 16,
                  paddingHorizontal: 4,
                  borderRadius: 8,
                  backgroundColor: theme.colors.danger,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1.5,
                  borderColor: theme.colors.surface,
                }}
              >
                <Text style={{ color: theme.colors.onDanger, fontSize: 9, fontWeight: '700' }}>{badgeLabel}</Text>
              </View>
            ) : null}
          </View>
          <Text
            style={{
              fontSize: 11,
              lineHeight: 15,
              fontWeight: focused ? '700' : '500',
              color: focused ? theme.colors.accent : theme.colors.textSecondary,
              letterSpacing: 0,
            }}
          >
            {config?.label ?? route.name}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View
      style={[
        tabStyles.bar,
        {
          paddingBottom: Math.max(insets.bottom, 4),
          paddingLeft: Math.max(insets.left, 6),
          paddingRight: Math.max(insets.right, 6),
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
        },
      ]}
    >
      {visibleRoutes.map(renderTab)}
    </View>
  );
}

const tabStyles = StyleSheet.create({
  bar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: { flex: 1, minHeight: 56 },
  content: { alignItems: 'center', gap: 3, paddingBottom: 4, paddingHorizontal: 2 },
  indicator: { width: 20, height: 2, marginBottom: 4 },
});

/**
 * 主導覽：今天｜探索｜課務｜交流｜我的（沿用所有既有 route key）。
 */
function AppTabNavigator() {
  return (
    <Tab.Navigator
      id={undefined}
      initialRouteName="Today"
      tabBar={(props) => <CampusTabBar {...props} />}
      screenOptions={() => ({
        headerShown: false,
        sceneStyle: {
          backgroundColor: theme.colors.bg,
          // Custom tab bar is overlaid; keep tab scenes above it so bottom
          // rows like「使用設定」receive the tap instead of the 課務 tab.
          paddingBottom: TAB_BAR_SCROLL_BOTTOM_PADDING,
        },
      })}
    >
      <Tab.Screen name="Today" component={HomeStack} />
      <Tab.Screen name="校園" component={MapStack} />
      <Tab.Screen name="學習" component={LearnStack} />
      <Tab.Screen name="訊息" component={MessagesStack} />
      <Tab.Screen name="我的" component={MeStack} />
    </Tab.Navigator>
  );
}

function AppNavigation() {
  return (
    <DormNotificationHandoff publicContent={<PublicNavigation />}>
      <SchoolNavigation />
    </DormNotificationHandoff>
  );
}

function useCampusNavigationTheme() {
  useThemeVersion();
  const baseTheme = theme.mode === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: theme.colors.bg,
      card: theme.colors.surface,
      text: theme.colors.text,
      border: theme.colors.border,
      primary: theme.colors.accent,
      notification: theme.colors.danger,
    },
  };
}

function PublicNavigation() {
  const handoff = useGuestCampusHandoff();
  const linking = useMemo(() => publicLinkingForHandoff(handoff), [handoff]);
  const { schoolId } = useSchool();
  const navTheme = useCampusNavigationTheme();
  useEffect(() => {
    return () => {
      markPublicNavigationUnready();
    };
  }, []);
  return (
    <NavigationContainer
      ref={publicNavigationRef}
      theme={navTheme}
      linking={linking}
      onReady={() => {
        markPublicNavigationReady();
        const destination = handoff?.consume(schoolId, publicNavigationRef.getCurrentRoute()?.name);
        if (destination) publicNavigationRef.dispatch(CommonActions.navigate(destination));
      }}
    >
      <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
        <PreAuthStack />
        <AssistantContinuationHost navigationRef={publicNavigationRef} />
        <AgentNudgeHost navigationRef={publicNavigationRef} nav="public" />
      </View>
    </NavigationContainer>
  );
}

function SchoolNavigation() {
  const { school } = useSchool();
  const auth = useAuth();
  const pendingMessagingDeepLinkRef = useRef<string | null>(null);
  const authRoleRef = useRef(auth.profile?.role);
  const authTeachingRef = useRef(isTeachingRole(auth.profile?.role));
  authRoleRef.current = auth.profile?.role;
  authTeachingRef.current = isTeachingRole(auth.profile?.role);

  useSubmittedAssignmentReminders(auth.user?.uid, school.id);
  useAIAmbientAwareness();
  useAIBrainLifecycle();
  useProactiveAIReporter();
  useProactiveAIAgentLoop();
  useWebLearningSync();

  const flushPendingMessagingDeepLink = useCallback(() => {
    if (!rootNavigationRef.isReady()) return;
    const url = pendingMessagingDeepLinkRef.current;
    if (!url) return;
    pendingMessagingDeepLinkRef.current = null;

    const parsedAssignment = parseGroupAssignmentDeepLink(url);
    if (parsedAssignment) {
      const task = assignmentTaskFromDeepLink(parsedAssignment);
      const ok = navigateFromInboxTask(rootNavigationRef, task, {
        role: authRoleRef.current,
        isTeachingRole: authTeachingRef.current,
      });
      if (!ok) {
        rootNavigateNested('訊息', 'AssignmentDetail', {
          groupId: parsedAssignment.groupId,
          assignmentId: parsedAssignment.assignmentId,
        });
      }
      return;
    }

    const list = parseGroupAssignmentsListDeepLink(url);
    if (list) {
      navigateToCourseScreen(rootNavigationRef, authRoleRef.current, 'CourseHub', {
        groupId: list.groupId,
      });
      return;
    }

    const hub = parseGroupCourseHubDeepLink(url);
    if (hub) {
      navigateToCourseScreen(rootNavigationRef, authRoleRef.current, 'CourseHub', {
        groupId: hub.groupId,
      });
    }
  }, []);

  const linkingConfig = useMemo(
    () => ({
      ...schoolLinking,
      async getInitialURL() {
        const url = await Linking.getInitialURL();
        if (parseStudentCardDeepLink(url)) return null;
        if (url && isInterceptedMessagingDeepLink(url)) {
          pendingMessagingDeepLinkRef.current = url;
          return null;
        }
        return url;
      },
      subscribe(listener: (url: string) => void) {
        const subscription = Linking.addEventListener('url', ({ url }) => {
          if (parseStudentCardDeepLink(url)) return;
          const parsedAssignment = parseGroupAssignmentDeepLink(url);
          if (parsedAssignment) {
            if (rootNavigationRef.isReady()) {
              pendingMessagingDeepLinkRef.current = null;
              const task = assignmentTaskFromDeepLink(parsedAssignment);
              const ok = navigateFromInboxTask(rootNavigationRef, task, {
                role: authRoleRef.current,
                isTeachingRole: authTeachingRef.current,
              });
              if (!ok) {
                rootNavigateNested('訊息', 'AssignmentDetail', {
                  groupId: parsedAssignment.groupId,
                  assignmentId: parsedAssignment.assignmentId,
                });
              }
            } else {
              pendingMessagingDeepLinkRef.current = url;
            }
            return;
          }

          const list = parseGroupAssignmentsListDeepLink(url);
          if (list) {
            if (rootNavigationRef.isReady()) {
              pendingMessagingDeepLinkRef.current = null;
              navigateToCourseScreen(rootNavigationRef, authRoleRef.current, 'CourseHub', {
                groupId: list.groupId,
              });
            } else {
              pendingMessagingDeepLinkRef.current = url;
            }
            return;
          }

          const hub = parseGroupCourseHubDeepLink(url);
          if (hub) {
            if (rootNavigationRef.isReady()) {
              pendingMessagingDeepLinkRef.current = null;
              navigateToCourseScreen(rootNavigationRef, authRoleRef.current, 'CourseHub', {
                groupId: hub.groupId,
              });
            } else {
              pendingMessagingDeepLinkRef.current = url;
            }
            return;
          }

          listener(url);
        });
        return () => subscription.remove();
      },
    }),
    [],
  );

  const navTheme = useCampusNavigationTheme();

  useEffect(() => {
    return () => {
      markSchoolNavigationUnready();
    };
  }, []);

  return (
    <NavigationContainer
      ref={rootNavigationRef}
      theme={navTheme}
      linking={linkingConfig}
      onReady={() => {
        markSchoolNavigationReady();
        flushPendingMessagingDeepLink();
      }}
      fallback={<FullScreenLoader />}
      onUnhandledAction={(action) => {
        // Keep unhandled links recoverable without exposing internal route names.
        try {
          const payload = (action as any)?.payload;
          const targetName = payload?.name ?? '未知頁面';

          // 已被改名 / 整合的 deprecated route：silent 自動 redirect，不再彈 alert
          // （例如 AcademicStack 在 4+1 改版已整合進 LearnStack）
          const redirect = resolveDeprecatedRouteRedirect(targetName);
          if (redirect) {
            try {
              rootNavigateNested(redirect.tab as any, redirect.screen);
            } catch {
              /* swallow */
            }
            return;
          }

          // 已知子路由名 → 自動 fallback 到正確的 Tab + Stack
          const TAB_HINTS: Record<string, string> = {
            CourseGradebook: '學習',
            CourseHub: '學習',
            CourseDiscussion: '學習',
            CourseModules: '學習',
            Attendance: '學習',
            QuizCenter: '學習',
            AcademicInsights: '學習',
            AcademicOverview: '學習',
            LearningAnalytics: '學習',
            GroupDetail: '訊息',
            Groups: '訊息',
            Chat: '訊息',
            Inbox: '訊息',
            FriendsManage: '訊息',
            餐廳總覽: '校園',
            MenuDetail: '校園',
            Map: '校園',
            BusSchedule: '校園',
            公告總覽: 'Today',
            活動總覽: 'Today',
            SmartCalendarScreen: 'Today',
          };
          const hint = TAB_HINTS[targetName];
          const { Alert } = require('react-native');
          Alert.alert(
            '目前無法開啟頁面',
            hint
              ? '請從對應分頁重新開啟這項服務。'
              : '這個連結目前無法使用，請回到首頁後重新開啟。',
            [
              { text: '取消', style: 'cancel' },
              hint
                ? {
                    text: `前往${hint === 'Today' ? '首頁' : hint}`,
                    onPress: () => {
                      try {
                        rootNavigateNested(hint as any, targetName);
                      } catch {
                        /* swallow */
                      }
                    },
                  }
                : {
                    text: '回主畫面',
                    onPress: () => {
                      try {
                        rootNavigateNested('Today', 'TodayHome');
                      } catch {
                        /* swallow */
                      }
                    },
                  },
            ],
          );
        } catch {
          /* swallow */
        }
      }}
    >
      <View style={{ flex: 1 }}>
        <NetworkStatusBanner />
        <AppTabNavigator />
        <HeaderDrawerHost />
        <AssistantContinuationHost navigationRef={rootNavigationRef} hasTabBar />
        <AgentNudgeHost navigationRef={rootNavigationRef} hasTabBar nav="school" />
      </View>
    </NavigationContainer>
  );
}

function AppInner() {
  useThemeMode();

  useEffect(() => {
    const networkCleanup = initNetworkMonitoring();
    import('./src/services/localAssistant')
      .then(({ localAssistant }) => localAssistant.initialize())
      .catch((error) => {
        console.warn('[App] Local assistant initialization failed:', error);
      });

    let offlineModeCleanup: (() => void) | null = null;
    initOfflineModeSync().then((cleanup) => {
      offlineModeCleanup = cleanup;
    });

    initCrossModuleConnections();
    registerCompanionCampusBusBridge();

    import('./src/services/productFeedback')
      .then(({ flushFeedbackQueue }) => flushFeedbackQueue())
      .catch(() => void 0);

    return () => {
      networkCleanup?.();
      offlineModeCleanup?.();
    };
  }, []);

  useEffect(() => {
    if (!USING_FIREBASE) return;
    AsyncStorage.setItem('campus.demoMode.v1', 'normal').catch(() => void 0);
  }, []);


  return (
    <SchoolProvider>
      <NuniSessionProvider>
        <AuthProvider>
          <PersonalImportAuthorityProvider>
            <PersonalImportSyncBridge />
            <PersonalEventReminderBridge />
            <StudentCardLinkHandler />
            <NotificationsProvider>
              <ToastProvider>
                <AuthAwareStateProviders>
                  <DemoProvider>
                    <DemoRoleProvider>
                      <DemoStoreProvider>
                        <AgentPerceptionProvider>
                          <AgentNotificationTapBridge />
                          <AppNavigation />
                        </AgentPerceptionProvider>
                      </DemoStoreProvider>
                    </DemoRoleProvider>
                  </DemoProvider>
                </AuthAwareStateProviders>
              </ToastProvider>
            </NotificationsProvider>
          </PersonalImportAuthorityProvider>
        </AuthProvider>
      </NuniSessionProvider>
    </SchoolProvider>
  );
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[AppErrorBoundary] Caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: theme.colors.bg,
            justifyContent: 'center',
            alignItems: 'center',
            padding: 32,
          }}
        >
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 24,
              backgroundColor: theme.colors.dangerSoft,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 20,
            }}
          >
            <AppActionIcon name="ic_warning_triangle" size={36} />
          </View>
          <Text
            style={{
              color: theme.colors.text,
              fontSize: 20,
              fontWeight: '700',
              textAlign: 'center',
              marginBottom: 10,
            }}
          >
            應用程式發生錯誤
          </Text>
          <Text
            style={{
              color: theme.colors.muted,
              fontSize: 14,
              textAlign: 'center',
              lineHeight: 22,
              marginBottom: 28,
            }}
          >
            {this.state.error?.message ?? '未知錯誤'}
          </Text>
          <Pressable
            onPress={() => this.setState({ hasError: false, error: null })}
            style={({ pressed }) => ({
              paddingHorizontal: 24,
              paddingVertical: 13,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.accent,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Text style={{ color: theme.colors.onAccent, fontSize: 15, fontWeight: '700' }}>
              重新嘗試
            </Text>
          </Pressable>
        </View>
      );
    }

    return this.props.children;
  }
}

function AppStatusBar() {
  const { mode } = useThemeMode();
  return <StatusBar style={mode === 'dark' ? 'light' : 'dark'} translucent />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <ThemeProvider>
          <AppStatusBar />
          <AccessibilityProvider>
            <PreferencesProvider>
              <I18nProvider>
                <AppInner />
              </I18nProvider>
            </PreferencesProvider>
          </AccessibilityProvider>
        </ThemeProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}
