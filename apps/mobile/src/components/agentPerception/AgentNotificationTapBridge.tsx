import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { isSchoolNavigationReady, rootNavigateNested, rootNavigateNested2, subscribeSchoolNavigationReady } from '../../app/rootNavigation';
import { isPublicNavigationReady, publicNavigationRef, subscribePublicNavigationReady } from '../../app/publicNavigation';
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponseAsync,
  getLastNotificationResponseAsync,
} from '../../services/notifications';
import { agentMindScopeKey } from '../../services/agentPerception/identity';
import { isAgentNotificationData } from '../../services/agentPerception/notificationPlan';
import { agentRouteForHref } from '../../services/agentPerception/routes';
import { useOptionalAgentPerception } from '../../state/agentPerceptionContext';

type ResponseLike = {
  notification?: { request?: { identifier?: string; content?: { data?: unknown } } };
  actionIdentifier?: string;
};

function keyOf(response: ResponseLike): string {
  const request = response.notification?.request;
  return `${request?.identifier ?? 'unknown'}:${response.actionIdentifier ?? 'default'}:${JSON.stringify(request?.content?.data ?? {})}`;
}

/**
 * Opens what a tapped "nuni 注意到" system notification is about (design C.7).
 *
 * Only our own payloads are taken (isAgentNotificationData); every other tap is left to its owner
 * and its stored response is never cleared here. A tap is held until the mind is ready and a
 * navigation is mounted; a tap planned for another owner or campus is dropped. The shared "last
 * response" slot is cleared only when it still holds the tap handled here.
 */
export function AgentNotificationTapBridge(): null {
  const perception = useOptionalAgentPerception();
  const latest = useRef(perception);
  latest.current = perception;
  const flushRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let cancelled = false;
    let liveTapCount = 0;
    let pending: ResponseLike | null = null;
    let handledKey: string | null = null;

    const clearIfSame = (response: ResponseLike) => {
      const generation = liveTapCount;
      const identifier = response.notification?.request?.identifier;
      void getLastNotificationResponseAsync()
        .then((last) => {
          if (cancelled || generation !== liveTapCount || !last) return;
          const request = (last as ResponseLike).notification?.request;
          if (request?.identifier !== identifier || !isAgentNotificationData(request?.content?.data)) return;
          return clearLastNotificationResponseAsync();
        })
        .catch(() => undefined);
    };

    const flush = () => {
      if (cancelled || !pending) return;
      const context = latest.current;
      const identity = context?.identity;
      if (!context || !context.ready || !identity) return;
      const response = pending;
      const data = response.notification?.request?.content?.data;
      if (!isAgentNotificationData(data)) {
        pending = null;
        return;
      }
      const key = keyOf(response);
      if (key === handledKey) {
        pending = null;
        return;
      }
      if (data.scope !== agentMindScopeKey(identity)) {
        // Planned for someone who is no longer signed in here: nothing of theirs is opened.
        pending = null;
        handledKey = key;
        if (__DEV__) console.warn('[nuni 注意到] 略過另一個身分的通知');
        clearIfSame(response);
        return;
      }
      const nav = isSchoolNavigationReady() ? 'school' : isPublicNavigationReady() ? 'public' : null;
      if (!nav) return;
      pending = null;
      handledKey = key;
      const route = agentRouteForHref(data.href, { nav, schoolId: identity.schoolId });
      try {
        if (route.nav === 'school') {
          if (route.nest) rootNavigateNested2(route.tab, route.nest, route.screen, route.params);
          else rootNavigateNested(route.tab, route.screen, route.params);
        }
        else (publicNavigationRef.navigate as (screen: string, params?: object) => void)(route.screen, route.params);
      } catch {
        // Navigation is best-effort; the insight is still marked as opened.
      }
      try {
        context.open(data.insightId);
      } catch {
        // The provider owns its own errors.
      }
      clearIfSame(response);
    };
    flushRef.current = flush;

    const sub = addNotificationResponseReceivedListener((response) => {
      if (cancelled) return;
      liveTapCount += 1;
      const data = (response as ResponseLike).notification?.request?.content?.data;
      // A newer tap on anything else supersedes one of ours still waiting; it is not ours to handle.
      pending = isAgentNotificationData(data) ? (response as ResponseLike) : null;
      flush();
    });
    void getLastNotificationResponseAsync()
      .then((response) => {
        if (cancelled || liveTapCount || !response) return;
        if (!isAgentNotificationData((response as ResponseLike).notification?.request?.content?.data)) return;
        pending = response as ResponseLike;
        flush();
      })
      .catch(() => undefined);
    const unsubscribeSchool = subscribeSchoolNavigationReady(flush);
    const unsubscribePublic = subscribePublicNavigationReady(flush);
    return () => {
      cancelled = true;
      flushRef.current = () => undefined;
      sub.remove();
      unsubscribeSchool();
      unsubscribePublic();
    };
  }, []);

  const ready = !!perception?.ready;
  const owner = perception?.identity?.owner ?? null;
  const schoolId = perception?.identity?.schoolId ?? null;
  useEffect(() => {
    flushRef.current();
  }, [ready, owner, schoolId]);

  return null;
}
