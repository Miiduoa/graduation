'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  agentAskHeard,
  agentAskIsGrounded,
  analyzeAgentUtterance,
  answerAgentAsk,
  buildAgentSituation,
  parseAgentAsk,
} from '@campus/shared/src/agentAsk';
import { activeAgentInsights } from '@campus/shared/src/agentInsights';
import type { AgentMindMemory } from '@campus/shared/src/agentLearning';
import {
  actOnAgentInsight,
  agentCoverageLines,
  cancelAgentReminders,
  composeAgentBrief,
  forgetInAgentMind,
  markAgentMindSeen,
  openAgentInsight,
  pauseAgentMind,
  pickAgentNudge,
  rememberInAgentMind,
  unwatchInAgentMind,
  updateAgentMindSettings,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { createAgentPerceptionEngine, type AgentPerceptionEngine } from '@/lib/agentPerception/engine';
import {
  agentNotificationPermission,
  requestAgentNotificationPermission,
  type AgentNotificationPermission,
} from '@/lib/agentPerception/notify';
import { useClientHydrated } from '@/lib/useClientHydrated';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { rememberNotificationPopupPrefs } from '@/lib/notificationCenterStore';
import { AgentPerceptionContext, type AgentPerceptionValue } from './AgentPerceptionContext';

const MINUTE = 60_000;
/** A nudge is for something that just came up, not for old news found after a reload. */
const NUDGE_FRESH_MS = 15 * MINUTE;
/** How long a new watch may wait for a first look at the announcements before answering. */
const WATCH_READ_WAIT_MS = 4_000;
/** How many closed notes this tab remembers; far more than can be raised within NUDGE_FRESH_MS. */
const NUDGE_MEMORY = 50;

type View = { key: string | null; state: AgentMindState | null; now: number };
const EMPTY: View = { key: null, state: null, now: 0 };

/**
 * Keeps the assistant paying attention while the app is open: mounts one
 * attention loop for the signed-in account (or the guest) and the selected
 * campus, and hands what it noticed to the rest of the interface.
 */
export function AgentPerceptionProvider({ children }: { children: ReactNode }) {
  const { scope, loading } = usePersonalImportScope();
  const { user } = useAuth();
  const nuni = useOptionalNuniSession();
  const pathname = usePathname();
  const blocked = loading || !!nuni?.pendingLogout;
  const owner = scope.owner;
  const schoolId = scope.schoolId;
  const uid = user?.uid ?? null;
  const accountId = nuni?.session?.platformAccountId ?? null;
  const context = nuni?.session?.context ?? null;
  const key = blocked ? null : JSON.stringify([owner, schoolId, uid, accountId, context]);

  const engineRef = useRef<AgentPerceptionEngine | null>(null);
  const [view, setView] = useState<View>(EMPTY);
  /**
   * Every nudge this tab already showed or the user closed; the insights themselves stay new.
   * A list, not the last one only: once a newer note goes away, an older one the user already
   * closed must not come back as if it were news.
   */
  const [nudged, setNudged] = useState<readonly string[]>([]);
  const hydrated = useClientHydrated();
  /** Set once the user answers the browser's prompt; until then the browser's own record is read. */
  const [answered, setAnswered] = useState<AgentNotificationPermission | null>(null);
  const permission = answered ?? (hydrated ? agentNotificationPermission() : 'unsupported');

  useEffect(() => {
    if (!key) return;
    // A late change from this engine (an answer that finishes after a switch or unmount) must not
    // replace the view of the identity now on screen, nor update an unmounted provider.
    let live = true;
    const engine = createAgentPerceptionEngine({
      identity: { scope: { owner, schoolId }, uid, accountId, context },
      onChange: (state, now) => {
        if (live) setView({ key, state, now });
      },
    });
    engineRef.current = engine;
    engine.start();
    return () => {
      live = false;
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [key, owner, schoolId, uid, accountId, context]);

  useEffect(() => {
    if (key && pathname) engineRef.current?.visit(pathname);
  }, [key, pathname]);

  // Mirror the account's pop-up switches on this device, so a background tab can follow them.
  useEffect(() => {
    if (!uid || blocked) return;
    let live = true;
    void import('@/lib/firebase')
      .then(({ readNotificationPreferencesQuietly }) => readNotificationPreferencesQuietly(uid))
      .then((preferences) => {
        if (live && preferences) rememberNotificationPopupPrefs(owner, preferences);
      })
      .catch(() => {
        // Without the server copy the device keeps its last mirror, or the defaults.
      });
    return () => {
      live = false;
    };
  }, [uid, owner, blocked]);

  const state = key && view.key === key ? view.state : null;
  const now = view.now;

  const mutate = useCallback((reduce: (state: AgentMindState, now: number) => AgentMindState) => {
    engineRef.current?.mutate((current, at) => ({ state: reduce(current, at), result: null }));
  }, []);

  const actions = useMemo(
    () => ({
      // Read with the state, so that an answer to what the device just asked ("明天九點") is understood.
      canAnswer: (question: string) => parseAgentAsk(question, Date.now(), engineRef.current?.getState()) !== null,
      grounded: (question: string) => {
        const current = engineRef.current?.getState();
        const at = Date.now();
        const intent = parseAgentAsk(question, at, current);
        return !!current && !!intent && agentAskIsGrounded(current, intent, at);
      },
      heard: (sentence: string) => {
        const engine = engineRef.current;
        // Nothing left open is the usual case: then there is nothing to write.
        if (!engine?.getState()?.asked) return;
        engine.mutate((current, at) => ({ state: agentAskHeard(current, sentence, at), result: null }));
      },
      ask: async (question: string) => {
        const engine = engineRef.current;
        const intent = engine ? parseAgentAsk(question, Date.now(), engine.getState()) : null;
        if (!engine || !intent) return null;
        if (
          intent.type === 'watch_add' &&
          (!intent.request.domains.length || intent.request.domains.includes('announcement'))
        ) {
          // Look at the announcements first, so what already matches is reported now, not as news later.
          await Promise.race([
            engine.readAnnouncements(10 * MINUTE),
            new Promise<void>((resolve) => setTimeout(resolve, WATCH_READ_WAIT_MS)),
          ]);
        }
        return engine.mutate((current, at) => {
          const { state: next, reply } = answerAgentAsk(current, intent, at);
          return { state: next, result: reply };
        });
      },
      learn: (message: string): AgentMindMemory[] => {
        const engine = engineRef.current;
        if (!engine) return [];
        const candidates = analyzeAgentUtterance(message).candidates.filter((candidate) => !candidate.sensitive);
        if (!candidates.length) return [];
        return engine.mutate((current, at) => {
          if (!current.settings.learn) return { state: current, result: [] as AgentMindMemory[] };
          let next = current;
          const saved: AgentMindMemory[] = [];
          for (const candidate of candidates) {
            const result = rememberInAgentMind(next, candidate, 'learned', at);
            next = result.state;
            if (result.memory) saved.push(result.memory);
          }
          return { state: next, result: saved };
        });
      },
      act: (action: Parameters<AgentPerceptionValue['act']>[0]) => mutate((current, at) => actOnAgentInsight(current, action, at)),
      open: (id: string) => mutate((current, at) => openAgentInsight(current, id, at)),
      markSeen: (ids?: readonly string[]) => mutate((current, at) => markAgentMindSeen(current, at, ids)),
      forget: (ids: readonly string[] | 'all') => mutate((current, at) => forgetInAgentMind(current, ids, at)),
      unwatch: (ids: readonly string[]) => mutate((current, at) => unwatchInAgentMind(current, ids, at)),
      cancelReminders: (ids: readonly string[]) => mutate((current, at) => cancelAgentReminders(current, ids, at)),
      updateSettings: (patch: Parameters<AgentPerceptionValue['updateSettings']>[0]) =>
        mutate((current, at) => updateAgentMindSettings(current, patch, at)),
      pause: (until: number | null) => mutate((current, at) => pauseAgentMind(current, until, at)),
      situation: () => {
        const current = engineRef.current?.getState();
        return current ? buildAgentSituation(current, Date.now()) : '';
      },
      refresh: () => engineRef.current?.refresh({ network: true }),
      erase: () => engineRef.current?.erase(),
      requestSystemNotifications: async () => {
        const result = await requestAgentNotificationPermission();
        setAnswered(result);
        if (result === 'granted') mutate((current, at) => updateAgentMindSettings(current, { systemNotify: true }, at));
        return result;
      },
    }),
    [mutate],
  );

  const value = useMemo<AgentPerceptionValue>(() => {
    const enabled = !!state?.settings.enabled;
    const active = state && enabled ? activeAgentInsights(state.insights, now) : [];
    const nudge = state ? pickAgentNudge({
      ...state,
      insights: state.insights.filter((record) =>
        now - record.raisedAt < NUDGE_FRESH_MS && !nudged.includes(`${record.id}:${record.stage}`)),
    }, now, 'app') : null;
    return {
      ready: !!state,
      state,
      now,
      enabled,
      brief: state ? composeAgentBrief(state, now) : null,
      active,
      newCount: active.filter((record) => record.state === 'new').length,
      badgeCount: active.filter((record) => record.state === 'new' && record.level !== 'fyi').length,
      nudge,
      coverage: state && enabled ? agentCoverageLines(state.world) : [],
      notificationPermission: permission,
      dismissNudge: () => {
        if (!nudge) return;
        const closed = `${nudge.id}:${nudge.stage}`;
        // Bounded: a note older than NUDGE_FRESH_MS is never offered again anyway.
        setNudged((current) => (current.includes(closed) ? current : [...current, closed].slice(-NUDGE_MEMORY)));
      },
      ...actions,
    };
  }, [state, now, nudged, permission, actions]);

  return <AgentPerceptionContext.Provider value={value}>{children}</AgentPerceptionContext.Provider>;
}
