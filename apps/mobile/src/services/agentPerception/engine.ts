import NetInfo from '@react-native-community/netinfo';
import { agentActivityEvent } from '@campus/shared/src/agentActivity';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  attendAgentMind,
  claimAgentSources,
  createAgentMind,
  nextAgentMindPassAt,
  recordAgentMindActivity,
  resetAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { buildAgentWorld, type AgentWorld } from '@campus/shared/src/agentPerception';
import {
  agentAccountOwnerKey,
  agentReadAt,
  agentReadsAccountSources,
  agentSourceCheckedAt,
  collectDeviceParts,
  createAgentCourseworkMemory,
  freshestParts,
  loadAgentAnnouncementReading,
  loadAgentCourseworkReading,
  partsFromReadings,
  watchesNeedAnnouncements,
  type AgentCollectDeps,
} from './collect';
import { AGENT_ACCOUNT_DOMAINS, agentIdentityReader, type AgentMindIdentity } from './identity';
import { readAgentReadings, type AgentAnnouncementReading, type AgentCourseworkReading } from './readings';
import {
  agentMindFingerprint,
  flushAgentMindWrites,
  lighterAgentMind,
  readAgentMind,
  removeAgentMind,
  writeAgentMind,
} from './store';

/**
 * The attention loop of "nuni 注意到" for one identity (owner and campus) on this phone.
 * Port of apps/web/src/lib/agentPerception/engine.ts without React and without AppState: the host
 * (state/agentPerception.tsx) owns the AppState listener and calls setForeground and refresh.
 *
 * A pass reads what the phone can see, compares it with what was known, and keeps what is worth
 * saying. Rules:
 * - passes run one at a time; a pass, or a network read, that finishes after dispose (the identity
 *   changed) or after erase is dropped and never written;
 * - a decision by the user is written at once; a routine pass writes only when the fingerprint changed;
 * - the timer runs only while the app is in the foreground, clamped to [1 s, AGENT_MAX_TIMER_MS];
 * - our own network reads happen only in the foreground, online, enabled, and coursework only for
 *   the identity's own Firebase sign-in;
 * - start() only loads. After start, and after each return to the foreground, no routine pass
 *   ('source', 'timer') runs until the host's own refresh('foreground' | 'user' | 'background'), so
 *   the host can first replay() what the system already announced while the app was closed.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const AGENT_COURSEWORK_EVERY_MS = 30 * MINUTE;
export const AGENT_ANNOUNCEMENTS_EVERY_MS = 2 * HOUR;
/** The web reads a wider page after this gap; the phone's feed read is already its full page. */
export const AGENT_CATCH_UP_MS = 24 * HOUR;
export const AGENT_RETRY_MS = 5 * MINUTE;
/** Leave the screens' own first requests alone before reading anything ourselves. */
export const AGENT_FIRST_READ_DELAY_MS = 8_000;
export const AGENT_SETTLE_MS = 150;
/** Even an unchanged mind is planned again once this much time has moved on. */
const PLAN_BUCKET_MS = 12 * HOUR;
export const AGENT_MIN_TIMER_MS = 1_000;
export const AGENT_MAX_TIMER_MS = 5 * MINUTE;

export type AgentRefreshReason = 'user' | 'source' | 'timer' | 'foreground' | 'background';

export type AgentEngineDeps = {
  identity: AgentMindIdentity;
  /** The Firebase uid signed in on this phone right now, or null. */
  firebaseUid: string | null;
  clock?: () => number;
  isOnline?: () => Promise<boolean>;
  /** Whether the app is in the foreground when the engine is created. Default true. */
  foreground?: boolean;
  /** False once the host's identity is no longer this engine's: results are then dropped. */
  isCurrent?: () => boolean;
  /** Insights the pass just made raised (new topics and escalations), and only those. */
  onRaised?: (raised: AgentInsightRecord[], state: AgentMindState, now: number) => void;
  /** The state worth planning system notifications from changed (the caller debounces). */
  onPlanNeeded?: (state: AgentMindState, world: AgentWorld | null) => void;
  /** erase(): take back this identity's planned system notifications (cancelAgentNotifications). */
  cancelNotifications?: () => Promise<unknown> | unknown;
  /** Test seams for the device sources. */
  collect?: Pick<AgentCollectDeps, 'loadImports' | 'loadOfflineTimetable' | 'readDorm'>;
  loadCoursework?: (uid: string, schoolId: string) => Promise<AgentCourseworkReading>;
  loadAnnouncements?: (schoolId: string) => Promise<AgentAnnouncementReading | null>;
};

export interface AgentMindEngine {
  /** Load the stored copy (or start fresh) and claim the account sources. Runs no pass. */
  start(): Promise<void>;
  /** Stop. With flush, what only memory holds is written first. Nothing is written afterwards. */
  dispose(opts?: { flush?: boolean }): Promise<void>;
  setForeground(active: boolean): void;
  isForeground(): boolean;
  isReady(): boolean;
  /**
   * Whether the state is the stored copy (or a fresh one at an empty key) and is written back. False
   * when the stored copy could not be read or is another owner's: the host then plans no system
   * notifications from it, since a fresh mind would take back the alarms planned from the stored one.
   */
  isStored(): boolean;
  getState(): AgentMindState | null;
  getWorld(): AgentWorld | null;
  subscribe(listener: () => void): () => void;
  /** Apply a decision by the user; written at once unless persist is 'fingerprint'. */
  mutate(fn: (state: AgentMindState, now: number) => AgentMindState, opts?: { persist?: 'now' | 'fingerprint' }): Promise<void>;
  /** Same as mutate, with a result; null when the engine is not ready or disposed. */
  decide<T>(
    fn: (state: AgentMindState, now: number) => { state: AgentMindState; result: T },
    opts?: { persist?: 'now' | 'fingerprint' },
  ): Promise<T | null>;
  refresh(reason?: AgentRefreshReason): Promise<void>;
  /**
   * What the system already announced while the app was closed: a background pass at each instant,
   * in order, that is later than the engine's last look (the stored stamp, a pass or a replayed
   * instant; a decision by the user does not count) and not later than now. Nothing is announced
   * in-app for them.
   */
  replay(instants: readonly number[]): Promise<void>;
  /** Read announcements now unless read within maxAgeMs; resolves once folded in. */
  readAnnouncements(maxAgeMs?: number): Promise<void>;
  /** The user opened a page. Kept in memory and saved with the next pass. */
  visit(path: string, label?: string | null): void;
  /** Forget everything gathered and taught for this identity; settings are kept. */
  erase(): Promise<void>;
  /** Write what only memory holds (going to the background) and wait for the write queue. */
  flush(): Promise<void>;
}

export function createAgentMindEngine(deps: AgentEngineDeps): AgentMindEngine {
  const { identity, firebaseUid } = deps;
  const { schoolId } = identity;
  const clock = deps.clock ?? Date.now;
  const readsAccount = agentReadsAccountSources(identity, firebaseUid);
  const ownerKey = agentAccountOwnerKey(identity, firebaseUid);
  const reader = agentIdentityReader(identity, readsAccount ? firebaseUid : null);
  const loadCoursework = deps.loadCoursework ?? ((uid: string, school: string) => loadAgentCourseworkReading(uid, school, clock));
  const loadAnnouncements = deps.loadAnnouncements ?? ((school: string) => loadAgentAnnouncementReading(school, clock));
  const isOnline =
    deps.isOnline ??
    (() =>
      NetInfo.fetch().then(
        (net) => net.isConnected !== false,
        () => false,
      ));

  let state: AgentMindState | null = null;
  /** Fingerprint of the stored copy as last read or written. */
  let persisted = '';
  /** Fingerprint of the last state storage refused; a routine pass retries only once it changes. */
  let refused = '';
  /** False when the key holds another owner's copy or one that cannot be read: it is never overwritten. */
  let writable = true;
  /**
   * When the engine last looked: the stored copy's stamp, then each pass and replayed instant. A
   * decision by the user also moves state.updatedAt, but it is not a look, so replay() goes by this.
   */
  let passedAt = 0;
  /** Fingerprint of the state the host was last asked to plan from. */
  let planned: string | null = null;
  let started = false;
  let ready = false;
  let disposed = false;
  let foreground = deps.foreground ?? true;
  /** No routine pass until the host's own pass (see the file comment). */
  let gated = true;
  /** Bumped by erase: anything read before it is dropped. */
  let epoch = 0;
  let chain: Promise<void> = Promise.resolve();
  let queuedPass: Promise<void> | null = null;
  let settle: { timer: ReturnType<typeof setTimeout>; promise: Promise<void> } | null = null;
  let passTimer: ReturnType<typeof setTimeout> | null = null;
  let firstReadTimer: ReturnType<typeof setTimeout> | null = null;
  let firstReadAt = Infinity;
  let ownCoursework: AgentCourseworkReading | null = null;
  let ownAnnouncements: AgentAnnouncementReading | null = null;
  let courseworkAttemptAt = 0;
  let announcementsAttemptAt = 0;
  let courseworkBusy = false;
  let announcementsBusy: Promise<void> | null = null;
  const memory = createAgentCourseworkMemory();
  const listeners = new Set<() => void>();

  const alive = () => !disposed && (deps.isCurrent ? deps.isCurrent() : true);

  /** A failing listener must not stop the loop or leave a pass half done. */
  const safely = (listener: () => void) => {
    try {
      listener();
    } catch {
      // The listener owns its own errors.
    }
  };

  const emit = () => {
    for (const listener of [...listeners]) safely(listener);
  };

  const plan = (now: number) => {
    const current = state;
    // A mind that is not the stored one knows none of the stored reminders: planning from it would
    // cancel their alarms.
    if (!current || !alive() || !writable) return;
    // The plan reaches only 36 hours (a week for reminders) ahead, so a mind that stays the same
    // while the app is kept alive for days is still planned again every 12 hours.
    const print = `${agentMindFingerprint(current)}|${Math.floor(now / PLAN_BUCKET_MS)}`;
    if (print === planned) return;
    planned = print;
    safely(() => deps.onPlanNeeded?.(current, current.world));
  };

  /** What another sign-in read under this owner is dropped before anything looks at it. */
  const own = (candidate: AgentMindState, now: number) =>
    claimAgentSources(candidate, { reader, domains: AGENT_ACCOUNT_DOMAINS, now });

  /** Serialize work: passes, replays and their writes run one after another. */
  const enqueue = (job: () => Promise<void>): Promise<void> => {
    const next = chain.then(job).catch(() => undefined);
    chain = next;
    return next;
  };

  const persist = async (always: boolean, force = false): Promise<void> => {
    const current = state;
    if (!current || !writable) return;
    if (disposed && !force) return;
    const print = agentMindFingerprint(current);
    if (print === persisted) return;
    if (!always && print === refused) return;
    const result = await writeAgentMind(identity, current);
    if (result === 'failed') {
      refused = print;
      return;
    }
    refused = '';
    if (result === 'lighter') {
      const light = lighterAgentMind(current, current.updatedAt);
      persisted = agentMindFingerprint(light);
      if (state === current) state = light;
    } else {
      persisted = print;
    }
  };

  const clearPassTimer = () => {
    if (passTimer) clearTimeout(passTimer);
    passTimer = null;
  };

  const clearFirstReadTimer = () => {
    if (firstReadTimer) clearTimeout(firstReadTimer);
    firstReadTimer = null;
  };

  const schedule = () => {
    clearPassTimer();
    const current = state;
    if (!alive() || !foreground || !current?.settings.enabled) return;
    const now = clock();
    const at = nextAgentMindPassAt(current, now);
    const delay = Math.min(AGENT_MAX_TIMER_MS, Math.max(AGENT_MIN_TIMER_MS, at - now));
    passTimer = setTimeout(tick, Number.isFinite(delay) ? delay : AGENT_MAX_TIMER_MS);
  };

  const attend = async (reason: AgentRefreshReason) => {
    if (!alive() || !state) return;
    if (!state.settings.enabled) {
      clearPassTimer();
      return;
    }
    const at = epoch;
    const collected = clock();
    const device = await collectDeviceParts({
      identity,
      now: collected,
      firebaseUid,
      previous: state.world,
      ...deps.collect,
    });
    // The identity changed, the engine stopped, or the user erased meanwhile: drop what was read.
    if (!alive() || at !== epoch || !state) return;
    const base = state;
    if (!base.settings.enabled) return;
    const now = Math.max(collected, clock());
    const parts = freshestParts(
      [
        ...device,
        ...partsFromReadings(identity, firebaseUid, now, { coursework: ownCoursework, announcements: ownAnnouncements }, memory),
      ],
      base.world,
      now,
    );
    const world = buildAgentWorld({ schoolId, now, parts });
    const result = attendAgentMind(base, { world, now, foreground: foreground && reason !== 'background' });
    state = result.state;
    passedAt = now;
    // Only what this pass raised may be announced (amendment 3).
    if (result.raised.length) safely(() => deps.onRaised?.(result.raised, result.state, now));
    emit();
    await persist(false);
    plan(now);
  };

  const runPass = (reason: AgentRefreshReason): Promise<void> => {
    if (!alive()) return Promise.resolve();
    // A pass already waiting will see everything this request would.
    if (queuedPass) return queuedPass;
    const pending = enqueue(async () => {
      queuedPass = null;
      try {
        await attend(reason);
      } finally {
        schedule();
      }
    });
    queuedPass = pending;
    return pending;
  };

  /** Several sources often change together; look once after they settle. */
  const passSoon = (): Promise<void> => {
    if (!alive() || gated) return Promise.resolve();
    if (settle) return settle.promise;
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    const timer = setTimeout(() => {
      settle = null;
      void runPass('source').then(resolve, resolve);
    }, AGENT_SETTLE_MS);
    settle = { timer, promise };
    return promise;
  };

  /** A finished network read: folded in now, or by the host's own pass when one is due first. */
  const foldIn = () => (gated ? Promise.resolve() : runPass('source'));

  const readCoursework = async () => {
    if (courseworkBusy || !readsAccount || !firebaseUid || !ownerKey || !state) return;
    const now = clock();
    const bus = readAgentReadings(ownerKey, schoolId).coursework;
    const last = Math.max(
      agentSourceCheckedAt(state.world, 'coursework', now),
      agentReadAt(courseworkAttemptAt, now),
      bus && bus.ownerKey === ownerKey ? agentReadAt(bus.checkedAt, now) : 0,
    );
    if (now - last < AGENT_COURSEWORK_EVERY_MS) return;
    courseworkBusy = true;
    courseworkAttemptAt = now;
    const at = epoch;
    try {
      const reading = await loadCoursework(firebaseUid, schoolId);
      if (!alive() || at !== epoch || !reading || reading.ownerKey !== ownerKey) return;
      ownCoursework = reading;
      await foldIn();
    } catch {
      // Try again sooner than a full interval.
      if (at === epoch) courseworkAttemptAt = now - AGENT_COURSEWORK_EVERY_MS + AGENT_RETRY_MS;
    } finally {
      courseworkBusy = false;
    }
  };

  const readAnnouncements = (maxAgeMs = AGENT_ANNOUNCEMENTS_EVERY_MS): Promise<void> => {
    // Switched off, or not in front of the user: no network reads at all, even when asked directly.
    if (!alive() || !foreground || !schoolId || schoolId === 'personal' || !state?.settings.enabled) return Promise.resolve();
    if (announcementsBusy) return announcementsBusy;
    const now = clock();
    const bus = readAgentReadings(ownerKey, schoolId).announcements;
    const checked = Math.max(
      agentSourceCheckedAt(state.world, 'announcement', now),
      bus ? agentReadAt(bus.checkedAt, now) : 0,
    );
    if (now - Math.max(checked, agentReadAt(announcementsAttemptAt, now)) < maxAgeMs) return Promise.resolve();
    announcementsAttemptAt = now;
    const at = epoch;
    const job = (async () => {
      try {
        if (!(await isOnline()) || !alive() || at !== epoch) {
          announcementsAttemptAt = 0;
          return;
        }
        const reading = await loadAnnouncements(schoolId);
        if (!alive() || at !== epoch || !reading) return;
        ownAnnouncements = reading;
        await foldIn();
      } catch {
        if (at === epoch) announcementsAttemptAt = now - AGENT_ANNOUNCEMENTS_EVERY_MS + AGENT_RETRY_MS;
      } finally {
        announcementsBusy = null;
      }
    })();
    announcementsBusy = job;
    return job;
  };

  /** Our own reads happen only for someone who is here, online, and has the assistant on. */
  const readNetwork = async (asked = false) => {
    if (!alive() || !foreground || !state?.settings.enabled) return;
    // Unless the user asked, leave the screens' own first requests alone. The wait is never longer
    // than the delay itself, whatever happens to the clock meanwhile.
    const wait = firstReadAt - clock();
    if (!asked && wait > 0 && (wait <= AGENT_FIRST_READ_DELAY_MS || firstReadAt === Infinity)) {
      if (!firstReadTimer && wait <= AGENT_FIRST_READ_DELAY_MS) {
        firstReadTimer = setTimeout(() => {
          firstReadTimer = null;
          void readNetwork();
        }, wait);
      }
      return;
    }
    const needsAnnouncements = watchesNeedAnnouncements(state.watches);
    if (!readsAccount && !needsAnnouncements) return;
    if (!(await isOnline()) || !alive() || !foreground || !state?.settings.enabled) return;
    void readCoursework();
    if (needsAnnouncements) void readAnnouncements();
  };

  function tick() {
    passTimer = null;
    if (!alive() || !foreground || gated) return;
    void runPass('timer');
    void readNetwork();
  }

  const decide = async <T>(
    fn: (current: AgentMindState, now: number) => { state: AgentMindState; result: T },
    opts: { persist?: 'now' | 'fingerprint' } = {},
  ): Promise<T | null> => {
    if (!alive() || !state) return null;
    const now = clock();
    const base = state;
    const { state: next, result } = fn(base, now);
    if (next && next !== base) {
      state = next;
      emit();
      await persist((opts.persist ?? 'now') === 'now');
      plan(clock());
      // What was decided may change what is worth saying right now.
      void passSoon();
    }
    return result;
  };

  return {
    async start() {
      if (started || disposed) return;
      started = true;
      const now = clock();
      const read = await readAgentMind(identity);
      if (!alive()) return;
      let base: AgentMindState;
      if (read.status === 'ok') {
        base = read.state;
        persisted = agentMindFingerprint(read.state);
        // A stamp dated in the future came from a clock since put back: when it looked cannot be told.
        passedAt = agentReadAt(base.updatedAt, now);
      } else {
        // Another owner's copy, or one that cannot be read, is never overwritten: run in memory.
        writable = read.status === 'empty';
        base = createAgentMind(schoolId, now);
        passedAt = now;
      }
      // Claiming is not a pass: the stored copy keeps its stamp, so replay() still sees when the last
      // pass ran (a fresh mind is stamped now and has nothing to replay).
      const claimed = own(base, now);
      state = claimed === base ? base : { ...claimed, updatedAt: base.updatedAt };
      ready = true;
      firstReadAt = clock() + AGENT_FIRST_READ_DELAY_MS;
      emit();
      // A copy another sign-in had read is stored again without what that sign-in read.
      if (read.status === 'ok' && state !== base) await persist(false);
      plan(clock());
    },
    async dispose(opts = {}) {
      if (disposed) return;
      disposed = true;
      clearPassTimer();
      clearFirstReadTimer();
      if (settle) clearTimeout(settle.timer);
      settle = null;
      listeners.clear();
      if (opts.flush && state && ready) {
        await persist(false, true);
        await flushAgentMindWrites();
      }
    },
    setForeground(active) {
      if (active === foreground || disposed) return;
      foreground = active;
      if (active) {
        // Wait for the host's foreground pass, so it can replay what was announced meanwhile.
        gated = true;
      } else {
        clearPassTimer();
        clearFirstReadTimer();
      }
    },
    isForeground: () => foreground,
    isReady: () => ready && !disposed,
    isStored: () => ready && !disposed && writable,
    getState: () => state,
    getWorld: () => state?.world ?? null,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async mutate(fn, opts) {
      await decide((current, now) => ({ state: fn(current, now), result: null }), opts);
    },
    decide,
    refresh(reason = 'user') {
      if (!alive() || !ready) return Promise.resolve();
      if (reason === 'source') return passSoon();
      if (reason === 'timer') return gated ? Promise.resolve() : runPass('timer');
      gated = false;
      const pass = runPass(reason);
      if (reason === 'user' || reason === 'foreground') void readNetwork(reason === 'user');
      return pass;
    },
    replay(instants) {
      if (!alive() || !ready || !Array.isArray(instants) || !instants.length) return Promise.resolve();
      return enqueue(async () => {
        if (!alive() || !state) return;
        const now = clock();
        const sorted = [...new Set(instants.filter((at) => typeof at === 'number' && Number.isFinite(at)).map(Math.trunc))].sort(
          (a, b) => a - b,
        );
        let current = state;
        for (const at of sorted) {
          if (!current.settings.enabled) break;
          if (at <= passedAt || at > now) continue;
          const world = current.world?.schoolId === schoolId ? current.world : buildAgentWorld({ schoolId, now: at, parts: [] });
          current = attendAgentMind(current, { world, now: at, foreground: false }).state;
          passedAt = at;
        }
        if (current === state) return;
        state = current;
        emit();
        await persist(false);
        plan(now);
      });
    },
    readAnnouncements,
    visit(path, label) {
      if (!alive() || !state) return;
      const now = clock();
      const event = agentActivityEvent({ at: now, pathname: path, label: label ?? null });
      if (!event) return;
      const base = state;
      const recorded = recordAgentMindActivity(base, event);
      if (recorded === base) return;
      state = recorded;
      emit();
    },
    async erase() {
      if (!alive() || !state) return;
      epoch += 1;
      ownCoursework = null;
      ownAnnouncements = null;
      courseworkAttemptAt = 0;
      announcementsAttemptAt = 0;
      memory.clear();
      await removeAgentMind(identity);
      try {
        await deps.cancelNotifications?.();
      } catch {
        // The planner cancels foreign or stale alarms on its next reconcile anyway.
      }
      if (!alive() || !state) return;
      const now = clock();
      writable = true;
      persisted = '';
      refused = '';
      planned = null;
      passedAt = now;
      state = own(resetAgentMind(state, now), now);
      emit();
      await persist(true);
      plan(clock());
      void passSoon();
    },
    async flush() {
      if (!alive() || !state || !ready) return;
      await persist(false);
      await flushAgentMindWrites();
    },
  };
}
