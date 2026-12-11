import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { rootNavigateNested, rootNavigateNested2 } from '../../app/rootNavigation';
import { agentHrefOpens, agentPathForRoute, agentRouteForHref, type AgentRoute } from '../../services/agentPerception/routes';
import { useAgentPerceptionVisit } from '../../state/agentPerception';
import { useOptionalAgentPerception } from '../../state/agentPerceptionContext';
import { useTabBarContentBottomPadding } from '../../ui/navigationTheme';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';

/** Long enough to read two lines; the item stays in the list after the note goes away. */
export const AGENT_NUDGE_SHOW_MS = 20_000;
/** Room for the 接著問 nuni pill, which sits in the same corner. */
const ABOVE_CONTINUATION = 64;

type NavigationRef = {
  isReady: () => boolean;
  getCurrentRoute: () => { key: string; name: string; params?: unknown } | undefined;
  addListener: (event: 'state', listener: () => void) => () => void;
  navigate?: (...args: never[]) => void;
};

function go(route: AgentRoute, navigationRef: NavigationRef) {
  try {
    if (route.nav === 'school') {
      if (route.nest) rootNavigateNested2(route.tab, route.nest, route.screen, route.params);
      else rootNavigateNested(route.tab, route.screen, route.params);
    }
    else if (navigationRef.isReady()) (navigationRef.navigate as unknown as (screen: string, params?: object) => void)?.(route.screen, route.params);
  } catch {
    // Navigation is best-effort; the note still closes.
  }
}

/**
 * The in-app note of "nuni 注意到" for the one thing a pass just raised (port of apps/web AgentNudge.tsx),
 * shown over the navigation it is mounted in, next to AssistantContinuationHost. It never takes focus,
 * goes away on its own after 20 s (not while a screen reader is on), and closing it does not handle
 * the item itself.
 *
 * It also records which screen is open for the activity log, only while that setting is on.
 */
export function AgentNudgeHost({
  navigationRef,
  hasTabBar = false,
  nav,
}: {
  navigationRef: NavigationRef;
  hasTabBar?: boolean;
  nav: 'school' | 'public';
}) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const tabPadding = useTabBarContentBottomPadding();
  const perception = useOptionalAgentPerception();
  const visit = useAgentPerceptionVisit();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const nudge = perception?.nudge ?? null;
  const noteKey = nudge ? `${nudge.id}:${nudge.stage}` : '';

  const latest = useRef(perception);
  latest.current = perception;
  const visitRef = useRef(visit);
  visitRef.current = visit;

  // Activity: the screen now open, recorded once per route and only when the user allowed it.
  const activity = !!perception?.state?.settings.enabled && !!perception?.state?.settings.activity;
  const owner = perception?.identity?.owner ?? null;
  const school = perception?.identity?.schoolId ?? null;
  useEffect(() => {
    if (!activity) return;
    let lastKey: string | null = null;
    const record = () => {
      const settings = latest.current?.state?.settings;
      if (!settings?.enabled || !settings.activity || !navigationRef.isReady()) return;
      const route = navigationRef.getCurrentRoute();
      if (!route || route.key === lastKey) return;
      lastKey = route.key;
      const path = agentPathForRoute(route.name, route.params);
      if (path) visitRef.current?.(path, null);
    };
    const unsubscribe = navigationRef.addListener('state', record);
    record();
    return unsubscribe;
  }, [navigationRef, activity, owner, school]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // The web note holds its timer while focus is inside it. A phone has no such focus to follow, so
  // while a screen reader is on the note stays until it is closed or handled.
  const [screenReader, setScreenReader] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isScreenReaderEnabled?.()
      .then((on) => {
        if (live) setScreenReader(on === true);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener?.('screenReaderChanged', (on: boolean) =>
      setScreenReader(on === true),
    );
    return () => {
      live = false;
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    if (!noteKey || screenReader) return;
    const timer = setTimeout(() => latest.current?.dismissNudge(), AGENT_NUDGE_SHOW_MS);
    return () => clearTimeout(timer);
  }, [noteKey, screenReader]);

  if (!perception || !nudge || keyboardOpen) return null;
  const schoolId = perception.identity?.schoolId ?? perception.state?.schoolId ?? '';
  const bottom = (hasTabBar ? tabPadding + 8 : insets.bottom + 12) + ABOVE_CONTINUATION;
  return (
    <View
      accessibilityLiveRegion="polite"
      testID="agent-nudge"
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom,
        backgroundColor: theme.colors.surface,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.border,
        paddingTop: 12,
        paddingLeft: 16,
        paddingRight: 4,
        paddingBottom: 4,
        shadowColor: '#000',
        shadowOpacity: 0.12,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 4,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, paddingRight: 4 }}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: theme.colors.muted }}>nuni 注意到</Text>
          <Text style={{ fontSize: 15, fontWeight: '600', color: theme.colors.text, marginTop: 2 }}>{nudge.title}</Text>
          {nudge.body ? <Text style={{ fontSize: 14, color: theme.colors.muted, marginTop: 2 }}>{nudge.body}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="關閉這則提醒"
          onPress={() => perception.dismissNudge()}
          style={{ minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text style={{ fontSize: 20, color: theme.colors.muted }}>×</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="看看 nuni 注意到的事"
          onPress={() => {
            // To the screen that holds the list; the item itself is left as it is.
            perception.dismissNudge();
            go(agentRouteForHref(null, { nav, schoolId }), navigationRef);
          }}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}
        >
          <Text style={{ fontSize: 15, fontWeight: '600', color: theme.colors.accent }}>看看</Text>
        </Pressable>
        {agentHrefOpens(nudge.href, { nav, schoolId }) ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`開啟：${nudge.title}`}
            onPress={() => {
              perception.open(nudge.id);
              perception.dismissNudge();
              go(agentRouteForHref(nudge.href, { nav, schoolId }), navigationRef);
            }}
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}
          >
            <Text style={{ fontSize: 15, fontWeight: '600', color: theme.colors.accent }}>開啟</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`知道了：${nudge.title}`}
          onPress={() => perception.act({ type: 'dismiss', id: nudge.id })}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}
        >
          <Text style={{ fontSize: 15, fontWeight: '600', color: theme.colors.text }}>知道了</Text>
        </Pressable>
      </View>
    </View>
  );
}
