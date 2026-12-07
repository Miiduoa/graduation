import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, Keyboard, Text, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  dismissAssistantContinuation,
  getAssistantContinuation,
  subscribeAssistantContinuation,
  type AssistantContinuation,
} from '../services/assistantContinuation';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { usePresence } from '../ui/motion';
// The light metrics module, not CampusTabBar itself (which also re-exports this):
// importing the bar would pull its permission and unread-message hooks into this host.
import { campusTabBarHeight } from '../app/campusTabBarMetrics';

/** Gap between the return pill and the tab bar (or the home indicator). */
const PILL_GAP = 12;

type NavigationRef = {
  isReady: () => boolean;
  getRootState: () => { key: string } | undefined;
  getCurrentRoute: () => { key: string } | undefined;
  addListener: (event: 'state', listener: () => void) => () => void;
};

/** One optional return action above the existing navigation, never a second chat. */
export function AssistantContinuationHost({
  navigationRef,
  hasTabBar = false,
}: {
  navigationRef: NavigationRef;
  hasTabBar?: boolean;
}) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const [, updateNavigation] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const ticket = useSyncExternalStore(
    subscribeAssistantContinuation,
    getAssistantContinuation,
    getAssistantContinuation,
  );
  const observedAway = useRef<AssistantContinuation | null>(null);
  useEffect(() => {
    const observeReturn = () => {
      const current = getAssistantContinuation();
      if (observedAway.current !== current) observedAway.current = null;
      if (!current || !navigationRef.isReady()) return;
      // Once the original navigation tree is gone, the old return address
      // must not reappear even if a later tree exposes the same route again.
      const rootKey = navigationRef.getRootState()?.key;
      if (!rootKey) return;
      if (rootKey !== current.rootKey || !current.isCurrent()) {
        observedAway.current = null;
        dismissAssistantContinuation(current);
        return;
      }
      const activeKey = navigationRef.getCurrentRoute()?.key;
      if (!activeKey) return;
      if (activeKey !== current.sourceRouteKey) {
        observedAway.current = current;
      } else if (observedAway.current === current) {
        // A manual back/tab return completes the handoff just like the return button.
        observedAway.current = null;
        dismissAssistantContinuation(current);
      }
    };
    const unsubscribeState = navigationRef.addListener('state', () => {
      observeReturn();
      updateNavigation((value) => value + 1);
    });
    const unsubscribeTicket = subscribeAssistantContinuation(observeReturn);
    observeReturn();
    return () => {
      unsubscribeState();
      unsubscribeTicket();
    };
  }, [navigationRef]);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const live =
    !!ticket &&
    !keyboardOpen &&
    navigationRef.isReady() &&
    navigationRef.getRootState()?.key === ticket.rootKey &&
    ticket.isCurrent();
  const activeKey = live ? navigationRef.getCurrentRoute()?.key : undefined;
  const visible = live && !!activeKey && activeKey !== ticket.sourceRouteKey;
  // The pill fades in and out; while leaving it is already out of reach of taps and
  // screen readers, so it never offers a return that is no longer valid.
  const shownTicket = useRef(ticket);
  if (visible) shownTicket.current = ticket;
  const presence = usePresence(visible);
  const current = visible ? ticket : shownTicket.current;
  if (!presence.isPresent || !current) return null;
  return (
    <Animated.View
      pointerEvents={visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={[
        {
          position: 'absolute',
          right: 16,
          // The tab bar sits in layout below the screens and this host floats above
          // the whole container, so it clears the bar's real height when one is shown.
          bottom:
            (hasTabBar ? campusTabBarHeight(fontScale, insets.bottom) : insets.bottom) + PILL_GAP,
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: theme.colors.surface,
          borderRadius: 24,
          borderWidth: 1,
          borderColor: theme.colors.border,
          shadowColor: '#000',
          shadowOpacity: 0.12,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
          elevation: 4,
        },
        presence.style,
      ]}
    >
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel="接著問 nuni"
        onPress={() => {
          const ticket = current;
          // The press can be delivered after a navigation transition has hidden
          // this view. Re-check the live destination before using its return address.
          if (getAssistantContinuation() !== ticket || !navigationRef.isReady()) return;
          const rootKey = navigationRef.getRootState()?.key;
          if (!rootKey) return;
          if (rootKey !== ticket.rootKey || !ticket.isCurrent()) {
            dismissAssistantContinuation(ticket);
            return;
          }
          const routeKey = navigationRef.getCurrentRoute()?.key;
          if (!routeKey || routeKey === ticket.sourceRouteKey) return;
          ticket.resume();
        }}
        style={{ minHeight: 48, justifyContent: 'center', paddingLeft: 18, paddingRight: 12 }}
      >
        <Text style={{ fontSize: 15, fontWeight: '600', color: theme.colors.accent }}>
          接著問 nuni
        </Text>
      </ActionPressable>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel="收起接續入口"
        onPress={() => dismissAssistantContinuation(current)}
        style={{ minWidth: 44, minHeight: 48, justifyContent: 'center', alignItems: 'center' }}
      >
        <Text style={{ fontSize: 20, color: theme.colors.muted }}>×</Text>
      </ActionPressable>
    </Animated.View>
  );
}
