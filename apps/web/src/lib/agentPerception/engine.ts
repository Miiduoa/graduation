'use client';

import { agentActivityEvent } from '@campus/shared/src/agentActivity';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  attendAgentMind,
  claimAgentSources,
  createAgentMind,
  nextAgentMindPassAt,
  pickAgentNudge,
  recordAgentMindActivity,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { buildAgentWorld } from '@campus/shared/src/agentPerception';
import { PERSONAL_IMPORT_CHANGE } from '@/lib/personalImports';
import {
  AGENT_ACCOUNT_DOMAINS,
  agentIdentityReader,
  agentIdentityTodayKey,
  agentReadAt,
  agentSourceCheckedAt,
  collectDeviceParts,
  freshestParts,
  loadAgentAnnouncementReading,
  loadAgentTodayReading,
  partFromAnnouncements,
  partsFromTodayReading,
  watchesNeedAnnouncements,
  type AgentPerceptionIdentity,
} from './collect';
import { anotherAgentTabIsVisible, answerAgentPresence, showAgentNotification } from './notify';
import { notificationPopupAllowed } from '@campus/shared/src/notificationCenter';
import { isClassReminderKind, readNotificationPopupPrefs } from '../notificationCenterStore';
import {
  readAgentAnnouncements,
  readAgentTodayReading,
  subscribeAgentReadings,
  type AgentAnnouncementReading,
  type AgentTodayReading,
} from './readings';
import { agentMindFingerprint, readAgentMind, removeAgentMind, subscribeAgentMind, writeAgentMind } from './store';

/**
 * The assistant's attention loop for one account and campus in this tab.
 *
 * A pass reads what the device can see, compares it with what was known, and
 * keeps what is worth saying. Passes repeat on the minute while the page is
 * open; nothing runs after the last tab is closed.
 *
 * Several tabs may run at once, all on the same stored state. The rules that
 * keep them consistent:
 * - every change starts from the newest copy, stored or in memory;
 * - a decision by the user is written at once;
 * - a pass writes only when something that must survive a reload changed,
 *   because each write wakes every other open tab.
 *
 * The stored state is shared by every sign-in under one account. Coursework, feedback and the inbox
 * belong to whoever read them, so each copy records its reader and a tab only ever works with what
 * its own sign-in read.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How old our picture of coursework may get before this tab reads it again. */
export const AGENT_TODAY_EVERY_MS = 30 * MINUTE;
export const AGENT_ANNOUNCEMENTS_EVERY_MS = 2 * HOUR;
const ANNOUNCEMENTS_CATCH_UP_MS = 24 * HOUR;
const RETRY_MS = 5 * MINUTE;
/** Leave the page's own first requests alone before reading anything ourselves. */
const FIRST_READ_DELAY_MS = 8_000;
const SOURCE_SETTLE_MS = 150;
/** Device stores whose change in another tab is worth a fresh look. */
const DEVICE_KEYS = ['campus.personal-imports.v1:', 'campus-one-personal-timetable', 'campus.dormitory.v1:'];

export type AgentPerceptionEngineOptions = {
  identity: AgentPerceptionIdentity;
  onChange(state: AgentMindState, now: number): void;
  /** Insights a pass in this tab just raised: new topics and escalations. */
  onRaised?(raised: AgentInsightRecord[], state: AgentMindState, now: number): void;
  /** Test seam. */
  clock?: () => number;
};

export type AgentPerceptionEngine = {
  start(): void;
  dispose(): void;
  getState(): AgentMindState | null;
  /** Apply a decision by the user. Starts from the newest copy and is saved at once. */
  mutate<T>(reduce: (state: AgentMindState, now: number) => { state: AgentMindState; result: T }): T;
  /** Look again now; `network` also re-reads network sources that are due. */
  refresh(options?: { network?: boolean }): void;
  /** Read announcements now unless they were read in the last few minutes. Resolves once folded in. */
  readAnnouncements(maxAgeMs?: number): Promise<void>;
  /** The user opened a page. */
  visit(pathname: string): void;
  /** Forget everything gathered and taught for this scope; settings are kept. */
  erase(): void;
};

/** -1: no reading. 0: nothing came back, or it cannot be dated at `now` (see `agentReadAt`). */
function todayCheckedAt(reading: AgentTodayReading | null, now: number): number {
  if (!reading) return -1;
  const stamps = reading.snapshot.sources
    .map((source) => (source.updatedAt ? Date.parse(source.updatedAt) : NaN))
    .filter((value) => Number.isFinite(value));
  return stamps.length ? agentReadAt(Math.min(...stamps), now) : 0;
}

export function createAgentPerceptionEngine(options: AgentPerceptionEngineOptions): AgentPerceptionEngine {
  const { identity } = options;
  const { scope } = identity;
  const reader = agentIdentityReader(identity);
  const clock = options.clock ?? Date.now;
  let state: AgentMindState | null = null;
  /** Fingerprint of the stored copy as this tab last read or wrote it. */
  let persisted = '';
  /** updatedAt of that same stored copy. */
  let storedAt = -Infinity;
  // An unflushed visit is valid only on the exact stored copy it extended.
  let visitBasis: { fingerprint: string; updatedAt: number } | null = null;
  /** Fingerprint of the last state the browser refused to store (quota, private mode). */
  let refused = '';
  /** True while memory holds only a blank start that was never stored: any stored copy outranks it. */
  let blank = false;
  /** True when the copy just loaded had been read by another sign-in, so part of it was dropped. */
  let foreign = false;
  let disposed = false;
  let started = false;
  let passTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let firstReadTimer: ReturnType<typeof setTimeout> | null = null;
  let ownToday: AgentTodayReading | null = null;
  let ownAnnouncements: AgentAnnouncementReading | null = null;
  let todayAttemptAt = 0;
  let announcementsAttemptAt = 0;
  let todayBusy = false;
  let announcementsBusy: Promise<void> | null = null;
  /** Our own reads wait until then, whatever wakes the loop first (a quick tab switch, a minute boundary). */
  let firstReadAt = Infinity;
  let passing = false;
  const cleanups: Array<() => void> = [];

  const visible = () => document.visibilityState === 'visible';
  /** A hidden tab lets the one in front go first, so one thing is raised once. */
  const hiddenLag = () => (visible() ? 0 : 1500 + Math.floor(Math.random() * 1500));

  /** A failing listener (a render error, a toast) must not stop the loop or leave a pass half done. */
  const safely = (listener: () => void) => {
    try {
      listener();
    } catch {
      // The listener owns its own errors; the loop keeps going.
    }
  };

  /**
   * What another sign-in read under this account (a school login since signed out or swapped) is
   * dropped before anything looks at it; the next save stores that. The same reader changes nothing.
   */
  const own = (candidate: AgentMindState, now: number) =>
    claimAgentSources(candidate, { reader, domains: AGENT_ACCOUNT_DOMAINS, now });

  /** The newest copy. A stored one at least as new as memory wins, so another tab's decision is never undone. */
  const load = (now: number): AgentMindState => {
    const stored = readAgentMind(scope);
    persisted = stored ? agentMindFingerprint(stored) : '';
    storedAt = stored ? stored.updatedAt : -Infinity;
    foreign = false;
    const changedDuringVisit = visitBasis !== null &&
      (visitBasis.fingerprint !== persisted || visitBasis.updatedAt !== storedAt);
    if (visitBasis && !changedDuringVisit && state && !blank) return state;
    if (changedDuringVisit) {
      visitBasis = null;
      if (!stored) state = null; // Another tab erased the data, not just its timestamp.
    }
    if (stored && (changedDuringVisit || !state || blank || stored.updatedAt >= state.updatedAt)) {
      blank = false;
      const mine = own(stored, now);
      foreign = mine !== stored;
      return mine;
    }
    if (state) return state;
    blank = true;
    return own(createAgentMind(scope.schoolId, now), now);
  };

  const save = (next: AgentMindState, now: number, always: boolean, quiet = false) => {
    state = next;
    // A decision by the user is not a blank start, even if the browser refused to store it: it must
    // still be flushed when the tab goes away and must not lose to an older stored copy.
    if (always) blank = false;
    const print = agentMindFingerprint(next);
    if (!always && print === persisted) {
      visitBasis = null;
      // Nothing worth keeping changed, so memory is still the stored copy: keep its stamp. A pass
      // stamps `now` without saving; were memory allowed to look newer than storage, a decision
      // another tab stores with an earlier clock (the clock was set back) would lose to it and be
      // written over at this tab's next save.
      if (next.updatedAt > storedAt) state = { ...next, updatedAt: storedAt };
    } else if (always || print !== refused) {
      // Never stamp a copy older than the one it replaces (clock set back): on a tie the stored copy
      // wins, so every other tab still takes it.
      const stamped = next.updatedAt < storedAt ? { ...next, updatedAt: storedAt } : next;
      const saved = writeAgentMind(scope, stamped, now);
      if (saved) {
        visitBasis = null;
        state = saved;
        persisted = agentMindFingerprint(saved);
        storedAt = saved.updatedAt;
        refused = '';
        blank = false;
      } else {
        // Quota or private mode: a background pass retries only once something changed, instead of
        // serialising the whole mind twice on every pass all day. A user decision always retries.
        refused = print;
      }
    }
    if (!quiet) {
      const current = state;
      safely(() => options.onChange(current, now));
    }
  };

  const announce = (raised: AgentInsightRecord[], next: AgentMindState, now: number) => {
    safely(() => options.onRaised?.(raised, next, now));
    if (visible()) return;
    // Only what this pass raised may become a notification. Picking among those alone (rather than
    // picking over everything and then checking) keeps an older unread reminder from hiding a new one.
    // The account's 上課提醒 switch and quiet hours decide class pop-ups; the list keeps them either way.
    const classPopups = notificationPopupAllowed(readNotificationPopupPrefs(scope.owner), 'classReminders', now);
    const ids = new Set(
      raised.filter((record) => classPopups || !isClassReminderKind(record.kind)).map((record) => record.id),
    );
    if (!ids.size) return;
    const pick = pickAgentNudge({ ...next, insights: next.insights.filter((record) => ids.has(record.id)) }, now, 'system');
    if (!pick) return;
    // Asking the other tabs and finding the service worker both wait: a class pop-up looks at the
    // switches and quiet hours again after each wait, so turning 上課提醒 off meanwhile still counts.
    const pickIsClass = isClassReminderKind(pick.kind);
    const stillWanted = () =>
      !disposed &&
      (!pickIsClass || notificationPopupAllowed(readNotificationPopupPrefs(scope.owner), 'classReminders', clock()));
    // The in-app nudge already covers a tab the user is looking at.
    anotherAgentTabIsVisible()
      .then((seen) => {
        if (!seen && stillWanted()) {
          return showAgentNotification({ id: pick.id, title: pick.title, body: pick.body, href: pick.href }, stillWanted);
        }
      })
      .catch(() => {
        // A closed channel or a refused notification is not worth an unhandled rejection.
      });
  };

  const schedule = (now: number) => {
    if (passTimer) clearTimeout(passTimer);
    passTimer = null;
    if (disposed || !state?.settings.enabled) return;
    const at = nextAgentMindPassAt(state, now);
    passTimer = setTimeout(tick, Math.max(1000, at - clock()) + (visible() ? 40 : hiddenLag()));
  };

  const pass = () => {
    if (disposed) return;
    // Asked for from inside a listener of this very pass: look again once it is done, not inside it.
    if (passing) {
      passSoon();
      return;
    }
    passing = true;
    const now = clock();
    try {
      attend(now);
    } finally {
      passing = false;
      // Even a pass that failed half way keeps the loop alive.
      schedule(now);
    }
  };

  const attend = (now: number) => {
    const base = load(now);
    if (!base.settings.enabled) {
      save(base, now, false);
      return;
    }
    const pageToday = readAgentTodayReading(agentIdentityTodayKey(identity));
    const today = todayCheckedAt(ownToday, now) > todayCheckedAt(pageToday, now) ? ownToday : pageToday;
    const pageAnnouncements = readAgentAnnouncements(scope.schoolId);
    const announcedAt = (reading: AgentAnnouncementReading | null) => (reading ? agentReadAt(reading.at, now) : -1);
    const announcements = announcedAt(ownAnnouncements) > announcedAt(pageAnnouncements) ? ownAnnouncements : pageAnnouncements;
    const parts = freshestParts(
      [
        ...collectDeviceParts(identity, now, base.world),
        ...partsFromTodayReading(identity, today),
        ...partFromAnnouncements(identity, announcements, now),
      ],
      base.world,
      now,
    );
    const world = buildAgentWorld({ schoolId: scope.schoolId, now, parts });
    const result = attendAgentMind(base, { world, now, foreground: visible() });
    save(result.state, now, false);
    if (result.raised.length) announce(result.raised, result.state, now);
  };

  /** Several sources often change together; look once after they settle. */
  function passSoon() {
    if (disposed || settleTimer) return;
    settleTimer = setTimeout(() => {
      settleTimer = null;
      pass();
    }, SOURCE_SETTLE_MS + hiddenLag());
  }

  const readToday = () => {
    if (todayBusy || !agentIdentityTodayKey(identity)) return;
    const now = clock();
    const last = Math.max(agentSourceCheckedAt(state?.world ?? null, 'coursework', now), agentReadAt(todayAttemptAt, now));
    if (now - last < AGENT_TODAY_EVERY_MS) return;
    todayBusy = true;
    todayAttemptAt = now;
    loadAgentTodayReading(identity)
      .then((reading) => {
        if (disposed || !reading) return;
        // Nothing came back: try again sooner than a full interval.
        if (todayCheckedAt(reading, clock()) <= 0) todayAttemptAt = now - AGENT_TODAY_EVERY_MS + RETRY_MS;
        ownToday = reading;
        pass();
      })
      .catch(() => {
        todayAttemptAt = now - AGENT_TODAY_EVERY_MS + RETRY_MS;
      })
      .finally(() => {
        todayBusy = false;
      });
  };

  const readAnnouncements = (maxAgeMs = AGENT_ANNOUNCEMENTS_EVERY_MS): Promise<void> => {
    // Switched off means no network reads at all, even when asked directly.
    if (disposed || scope.schoolId === 'personal' || !state?.settings.enabled) return Promise.resolve();
    if (announcementsBusy) return announcementsBusy;
    const now = clock();
    const checked = agentSourceCheckedAt(state?.world ?? null, 'announcement', now);
    if (now - Math.max(checked, agentReadAt(announcementsAttemptAt, now)) < maxAgeMs) return Promise.resolve();
    announcementsAttemptAt = now;
    announcementsBusy = loadAgentAnnouncementReading(scope.schoolId, now - checked >= ANNOUNCEMENTS_CATCH_UP_MS)
      .then((reading) => {
        if (disposed || !reading) return;
        ownAnnouncements = reading;
        pass();
      })
      .catch(() => {
        announcementsAttemptAt = now - AGENT_ANNOUNCEMENTS_EVERY_MS + RETRY_MS;
      })
      .finally(() => {
        announcementsBusy = null;
      });
    return announcementsBusy;
  };

  /** Our own reads happen only for someone who is here, online, and has the assistant on. */
  const readNetwork = (now = false) => {
    if (disposed || !state?.settings.enabled || !visible() || navigator.onLine === false) return;
    // `now`: the user asked for a fresh look; otherwise leave the page's own first requests alone.
    // The wait is never longer than the delay itself, whatever happens to the clock meanwhile.
    const wait = firstReadAt - clock();
    if (!now && wait > 0 && (wait <= FIRST_READ_DELAY_MS || firstReadAt === Infinity)) return;
    readToday();
    if (watchesNeedAnnouncements(state.watches)) void readAnnouncements();
  };

  function tick() {
    pass();
    readNetwork();
  }

  /** Save what was only kept in memory (page visits) before the tab goes away. */
  const flush = (quiet = false) => {
    if (disposed || !state || blank) return;
    const now = clock();
    // Last chance for a decision the browser refused earlier (storage may have room again by now).
    refused = '';
    save(load(now), now, false, quiet);
  };

  const listen = (target: Window | Document, type: string, handler: (event: Event) => void) => {
    target.addEventListener(type, handler);
    cleanups.push(() => target.removeEventListener(type, handler));
  };

  return {
    start() {
      if (started || disposed) return;
      started = true;
      cleanups.push(
        subscribeAgentMind(scope, (erased) => {
          if (disposed) return;
          const now = clock();
          if (erased) {
            // Cleared in another tab: what this tab still holds must not bring it back.
            state = null;
            visitBasis = null;
            ownToday = null;
            ownAnnouncements = null;
          }
          const current = load(now);
          state = current;
          safely(() => options.onChange(current, now));
          // A copy just cleared, or one another sign-in had read, has to be looked at and stored again.
          if (erased || foreign) passSoon();
          else schedule(now);
        }),
        subscribeAgentReadings(passSoon),
        answerAgentPresence(),
      );
      listen(window, PERSONAL_IMPORT_CHANGE, passSoon);
      listen(window, 'storage', (event) => {
        const key = (event as StorageEvent).key;
        if (key && DEVICE_KEYS.some((prefix) => key.startsWith(prefix))) passSoon();
      });
      listen(document, 'visibilitychange', () => {
        if (visible()) tick();
        else {
          flush();
          // The pending pass was timed for a tab in front. Hidden now, it must let the tab in front go
          // first, or both raise the same reminder at once and only the hidden one's pass counts.
          schedule(clock());
        }
      });
      listen(window, 'pagehide', () => flush());
      listen(window, 'online', () => readNetwork());
      firstReadAt = clock() + FIRST_READ_DELAY_MS;
      pass();
      firstReadTimer = setTimeout(() => readNetwork(), FIRST_READ_DELAY_MS);
    },
    dispose() {
      if (disposed) return;
      flush(true);
      disposed = true;
      if (passTimer) clearTimeout(passTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (firstReadTimer) clearTimeout(firstReadTimer);
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
    getState: () => state,
    mutate(reduce) {
      const now = clock();
      const base = load(now);
      const { state: next, result } = reduce(base, now);
      save(next, now, next !== base);
      // What was decided may change what is worth saying right now.
      if (next !== base) passSoon();
      return result;
    },
    refresh(request = {}) {
      pass();
      if (request.network) readNetwork(true);
    },
    readAnnouncements,
    visit(pathname) {
      if (disposed || !started) return;
      const now = clock();
      const event = agentActivityEvent({ at: now, pathname });
      if (!event) return;
      const base = load(now);
      const recorded = recordAgentMindActivity(base, event);
      // Kept in memory and saved with the next pass: a page view is not worth waking other tabs.
      if (recorded !== base) {
        visitBasis = { fingerprint: persisted, updatedAt: storedAt };
        state = recorded;
        safely(() => options.onChange(recorded, now));
      }
      passSoon();
    },
    erase() {
      const now = clock();
      const settings = load(now).settings;
      ownToday = null;
      ownAnnouncements = null;
      todayAttemptAt = 0;
      announcementsAttemptAt = 0;
      // Removing first tells other tabs to drop their copy instead of keeping it alive.
      removeAgentMind(scope);
      state = null;
      visitBasis = null;
      persisted = '';
      save(own({ ...createAgentMind(scope.schoolId, now), settings }, now), now, true);
      passSoon();
    },
  };
}
