import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import {
  agentAskHeard,
  agentAskIsGrounded,
  analyzeAgentUtterance,
  answerAgentAsk,
  buildAgentSituation,
  parseAgentAsk,
} from '@campus/shared/src/agentAsk';
import { activeAgentInsights, type AgentInsightRecord } from '@campus/shared/src/agentInsights';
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
import { createAgentMindEngine, type AgentMindEngine } from '../services/agentPerception/engine';
import { agentMindIdentityFromScope, agentMindScopeKey, type AgentMindIdentity } from '../services/agentPerception/identity';
import {
  agentNotificationPermission,
  cancelAgentNotifications,
  deliveredAgentNotifications,
  requestAgentNotificationPermission,
  syncAgentNotifications,
} from '../services/agentPerception/notificationScheduler';
import { publishAgentUnreadReading, subscribeAgentReadings } from '../services/agentPerception/readings';
import { readAgentNotified, type AgentNotifiedEntry } from '../services/agentPerception/store';
import type { AgentNotificationPermission, AgentPerceptionValue } from '../services/agentPerception/types';
import { subscribePersonalImports } from '../services/personalImports';
import { subscribeTimetableChanges } from '../widgets/timetableChanges';
import { AgentPerceptionContext } from './agentPerceptionContext';
import { useAuth } from './auth';
import { useOptionalNotifications } from './notifications';
import { usePersonalImportScope } from './personalImportScope';

const MINUTE = 60_000;
/** A nudge is for something that just came up, not for old news found after a restart. */
export const AGENT_NUDGE_FRESH_MS = 15 * MINUTE;
/** How long a new watch may wait for a first look at the announcements before answering. */
export const AGENT_WATCH_READ_WAIT_MS = 4_000;
/** System notifications are planned this long after the last change, so a burst plans once. */
export const AGENT_PLAN_DEBOUNCE_MS = 2_000;
/** How many closed notes are remembered; far more than can be raised within AGENT_NUDGE_FRESH_MS. */
const NUDGE_MEMORY = 50;

type View = { key: string | null; state: AgentMindState | null; now: number };
const EMPTY: View = { key: null, state: null, now: 0 };
/** The note a pass offered: one of the insights that pass raised (amendment 3). */
type Offer = { key: string; id: string; stage: number; raisedAt: number };

const noop = () => undefined;

/** 'inactive' is transient on iOS (app switcher, Control Center, a permission dialog): not a change. */
function inForeground(status: AppStateStatus | null | undefined): boolean {
  return status !== 'background';
}

/** An insight the system already showed (same insight, same level, its time has come) is not shown again in-app. */
function shownBySystem(record: AgentInsightRecord, ledger: readonly AgentNotifiedEntry[], now: number): boolean {
  return ledger.some((entry) => entry.insightId === record.id && entry.level === record.level && entry.fireAt <= now);
}

/**
 * Records a visit to a screen for the "nuni 注意到" activity log. Null outside the provider.
 * Used by the navigation listener in AgentNudgeHost; the visit is kept only while activity
 * learning is on.
 */
export const AgentPerceptionVisitContext = createContext<((path: string, label?: string | null) => void) | null>(null);
AgentPerceptionVisitContext.displayName = 'AgentPerceptionVisitContext';

export function useAgentPerceptionVisit(): ((path: string, label?: string | null) => void) | null {
  return useContext(AgentPerceptionVisitContext);
}

/**
 * Keeps "nuni 注意到" paying attention while the app is open, for the identity on this phone
 * (usePersonalImportScope) and the campus it chose. Port of apps/web AgentPerceptionProvider.tsx.
 *
 * - One engine per identity. When the identity changes, the old engine stops without saving, the
 *   old identity's planned notifications are cancelled, and nothing it held or still had in flight
 *   reaches the new identity's view. No identity (loading, signing out) cancels all of ours.
 * - AppState: 'active' replays what the system already announced while the app was away, then
 *   passes; 'background' makes a final pass, writes, and plans once; 'inactive' is ignored.
 * - System notifications are re-planned after a pass that changed the fingerprint, debounced, while
 *   in the foreground.
 */
export function AgentPerceptionProvider({ children }: { children: React.ReactNode }) {
  const scope = usePersonalImportScope();
  const auth = useAuth();
  const notifications = useOptionalNotifications();
  const uid = auth.user?.uid ?? null;
  const owner = scope?.owner ?? null;
  const schoolId = scope?.schoolId ?? null;
  const identity = useMemo<AgentMindIdentity | null>(
    () => (owner && schoolId ? agentMindIdentityFromScope({ owner, schoolId }) : null),
    [owner, schoolId],
  );
  const key = identity ? JSON.stringify([identity.owner, identity.schoolId, uid]) : null;
  const keyRef = useRef(key);
  keyRef.current = key;

  const engineRef = useRef<AgentMindEngine | null>(null);
  /** The replay and first pass running after a start or a return to the foreground, if any. */
  const wakeRef = useRef<{ engine: AgentMindEngine; promise: Promise<void> } | null>(null);
  /** Plan system notifications soon (set by the running engine's effect). */
  const planSoonRef = useRef<() => void>(noop);
  const scopeRef = useRef<string | null>(null);
  const [view, setView] = useState<View>(EMPTY);
  const [offer, setOffer] = useState<Offer | null>(null);
  /** Notes already closed here; the insights themselves stay new. */
  const [nudged, setNudged] = useState<readonly string[]>([]);
  const [permission, setPermission] = useState<AgentNotificationPermission>('undetermined');
  const permissionRef = useRef(permission);

  const readPermission = useCallback(async () => {
    let next: AgentNotificationPermission;
    try {
      next = await agentNotificationPermission();
    } catch {
      return;
    }
    const changed = next !== permissionRef.current;
    permissionRef.current = next;
    setPermission(next);
    // Allowed or taken back in the system settings meanwhile: what is planned follows.
    if (changed) planSoonRef.current();
  }, []);

  useEffect(() => {
    void readPermission();
  }, [readPermission]);

  useEffect(() => {
    const scopeKey = identity ? agentMindScopeKey(identity) : null;
    const previous = scopeRef.current;
    scopeRef.current = scopeKey;
    if (!identity || !key || !scopeKey) {
      // No one is signed in here right now: no alarm may keep showing someone's items.
      void cancelAgentNotifications(null).catch(noop);
      return;
    }
    if (previous && previous !== scopeKey) void cancelAgentNotifications(previous).catch(noop);

    let live = true;
    const isCurrent = () => live && keyRef.current === key;
    let planTimer: ReturnType<typeof setTimeout> | null = null;
    let planDirty = false;
    let waking: Promise<void> | null = null;

    const clearPlanTimer = () => {
      if (planTimer) clearTimeout(planTimer);
      planTimer = null;
    };
    const planNow = () => {
      clearPlanTimer();
      planDirty = false;
      const current = engine.getState();
      // A mind that is not the stored one (storage refused the read, or the key holds another
      // owner's copy) knows none of the stored reminders: a plan from it would take their alarms back.
      if (!isCurrent() || !current || !engine.isStored()) return Promise.resolve();
      return syncAgentNotifications(identity, current, { world: engine.getWorld(), isCurrent }).then(noop, noop);
    };
    const planSoon = () => {
      planDirty = true;
      if (!isCurrent()) return;
      if (!engine.isForeground()) {
        // Asked for in the background (the final pass on the way out, or an identity that resolved
        // after the app left): no later foreground plan is coming, and the cold start may have taken
        // every alarm back, so plan now, best effort.
        void planNow();
        return;
      }
      clearPlanTimer();
      planTimer = setTimeout(() => void planNow(), AGENT_PLAN_DEBOUNCE_MS);
    };

    const offerNudge = (raised: AgentInsightRecord[], state: AgentMindState, now: number) => {
      const ids = new Set(raised.map((record) => record.id));
      const candidates = state.insights.filter((record) => ids.has(record.id));
      void readAgentNotified(identity, now)
        .catch(() => [] as AgentNotifiedEntry[])
        .then((ledger) => {
          if (!isCurrent()) return;
          // Drop what the system already showed before picking, so it cannot hide something new.
          const fresh = candidates.filter((record) => !shownBySystem(record, ledger, now));
          const pick = pickAgentNudge({ ...state, insights: fresh }, now, 'app');
          if (pick) setOffer({ key, id: pick.id, stage: pick.stage, raisedAt: now });
        });
    };

    const engine = createAgentMindEngine({
      identity,
      firebaseUid: uid,
      foreground: inForeground(AppState.currentState),
      isCurrent,
      onRaised: offerNudge,
      onPlanNeeded: planSoon,
      cancelNotifications: () => cancelAgentNotifications(scopeKey),
    });
    engineRef.current = engine;
    planSoonRef.current = planSoon;
    const unsubscribeEngine = engine.subscribe(() => {
      if (isCurrent()) setView({ key, state: engine.getState(), now: Date.now() });
    });

    /**
     * Replay what the system announced while the app was away (amendment 5). It runs to the end even
     * if the app leaves meanwhile: the last pass on the way out waits for it, else that pass would
     * report what the system showed as missed.
     */
    let catching: Promise<void> | null = null;
    const catchUp = (): Promise<void> => {
      if (catching) return catching;
      const job = (async () => {
        const delivered = await deliveredAgentNotifications(identity, Date.now()).catch(() => [] as AgentNotifiedEntry[]);
        if (!isCurrent()) return;
        await engine.replay(delivered.map((entry) => entry.fireAt));
      })().finally(() => {
        catching = null;
      });
      catching = job;
      return job;
    };

    /** Replay, then look. */
    const wake = (): Promise<void> => {
      if (waking) return waking;
      const job = (async () => {
        await catchUp();
        if (!isCurrent() || !engine.isForeground()) return;
        await engine.refresh('foreground');
      })().finally(() => {
        waking = null;
        if (wakeRef.current?.promise === job) wakeRef.current = null;
      });
      waking = job;
      wakeRef.current = { engine, promise: job };
      return job;
    };

    const onAppState = (next: AppStateStatus) => {
      if (!isCurrent()) return;
      if (next === 'active') {
        if (engine.isForeground()) return;
        engine.setForeground(true);
        void readPermission();
        if (engine.isReady()) void wake();
        if (planDirty) planSoon();
      } else if (next === 'background') {
        if (!engine.isForeground()) return;
        engine.setForeground(false);
        clearPlanTimer();
        void (async () => {
          if (catching) await catching;
          await engine.refresh('background');
          await engine.flush();
          // Best effort: the app may be suspended before this finishes; reconcile is idempotent.
          if (planDirty && isCurrent()) await planNow();
        })().catch(noop);
      }
    };
    const appState = AppState.addEventListener('change', onAppState);

    const onSource = () => {
      if (isCurrent()) void engine.refresh('source');
    };
    const unsubscribeImports = subscribePersonalImports(onSource);
    const unsubscribeTimetable = subscribeTimetableChanges(onSource);
    const unsubscribeReadings = subscribeAgentReadings(onSource);

    void (async () => {
      await engine.start();
      if (!isCurrent()) return;
      setView({ key, state: engine.getState(), now: Date.now() });
      if (engine.isForeground()) await wake();
    })().catch(noop);

    return () => {
      live = false;
      clearPlanTimer();
      appState.remove();
      unsubscribeEngine();
      unsubscribeImports();
      unsubscribeTimetable();
      unsubscribeReadings();
      if (planSoonRef.current === planSoon) planSoonRef.current = noop;
      if (engineRef.current === engine) engineRef.current = null;
      if (wakeRef.current?.engine === engine) wakeRef.current = null;
      // Stop without saving: a decision was already written when it was made.
      void engine.dispose();
    };
  }, [identity, key, uid, readPermission]);

  // The unread count the messages provider already loaded, filed under the account that loaded it.
  const unreadCount = notifications?.unreadCount ?? null;
  const unreadLoading = notifications?.loading ?? true;
  const unreadError = notifications?.error ?? null;
  const unreadHasMore = notifications?.hasMore ?? false;
  const unreadSchool = identity?.schoolId ?? null;
  useEffect(() => {
    if (!uid || !unreadSchool || unreadCount === null || unreadLoading || unreadError) return;
    publishAgentUnreadReading({
      ownerKey: `firebase:${uid}`,
      schoolId: unreadSchool,
      checkedAt: Date.now(),
      // Only the first page is loaded: the count is partial while more pages exist.
      complete: !unreadHasMore,
      value: { count: unreadCount },
    });
  }, [uid, unreadSchool, unreadCount, unreadLoading, unreadError, unreadHasMore]);

  const state = key && view.key === key ? view.state : null;
  const now = view.now;

  /** A decision applied at once and written through the store's queue. */
  const mutate = useCallback((reduce: (state: AgentMindState, now: number) => AgentMindState) => {
    void engineRef.current?.mutate(reduce).catch(noop);
  }, []);

  const visit = useCallback((path: string, label?: string | null) => {
    engineRef.current?.visit(path, label);
  }, []);

  const actions = useMemo(
    () => ({
      // Read with the mind as it is, so that an answer to what the phone just asked ("明天九點") is understood.
      canAnswer: (question: string) =>
        parseAgentAsk(question, Date.now(), engineRef.current?.isReady() ? engineRef.current.getState() : null) !== null,
      grounded: (question: string) => {
        const current = engineRef.current?.isReady() ? engineRef.current.getState() : null;
        const at = Date.now();
        const intent = parseAgentAsk(question, at, current);
        return !!current && !!intent && agentAskIsGrounded(current, intent, at);
      },
      heard: (sentence: string) => {
        const engine = engineRef.current;
        // Nothing left open is the usual case: then there is nothing to write.
        if (!engine?.isReady() || !engine.getState()?.asked) return;
        void engine.mutate((current, at) => agentAskHeard(current, sentence, at)).catch(noop);
      },
      ask: async (question: string) => {
        const engine = engineRef.current;
        const intent = engine?.isReady() ? parseAgentAsk(question, Date.now(), engine.getState()) : null;
        if (!engine || !intent) return null;
        if (
          intent.type === 'watch_add' &&
          (!intent.request.domains.length || intent.request.domains.includes('announcement'))
        ) {
          // Look at the announcements first, so what already matches is reported now, not as news later.
          let timer: ReturnType<typeof setTimeout> | null = null;
          await Promise.race([
            engine.readAnnouncements(10 * MINUTE).catch(noop),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, AGENT_WATCH_READ_WAIT_MS);
            }),
          ]);
          if (timer) clearTimeout(timer);
        }
        // Null once the identity changed meanwhile: the answer belongs to no one on screen.
        return engine.decide((current, at) => {
          const { state: next, reply } = answerAgentAsk(current, intent, at);
          return { state: next, result: reply };
        });
      },
      learn: (message: string): AgentMindMemory[] => {
        const engine = engineRef.current;
        if (!engine?.isReady()) return [];
        const candidates = analyzeAgentUtterance(message).candidates.filter((candidate) => !candidate.sensitive);
        if (!candidates.length) return [];
        let saved: AgentMindMemory[] = [];
        // decide applies the reducer synchronously before it writes, so the result is known here.
        void engine
          .decide((current, at) => {
            if (!current.settings.learn) return { state: current, result: [] as AgentMindMemory[] };
            let next = current;
            const kept: AgentMindMemory[] = [];
            for (const candidate of candidates) {
              const result = rememberInAgentMind(next, candidate, 'learned', at);
              next = result.state;
              if (result.memory) kept.push(result.memory);
            }
            saved = kept;
            return { state: next, result: kept };
          })
          .catch(noop);
        return saved;
      },
      act: (action: Parameters<AgentPerceptionValue['act']>[0]) => mutate((current, at) => actOnAgentInsight(current, action, at)),
      open: (id: string) => {
        // A tapped notification is often for what the replay is about to put on the list: open it
        // once the replay is done, on the same engine, so the tap is neither lost nor taken for a look.
        const engine = engineRef.current;
        if (!engine) return;
        const apply = () => {
          if (engineRef.current === engine) void engine.mutate((current, at) => openAgentInsight(current, id, at)).catch(noop);
        };
        const waiting = wakeRef.current;
        if (waiting && waiting.engine === engine) void waiting.promise.then(apply, apply);
        else apply();
      },
      markSeen: (ids?: readonly string[]) => mutate((current, at) => markAgentMindSeen(current, at, ids)),
      forget: (ids: readonly string[] | 'all') => mutate((current, at) => forgetInAgentMind(current, ids, at)),
      unwatch: (ids: readonly string[]) => mutate((current, at) => unwatchInAgentMind(current, ids, at)),
      cancelReminders: (ids: readonly string[]) => mutate((current, at) => cancelAgentReminders(current, ids, at)),
      updateSettings: (patch: Parameters<AgentPerceptionValue['updateSettings']>[0]) =>
        mutate((current, at) => updateAgentMindSettings(current, patch, at)),
      pause: (until: number | null) => mutate((current, at) => pauseAgentMind(current, until, at)),
      situation: () => {
        const current = engineRef.current?.isReady() ? engineRef.current.getState() : null;
        return current ? buildAgentSituation(current, Date.now()) : '';
      },
      refresh: async () => {
        await engineRef.current?.refresh('user');
      },
      erase: async () => {
        await engineRef.current?.erase();
      },
      requestSystemNotifications: async () => {
        let result: AgentNotificationPermission;
        try {
          result = await requestAgentNotificationPermission();
        } catch {
          result = permissionRef.current;
        }
        permissionRef.current = result;
        setPermission(result);
        if (result === 'granted') {
          mutate((current, at) => updateAgentMindSettings(current, { systemNotify: true }, at));
          planSoonRef.current();
        }
        return result;
      },
    }),
    [mutate],
  );

  const value = useMemo<AgentPerceptionValue>(() => {
    const enabled = !!state?.settings.enabled;
    const active = state && enabled ? activeAgentInsights(state.insights, now) : [];
    const record = state && offer && offer.key === key ? state.insights.find((item) => item.id === offer.id) ?? null : null;
    const closed = record ? `${record.id}:${record.stage}` : '';
    // Still worth interrupting for now: not handled, paused, muted or switched off since it was offered.
    const nudge =
      state &&
      record &&
      offer &&
      record.stage === offer.stage &&
      now - offer.raisedAt < AGENT_NUDGE_FRESH_MS &&
      !nudged.includes(closed) &&
      pickAgentNudge({ ...state, insights: [record] }, now, 'app') === record
        ? record
        : null;
    return {
      ready: !!state,
      identity: key ? identity : null,
      state,
      now,
      enabled,
      brief: state ? composeAgentBrief(state, now) : null,
      active,
      newCount: active.filter((item) => item.state === 'new').length,
      badgeCount: active.filter((item) => item.state === 'new' && item.level !== 'fyi').length,
      nudge,
      coverage: state && enabled ? agentCoverageLines(state.world) : [],
      notificationPermission: permission,
      dismissNudge: () => {
        if (!closed) return;
        // Bounded: a note older than AGENT_NUDGE_FRESH_MS is never offered again anyway.
        setNudged((current) => (current.includes(closed) ? current : [...current, closed].slice(-NUDGE_MEMORY)));
      },
      ...actions,
    };
  }, [state, now, offer, key, identity, nudged, permission, actions]);

  return (
    <AgentPerceptionContext.Provider value={value}>
      <AgentPerceptionVisitContext.Provider value={visit}>{children}</AgentPerceptionVisitContext.Provider>
    </AgentPerceptionContext.Provider>
  );
}
