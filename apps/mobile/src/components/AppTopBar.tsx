/**
 * AppTopBar — 學校殼層每個畫面共用的頂部列（Figma 2026-12「Phone chrome」）。
 * ═══════════════════════════════════════════════════════════════════════
 * 56dp 高：
 * - 左：分頁首頁顯示「nuni」字標；推入的畫面、跨分頁開啟而落在堆疊最底層的畫面
 *   改為返回（44×44 觸控區）。
 * - 右：「問 nuni」膠囊（淡綠底、品牌色字，開啟助理）＋ 44×44 通知鈴。
 *   助理畫面本身（M15）只有返回與通知鈴，沒有「問 nuni」。
 *
 * 由各學校分頁堆疊掛上（見 useAppStackChrome）：
 * - 有原生標題列的畫面：以 AppStackHeader 取代原生標題列，頁面標題放在頂部列下方。
 * - 自繪標題的畫面（headerShown: false）：以 screenLayout 在畫面上方加上頂部列。
 */
import React, { createContext, useContext, useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type {
  NativeStackHeaderProps,
  NativeStackNavigationOptions,
} from '@react-navigation/native-stack';
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
  type EdgeInsets,
} from 'react-native-safe-area-context';

import { useOptionalNotifications } from '../state/notifications';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useStackScreenOptions } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { isRouteRegistered } from '../utils/routeRegistry';
import { homeScreenForTab } from '../app/tabHome';

/** Top bar text grows with the system size up to 1.3× so the bar never covers content. */
const CHROME_MAX_FONT_SCALE = 1.3;
export const APP_TOP_BAR_HEIGHT = 56;

/**
 * 畫面上方已經有共用頂部列（由 screenLayout 加上）時為 true。自繪標題的畫面用它判斷
 * 是否還需要自己的返回鍵（例如同一個畫面也會在 modal 或未登入流程中出現）。
 */
const AppTopBarPresenceContext = createContext(false);
export function useAppTopBarPresent(): boolean {
  return useContext(AppTopBarPresenceContext);
}

/** 本身是子堆疊、由子堆疊自己提供頂部列的 route（避免疊兩條）。 */
const NESTED_STACK_ROUTES = new Set(['CreditAuditStack']);

/** 助理對話的 route：在這裡不顯示「問 nuni」。 */
const ASSISTANT_ROUTES = new Set(['AIChat', 'NuniTimetableAssistant']);

export type AppTopBarProps = {
  /** brand：分頁首頁的「nuni」字標；back：推入畫面的返回。 */
  leading: 'brand' | 'back' | 'none';
  onBack?: () => void;
  /** 「問 nuni」；未提供時不顯示（助理畫面本身、登入流程）。 */
  onAsk?: () => void;
  /** 通知鈴；未提供時不顯示。 */
  onNotifications?: () => void;
  unreadCount?: number;
  /** 畫面自己的動作（原生標題列的 headerRight），放在「問 nuni」左側。 */
  trailing?: ReactNode;
  /** 頂部安全區；預設讀取裝置安全區。 */
  topInset?: number;
  askTestID?: string;
  backTestID?: string;
  backLabel?: string;
  notificationsTestID?: string;
};

export function AppTopBar({
  leading,
  onBack,
  onAsk,
  onNotifications,
  unreadCount = 0,
  trailing,
  topInset,
  askTestID = 'top-bar-ask',
  backTestID = 'top-bar-back',
  backLabel = '返回',
  notificationsTestID = 'top-bar-notifications',
}: AppTopBarProps) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const top = topInset ?? insets.top;
  const unreadText = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <View
      testID="app-top-bar"
      style={[
        styles.bar,
        {
          paddingTop: top,
          paddingLeft: Math.max(insets.left, 0) + (leading === 'back' ? 12 : 20),
          paddingRight: Math.max(insets.right, 0) + 20,
          backgroundColor: theme.colors.bg,
        },
      ]}
    >
      <View style={styles.row}>
        {leading === 'back' ? (
          <ActionPressable
            testID={backTestID}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            onPress={onBack}
            pressScale={1}
            style={styles.iconButton}
          >
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </ActionPressable>
        ) : leading === 'brand' ? (
          <Text
            testID="top-bar-wordmark"
            accessibilityRole="header"
            accessibilityLabel="nuni"
            maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
            style={[styles.wordmark, { color: theme.colors.accent }]}
          >
            nuni
          </Text>
        ) : null}
        <View style={styles.spacer} />
        {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
        {onAsk ? (
          <ActionPressable
            testID={askTestID}
            accessibilityRole="button"
            accessibilityLabel="問 nuni"
            accessibilityHint="開啟對話，請 nuni 幫你查詢或安排"
            onPress={onAsk}
            hitSlop={{ top: 4, bottom: 4 }}
            style={[styles.ask, { backgroundColor: theme.colors.accentSoft }]}
          >
            <Text
              maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
              numberOfLines={1}
              style={[styles.askLabel, { color: theme.colors.accent }]}
            >
              問 nuni
            </Text>
          </ActionPressable>
        ) : null}
        {onNotifications ? (
          <ActionPressable
            testID={notificationsTestID}
            accessibilityRole="button"
            accessibilityLabel={unreadCount > 0 ? `通知，${unreadCount} 則未讀` : '開啟通知'}
            onPress={onNotifications}
            pressScale={1}
            style={styles.iconButton}
          >
            <View>
              <Ionicons name="notifications-outline" size={22} color={theme.colors.text} />
              {unreadCount > 0 ? (
                <View
                  testID="top-bar-unread"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={[
                    styles.badge,
                    { backgroundColor: theme.colors.danger, borderColor: theme.colors.bg },
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
                    style={[styles.badgeText, { color: theme.colors.onDanger }]}
                  >
                    {unreadText}
                  </Text>
                </View>
              ) : null}
            </View>
          </ActionPressable>
        ) : null}
      </View>
    </View>
  );
}

// ── 導覽整合 ─────────────────────────────────────────────

type ChromeNavigationState = {
  key?: string;
  index?: number;
  type?: string;
  routes: readonly { key: string; name: string; state?: { key?: string } }[];
};

type ChromeNavigation = {
  navigate: (name: string, params?: Record<string, unknown>) => void;
  goBack: () => void;
  canGoBack: () => boolean;
  getState: () => ChromeNavigationState;
  getParent: () => ChromeNavigation | undefined;
};

/** 這個畫面在頂部列顯示返回（推入的畫面），還是字標（分頁首頁）。 */
export function topBarLeadingFor(
  navigation: Pick<ChromeNavigation, 'getState' | 'getParent'> &
    Partial<Pick<ChromeNavigation, 'canGoBack'>>,
  route: { key: string; name: string },
): 'brand' | 'back' {
  // 助理不是分頁：從任何畫面開啟，一律可以返回。
  if (ASSISTANT_ROUTES.has(route.name)) return 'back';
  try {
    const state = navigation.getState();
    const routes = state?.routes ?? [];
    const index = routes.findIndex((item) => item.key === route.key);
    if (index > 0) return 'back';
    const parentState = navigation.getParent()?.getState();
    // 掛在另一個堆疊裡的子堆疊（例如課務內的學分試算）的首頁也是推入的畫面。
    if (parentState?.type === 'stack') return 'back';
    // 跨分頁開啟的畫面可能單獨落在另一個分頁堆疊的最底層。它不是該分頁的首頁，
    // 分頁有返回紀錄時仍顯示返回；按下沿分頁紀錄回到開啟它的畫面。
    if (index === 0 && parentState?.type === 'tab' && navigation.canGoBack?.()) {
      const tab =
        parentState.routes.find((item) => !!state?.key && item.state?.key === state.key) ??
        parentState.routes[parentState.index ?? -1];
      const home = tab ? homeScreenForTab(tab.name) : undefined;
      if (home && route.name !== home) return 'back';
    }
  } catch {
    /* 單獨渲染（測試）時沒有導覽狀態 */
  }
  return 'brand';
}

/** 頂部列的三個動作，依目前所在的分頁堆疊決定導覽方式。 */
export function useTopBarActions(
  navigation: ChromeNavigation,
  route: { key: string; name: string },
) {
  return useMemo(() => {
    const onBack = () => {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate('Today', { screen: 'TodayHome' });
    };
    // 助理掛在根分頁「助理」（不顯示在分頁列）；navigate 會一路往上找到它。
    const onAsk = ASSISTANT_ROUTES.has(route.name)
      ? undefined
      : () => navigation.navigate('助理', { screen: 'AIChat', initial: false });
    const onNotifications = () => {
      // 目前堆疊有通知頁就直接推入（返回回到這裡）；否則開啟「交流」的通知。
      if (isRouteRegistered(navigation as never, 'Notifications')) {
        navigation.navigate('Notifications');
      } else {
        navigation.navigate('訊息', { screen: 'Notifications', initial: false });
      }
    };
    return { onBack, onAsk, onNotifications };
  }, [navigation, route.name]);
}

function useUnreadNotifications(): number {
  return useOptionalNotifications()?.unreadCount ?? 0;
}

function ConnectedTopBar({
  navigation,
  route,
  trailing,
  topInset,
  leading,
}: {
  navigation: ChromeNavigation;
  route: { key: string; name: string };
  trailing?: ReactNode;
  topInset?: number;
  leading: 'brand' | 'back' | 'none';
}) {
  const actions = useTopBarActions(navigation, route);
  const unreadCount = useUnreadNotifications();
  return (
    <AppTopBar
      leading={leading}
      onBack={actions.onBack}
      onAsk={actions.onAsk}
      onNotifications={actions.onNotifications}
      unreadCount={unreadCount}
      trailing={trailing}
      topInset={topInset}
    />
  );
}

/**
 * 取代原生標題列：頂部列＋頁面標題（Figma 的頁面標題在內容區 30/40 粗體）。
 * 保留畫面設定的 headerTitle（例如對話對象）與 headerRight。
 */
export function AppStackHeader({ navigation, route, options, back }: NativeStackHeaderProps) {
  useThemeVersion();
  const nav = navigation as unknown as ChromeNavigation;
  const derived = back ? 'back' : topBarLeadingFor(nav, route);
  // 畫面明確關掉返回（例如送出後的結果頁）時，推入畫面不顯示返回。
  const leading = derived === 'back' && options.headerBackVisible === false ? 'none' : derived;
  const trailing = options.headerRight?.({ tintColor: theme.colors.accent, canGoBack: !!back });
  const customTitle =
    typeof options.headerTitle === 'function'
      ? options.headerTitle({ children: options.title ?? route.name, tintColor: theme.colors.text })
      : null;
  const titleText =
    typeof options.headerTitle === 'string' ? options.headerTitle : (options.title ?? '');
  return (
    <View style={{ backgroundColor: theme.colors.bg }}>
      <ConnectedTopBar
        navigation={nav}
        route={route}
        trailing={trailing}
        leading={leading}
      />
      {customTitle ? (
        <View style={styles.titleRow}>{customTitle}</View>
      ) : titleText ? (
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
          style={[styles.title, { color: theme.colors.text }]}
        >
          {titleText}
        </Text>
      ) : null}
    </View>
  );
}

/** 全螢幕呈現（modal 等）不加頂部列。 */
function wantsChrome(options: NativeStackNavigationOptions): boolean {
  const presentation = options.presentation;
  return !presentation || presentation === 'card';
}

/**
 * 自繪標題的畫面（headerShown: false）在上方加頂部列。頂部列已處理安全區，
 * 畫面內以 useSafeAreaInsets 計算的上方留白改為 0，避免重複留白。
 */
function TopBarScreenLayout({
  navigation,
  route,
  options,
  children,
}: {
  navigation: ChromeNavigation;
  route: { key: string; name: string };
  options: NativeStackNavigationOptions;
  children: React.ReactElement;
}) {
  const insets = useSafeAreaInsets();
  const contentInsets = useMemo<EdgeInsets>(() => ({ ...insets, top: 0 }), [insets]);
  if (options.headerShown !== false || !wantsChrome(options) || NESTED_STACK_ROUTES.has(route.name)) {
    return children;
  }
  return (
    <View style={styles.layout}>
      <ConnectedTopBar
        navigation={navigation}
        route={route}
        leading={topBarLeadingFor(navigation, route)}
      />
      <SafeAreaInsetsContext.Provider value={contentInsets}>
        <AppTopBarPresenceContext.Provider value>
          <View style={styles.layout}>{children}</View>
        </AppTopBarPresenceContext.Provider>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

export function appTopBarScreenLayout(props: {
  navigation: unknown;
  route: { key: string; name: string };
  options: NativeStackNavigationOptions;
  children: React.ReactElement;
}) {
  return (
    <TopBarScreenLayout
      navigation={props.navigation as ChromeNavigation}
      route={props.route}
      options={props.options}
      children={props.children}
    />
  );
}

function renderAppStackHeader(props: NativeStackHeaderProps) {
  return <AppStackHeader {...props} />;
}

/**
 * 學校分頁堆疊共用的導覽外觀：既有堆疊選項＋頂部列。
 * 用法：`const chrome = useAppStackChrome();`
 * `<Stack.Navigator screenOptions={chrome.screenOptions} screenLayout={chrome.screenLayout}>`
 */
export function useAppStackChrome(): {
  screenOptions: NativeStackNavigationOptions;
  screenLayout: typeof appTopBarScreenLayout;
} {
  const base = useStackScreenOptions();
  const screenOptions = useMemo<NativeStackNavigationOptions>(
    () => ({ ...base, header: renderAppStackHeader }),
    [base],
  );
  return { screenOptions, screenLayout: appTopBarScreenLayout };
}

const styles = StyleSheet.create({
  bar: { width: '100%' },
  layout: { flex: 1 },
  row: {
    minHeight: APP_TOP_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  spacer: { flex: 1 },
  trailing: { flexDirection: 'row', alignItems: 'center' },
  wordmark: { fontSize: 22, lineHeight: 30, fontWeight: '700', letterSpacing: 0 },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  ask: {
    minHeight: 44,
    minWidth: 92,
    paddingHorizontal: 16,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  askLabel: { fontSize: 16, lineHeight: 24, fontWeight: '500', letterSpacing: 0 },
  badge: {
    position: 'absolute',
    top: -5,
    right: -9,
    minWidth: 16,
    minHeight: 16,
    paddingHorizontal: 4,
    borderRadius: 9999,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 9, lineHeight: 12, fontWeight: '700' },
  titleRow: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8 },
  title: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 8,
    fontSize: 30,
    lineHeight: 40,
    fontWeight: '700',
    letterSpacing: 0,
  },
});
