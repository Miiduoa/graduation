import {
  AGENT_ACTIVITY_AREAS,
  AGENT_ACTIVITY_MAX,
  AGENT_ACTIVITY_RETENTION_MS,
  recordAgentActivity,
  type AgentActivityArea,
  type AgentActivityEvent,
} from './agentActivity';
import {
  AGENT_INSIGHT_KINDS,
  AGENT_INSIGHT_LOG_MAX,
  AGENT_INSIGHT_MUTED_MAX,
  activeAgentInsights,
  applyAgentInsightAction,
  noticeAgentInsights,
  reconcileAgentInsights,
  type AgentInsightAction,
  type AgentInsightKind,
  type AgentInsightLevel,
  type AgentInsightRecord,
  type AgentInsightState,
} from './agentInsights';
import {
  AGENT_MIND_MAX_MEMORIES,
  AGENT_MIND_MEMORY_MAX_LENGTH,
  upsertAgentMindMemory,
  type AgentMemoryCandidate,
  type AgentMindMemory,
  type AgentMindMemoryKind,
} from './agentLearning';
import {
  AGENT_SIGNAL_DOMAINS,
  AGENT_SIGNAL_STATES,
  AGENT_WORLD_MAX_SIGNALS,
  agentClock,
  agentCoverage,
  agentDayPart,
  agentDayStart,
  agentPlainText,
  agentSignalHref,
  agentSpan,
  agentWhen,
  carryAgentWorld,
  diffAgentWorlds,
  readAgentNow,
  type AgentCoverageStatus,
  type AgentDomainCoverage,
  type AgentSignal,
  type AgentSignalDomain,
  type AgentSignalState,
  type AgentWorld,
  type AgentWorldChange,
} from './agentPerception';
import {
  AGENT_REMINDER_MAX,
  addAgentReminder,
  agentReminderIdOfInsight,
  agentReminderInsightId,
  completeAgentReminder,
  createAgentReminder,
  nextAgentReminderAt,
  pruneAgentReminders,
  upcomingAgentReminders,
  type AgentReminder,
  type AgentReminderRepeat,
} from './agentReminders';
import {
  AGENT_WATCH_MAX,
  AGENT_WATCH_MAX_TERMS,
  addAgentWatch,
  currentAgentWatchMatches,
  markAgentWatchReported,
  pendingAgentWatchHits,
  type AgentWatch,
} from './agentWatch';

/**
 * The assistant's working memory for one account and campus on one device:
 * what it last saw, what it has raised, what the user told it, and what it
 * was asked to keep watching. Every function is a pure reducer; storage and
 * timers belong to the app that hosts it.
 */
export type AgentMindSettings = {
  /** Keep noticing on this device. Off: nothing is derived or raised. */
  enabled: boolean;
  /** Remember what the user says about themselves, with a visible receipt. */
  learn: boolean;
  /** Record which areas of the app are opened, to learn habits. Never leaves the device. */
  activity: boolean;
  /** Show a nudge inside the app when something needs attention. */
  nudge: boolean;
  /** Also raise a system notification while the app is in the background. */
  systemNotify: boolean;
  /** Minutes before a class or event to bring it up. */
  leadMinutes: number;
  /** Hours during which no system notification is raised (Taipei time). */
  quiet: { enabled: boolean; start: string; end: string };
  /** Kinds the user asked not to be nudged about. They still appear in the list. */
  mutedKinds: AgentInsightKind[];
};

export type AgentKindStats = { raised: number; opened: number; dismissed: number };

export type AgentMindState = {
  version: 1;
  schoolId: string;
  settings: AgentMindSettings;
  world: AgentWorld | null;
  insights: AgentInsightRecord[];
  memories: AgentMindMemory[];
  watches: AgentWatch[];
  /** Timed reminders the user asked for. */
  reminders: AgentReminder[];
  activity: AgentActivityEvent[];
  stats: Partial<Record<AgentInsightKind, AgentKindStats>>;
  /** Last time the user looked at what was noticed. */
  lastSeenAt: number | null;
  /** Last pass made while the app was in front of the user. */
  lastActiveAt: number | null;
  /** "先別吵我": no nudge or notification until this instant. */
  pausedUntil: number | null;
  /**
   * Which sign-in the account sources in `world` (coursework, feedback, inbox) were read with; null
   * when unknown. An opaque label the host gives to claimAgentSources and nothing here interprets.
   */
  reader: string | null;
  updatedAt: number;
};

export const AGENT_MIND_VERSION = 1;
export const AGENT_MIND_MAX_BYTES = 1_500_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function defaultAgentMindSettings(): AgentMindSettings {
  return {
    enabled: true,
    learn: true,
    activity: true,
    nudge: true,
    systemNotify: false,
    leadMinutes: 20,
    quiet: { enabled: true, start: '22:30', end: '07:30' },
    mutedKinds: [],
  };
}

export function createAgentMind(schoolId: string, now: number): AgentMindState {
  return {
    version: 1,
    schoolId,
    settings: defaultAgentMindSettings(),
    world: null,
    insights: [],
    memories: [],
    watches: [],
    reminders: [],
    activity: [],
    stats: {},
    lastSeenAt: null,
    lastActiveAt: null,
    pausedUntil: null,
    reader: null,
    updatedAt: Math.trunc(now),
  };
}

function bump(
  stats: AgentMindState['stats'],
  kind: AgentInsightKind,
  field: keyof AgentKindStats,
): AgentMindState['stats'] {
  const row = stats[kind] ?? { raised: 0, opened: 0, dismissed: 0 };
  return { ...stats, [kind]: { ...row, [field]: Math.min(9999, row[field] + 1) } };
}

/**
 * The user keeps waving this kind away and has never opened one: stop nudging
 * about it. It still shows in the list, and opening one restores the nudge.
 */
export function isAgentKindQuieted(state: Pick<AgentMindState, 'stats' | 'settings'>, kind: AgentInsightKind): boolean {
  // A reminder is the user's own request; acknowledging it is not disinterest.
  if (kind === 'reminder') return false;
  if (state.settings.mutedKinds.includes(kind)) return true;
  const row = state.stats[kind];
  return !!row && row.dismissed >= 4 && row.opened === 0;
}

export type AgentMindPass = {
  state: AgentMindState;
  /** Insights raised by this pass: new topics and escalations. */
  raised: AgentInsightRecord[];
  changes: AgentWorldChange[];
};

/**
 * One pass of attention: take the latest capture, compare it with what was
 * known, derive what is worth saying, and remember what was raised.
 */
export function attendAgentMind(
  state: AgentMindState,
  input: { world: AgentWorld; now: number; foreground?: boolean },
): AgentMindPass {
  const now = Math.trunc(input.now);
  if (!state.settings.enabled || !Number.isFinite(now) || input.world.schoolId !== state.schoolId)
    return { state, raised: [], changes: [] };
  const previous = state.world?.schoolId === state.schoolId ? state.world : null;
  const world = carryAgentWorld(previous, input.world);
  const changes = diffAgentWorlds(previous, world);
  const activity = state.settings.activity ? state.activity : [];
  const pruned = pruneAgentReminders(state.reminders, now);
  // Pruning rolls a lapsed repeating reminder forward in place; storage reads reminders back in time
  // order, so the live list is kept in that order too.
  const reminders = pruned === state.reminders ? pruned : [...pruned].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const derived = noticeAgentInsights({
    world,
    now,
    changes,
    watches: state.watches,
    reminders,
    memories: state.memories,
    activity,
    leadMinutes: state.settings.leadMinutes,
  });
  const { log, raised } = reconcileAgentInsights(state.insights, derived, now);
  let stats = state.stats;
  for (const record of raised) stats = bump(stats, record.kind, 'raised');
  const hits = pendingAgentWatchHits(state.watches, world, now);
  const watches = hits.length
    ? state.watches.map((watch) =>
        markAgentWatchReported(
          watch,
          hits.filter((hit) => hit.watch.id === watch.id).map((hit) => hit.signal),
          now,
        ),
      )
    : state.watches;
  const keptActivity = state.activity.filter((event) => now - event.at < AGENT_ACTIVITY_RETENTION_MS);
  return {
    state: {
      ...state,
      world,
      insights: log,
      watches,
      reminders,
      stats,
      activity: keptActivity.length === state.activity.length ? state.activity : keptActivity,
      lastActiveAt: input.foreground === false ? state.lastActiveAt : now,
      pausedUntil: state.pausedUntil !== null && state.pausedUntil <= now ? null : state.pausedUntil,
      updatedAt: now,
    },
    raised,
    changes,
  };
}

/** The user looked at the list: everything new becomes seen. */
export function markAgentMindSeen(state: AgentMindState, now: number, ids?: readonly string[]): AgentMindState {
  const fresh = state.insights.some((record) => record.state === 'new' && (!ids || ids.includes(record.id)));
  if (!fresh && ids) return state;
  return {
    ...state,
    insights: fresh ? applyAgentInsightAction(state.insights, { type: 'seen', ids }, now) : state.insights,
    lastSeenAt: Math.trunc(now),
    updatedAt: Math.trunc(now),
  };
}

/** Dismiss, snooze, mute or restore one insight, and learn from the choice. */
export function actOnAgentInsight(state: AgentMindState, action: Exclude<AgentInsightAction, { type: 'seen' }>, now: number): AgentMindState {
  const record = state.insights.find((item) => item.id === action.id);
  if (!record) return state;
  // A wake time storage cannot hold (non-finite, or past the Date range) would be dropped on reload:
  // a snoozed reminder moved there would simply vanish.
  if (action.type === 'snooze' && (instant(action.until) === null || !(action.until > now))) return state;
  const reminderId = record.kind === 'reminder' ? agentReminderIdOfInsight(record.id) : null;
  const reminder = reminderId ? state.reminders.find((item) => item.id === reminderId && item.doneAt === null) : undefined;
  // Dismiss and snooze are about one occurrence. An earlier occurrence brought back from history must
  // not finish or roll the reminder's current one (that would skip tomorrow, or cancel a snoozed time);
  // it only closes its own record. Mute means "stop this reminder", whichever occurrence it is on.
  const current = !!reminder && (action.type === 'mute' || agentReminderInsightId(reminder) === record.id);
  if (reminder && current && action.type !== 'restore') {
    // Acting on a reminder acts on the reminder itself, so it is not raised again.
    const stamp = Math.trunc(now);
    let reminders: AgentReminder[];
    if (action.type === 'dismiss') {
      reminders = state.reminders.map((item) => (item.id === reminder.id ? completeAgentReminder(item, now) : item));
    } else if (action.type === 'mute') {
      reminders = state.reminders.filter((item) => item.id !== reminder.id);
    } else {
      if (reminder.repeat) {
        const later = createAgentReminder({ text: reminder.text, at: action.until }, now);
        const added = addAgentReminder(
          state.reminders.map((item) => (item.id === reminder.id ? completeAgentReminder(item, now) : item)),
          later,
          now,
        );
        if (!added) {
          // The list is full, so there is no room for a one-off copy. Moving the series itself would shift
          // every later occurrence to the snoozed time, so this occurrence stays due and only its insight
          // sleeps. That insight lives until the occurrence lapses, so the wake is held inside that span.
          const until = Math.min(Math.trunc(action.until), record.validUntil - MINUTE);
          if (!(until > now)) return state;
          return {
            ...state,
            insights: applyAgentInsightAction(state.insights, { type: 'snooze', id: record.id, until }, now),
            updatedAt: stamp,
          };
        }
        reminders = added;
      } else {
        reminders = state.reminders.map((item) => (item.id === reminder.id ? { ...item, at: Math.trunc(action.until) } : item));
      }
    }
    return {
      ...state,
      reminders: reminders.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)),
      insights: applyAgentInsightAction(state.insights, { type: 'dismiss', id: record.id }, now),
      updatedAt: stamp,
    };
  }
  // A reminder is the user's own request: waving away one that is already finished or gone is not disinterest.
  const learns = (action.type === 'dismiss' || action.type === 'mute') && record.kind !== 'reminder';
  const stats = learns ? bump(state.stats, record.kind, 'dismissed') : state.stats;
  return { ...state, insights: applyAgentInsightAction(state.insights, action, now), stats, updatedAt: Math.trunc(now) };
}

/** The user opened what an insight points at: that kind is worth raising. */
export function openAgentInsight(state: AgentMindState, id: string, now: number): AgentMindState {
  const record = state.insights.find((item) => item.id === id);
  if (!record) return state;
  return {
    ...state,
    insights: applyAgentInsightAction(state.insights, { type: 'seen', ids: [id] }, now),
    stats: bump(state.stats, record.kind, 'opened'),
    updatedAt: Math.trunc(now),
  };
}

export function rememberInAgentMind(
  state: AgentMindState,
  candidate: Pick<AgentMemoryCandidate, 'kind' | 'text' | 'topic'>,
  source: AgentMindMemory['source'],
  now: number,
): { state: AgentMindState; memory: AgentMindMemory | null; replaced: AgentMindMemory | null } {
  const result = upsertAgentMindMemory(state.memories, candidate, source, now);
  if (!result) return { state, memory: null, replaced: null };
  return {
    state: { ...state, memories: result.memories, updatedAt: Math.trunc(now) },
    memory: result.memory,
    replaced: result.replaced,
  };
}

export function forgetInAgentMind(state: AgentMindState, ids: readonly string[] | 'all', now: number): AgentMindState {
  const memories = ids === 'all' ? [] : state.memories.filter((memory) => !ids.includes(memory.id));
  if (memories.length === state.memories.length) return state;
  return { ...state, memories, updatedAt: Math.trunc(now) };
}

/** Add a standing watch. What already matches is reported in the reply, not raised again later. */
export function watchInAgentMind(
  state: AgentMindState,
  watch: AgentWatch,
  now: number,
): { state: AgentMindState; watch: AgentWatch | null; matches: AgentSignal[] } {
  const matches = state.world ? currentAgentWatchMatches(watch, state.world, now) : [];
  // What matches at creation is marked reported (so it is not raised later) but is not a hit:
  // lastHitAt stays null, and the caller gets the very watch that was stored.
  const stored: AgentWatch = { ...markAgentWatchReported(watch, matches, now), lastHitAt: null };
  const watches = addAgentWatch(state.watches, stored);
  if (!watches) return { state, watch: null, matches: [] };
  return { state: { ...state, watches, updatedAt: Math.trunc(now) }, watch: stored, matches };
}

export function unwatchInAgentMind(state: AgentMindState, ids: readonly string[], now: number): AgentMindState {
  const watches = state.watches.filter((watch) => !ids.includes(watch.id));
  if (watches.length === state.watches.length) return state;
  return { ...state, watches, updatedAt: Math.trunc(now) };
}

/** Add a timed reminder. Null when the list is full. */
export function remindInAgentMind(
  state: AgentMindState,
  request: { text: string; at: number; repeat?: AgentReminderRepeat | null },
  now: number,
): { state: AgentMindState; reminder: AgentReminder | null } {
  if (!Number.isFinite(request.at) || request.at <= now) return { state, reminder: null };
  const reminder = createAgentReminder(request, now);
  const reminders = addAgentReminder(state.reminders, reminder, now);
  if (!reminders) return { state, reminder: null };
  const saved = reminders.find((item) => item.id === reminder.id) ??
    reminders.find((item) => item.doneAt === null && item.text === reminder.text && Math.abs(item.at - reminder.at) < MINUTE) ??
    reminder;
  return { state: { ...state, reminders, updatedAt: Math.trunc(now) }, reminder: saved };
}

export function cancelAgentReminders(state: AgentMindState, ids: readonly string[], now: number): AgentMindState {
  const reminders = state.reminders.filter((item) => !ids.includes(item.id));
  if (reminders.length === state.reminders.length) return state;
  const gone = (id: string) => {
    const reminderId = agentReminderIdOfInsight(id);
    return reminderId !== null && ids.includes(reminderId);
  };
  return {
    ...state,
    reminders,
    insights: state.insights.filter((record) => !(record.kind === 'reminder' && gone(record.id))),
    updatedAt: Math.trunc(now),
  };
}

export function recordAgentMindActivity(state: AgentMindState, event: AgentActivityEvent): AgentMindState {
  if (!state.settings.enabled || !state.settings.activity) return state;
  const activity = recordAgentActivity(state.activity, event);
  return activity === state.activity ? state : { ...state, activity, updatedAt: Math.max(state.updatedAt, event.at) };
}

export function updateAgentMindSettings(state: AgentMindState, patch: Partial<AgentMindSettings>, now: number): AgentMindState {
  const settings = parseSettings({ ...state.settings, ...patch }, state.settings);
  // Turning something off also clears what it had gathered.
  return {
    ...state,
    settings,
    activity: settings.activity && settings.enabled ? state.activity : [],
    world: settings.enabled ? state.world : null,
    insights: settings.enabled ? state.insights : [],
    updatedAt: Math.trunc(now),
  };
}

/**
 * "Clear what you gathered about me": a blank mind for the same campus. The settings are kept on
 * purpose, so clearing data never switches the assistant back on or changes notification choices.
 */
export function resetAgentMind(state: AgentMindState, now: number): AgentMindState {
  // A broken clock must not yield a state storage refuses to read back: the host would then start a
  // fresh mind with the factory settings, switching the assistant back on.
  const blank = createAgentMind(state.schoolId, instant(now) ?? state.updatedAt);
  const settings: AgentMindSettings = {
    ...state.settings,
    quiet: { ...state.settings.quiet },
    mutedKinds: [...state.settings.mutedKinds],
  };
  return { ...blank, settings, lastActiveAt: state.lastActiveAt };
}

export const AGENT_READER_MAX_LENGTH = 200;

/** A reader label as it can be stored and read back; null for anything else. */
function readerLabel(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > AGENT_READER_MAX_LENGTH) return null;
  return /\p{Cc}/u.test(value) ? null : value;
}

/**
 * Drop everything known from the given sources: their items, and the fact that they were ever read,
 * so nothing is carried from them and their next read is a first read (nothing in it is "new", and
 * nothing missing from it is "done"). One-off news that rests only on those sources is closed here;
 * standing topics are settled by the pass that follows, which keeps the ones that are still true.
 */
export function forgetAgentSources(
  state: AgentMindState,
  domains: readonly AgentSignalDomain[],
  now: number,
): AgentMindState {
  const drop = new Set<string>(domains.filter((domain) => AGENT_SIGNAL_DOMAINS.includes(domain)));
  if (!drop.size) return state;
  const world = state.world;
  const known =
    !!world && (world.signals.some((signal) => drop.has(signal.domain)) || [...drop].some((domain) => domain in world.coverage));
  const domainOf = (id: string) => id.slice(0, Math.max(0, id.indexOf(':')));
  const stale = (record: AgentInsightRecord) =>
    !record.standing &&
    (record.state === 'new' || record.state === 'seen' || record.state === 'snoozed') &&
    record.signalIds.length > 0 &&
    record.signalIds.every((id) => drop.has(domainOf(id)));
  if (!known && !state.insights.some(stale)) return state;
  const at = instant(now) ?? state.updatedAt;
  return {
    ...state,
    world:
      world && known
        ? {
            ...world,
            coverage: Object.fromEntries(Object.entries(world.coverage).filter(([domain]) => !drop.has(domain))),
            signals: world.signals.filter((signal) => !drop.has(signal.domain)),
          }
        : world,
    insights: state.insights.map((record) =>
      stale(record) ? { ...record, state: 'resolved', snoozedUntil: null, closedAt: at } : record,
    ),
    updatedAt: at,
  };
}

/**
 * Say which sign-in is reading the account sources now. The same reader as before changes nothing.
 * Another one (a school login added, removed or swapped under the same account), or a stored copy
 * that does not say who read it, forgets what those sources held: it belongs to someone who is no
 * longer the one signed in, and must be neither shown nor reported as finished.
 */
export function claimAgentSources(
  state: AgentMindState,
  input: { reader: string; domains: readonly AgentSignalDomain[]; now: number },
): AgentMindState {
  const reader = readerLabel(input.reader);
  if (reader === null || reader === state.reader) return state;
  const forgotten = forgetAgentSources(state, input.domains, input.now);
  return { ...forgotten, reader, updatedAt: instant(input.now) ?? state.updatedAt };
}

export function pauseAgentMind(state: AgentMindState, until: number | null, now: number): AgentMindState {
  const pausedUntil = until !== null && Number.isFinite(until) && until > now ? Math.min(Math.trunc(until), now + 7 * DAY) : null;
  return pausedUntil === state.pausedUntil ? state : { ...state, pausedUntil, updatedAt: Math.trunc(now) };
}

function minuteOfDay(now: number): number {
  const date = new Date(now + 8 * HOUR);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

export function isAgentQuietTime(settings: AgentMindSettings, now: number): boolean {
  if (!settings.quiet.enabled) return false;
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const start = toMinutes(settings.quiet.start);
  const end = toMinutes(settings.quiet.end);
  const minute = minuteOfDay(now);
  if (start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/**
 * The one insight worth interrupting the user with right now, or null.
 * In-app nudges respect "pause" and learned disinterest; quiet hours only
 * silence system notifications, because an in-app nudge is seen only by
 * someone who is already using the app.
 */
export function pickAgentNudge(
  state: AgentMindState,
  now: number,
  channel: 'app' | 'system' = 'app',
): AgentInsightRecord | null {
  if (!state.settings.enabled) return null;
  if (channel === 'system' && !state.settings.systemNotify) return null;
  const fresh = activeAgentInsights(state.insights, now).filter((record) => record.state === 'new');
  // A reminder is an alarm the user set: like an alarm clock, it is not held back by pause, quiet hours or the nudge switch.
  const reminder = fresh.find((record) => record.kind === 'reminder');
  if (reminder) return reminder;
  if (channel === 'app' && !state.settings.nudge) return null;
  if (state.pausedUntil !== null && state.pausedUntil > now) return null;
  if (channel === 'system' && isAgentQuietTime(state.settings, now)) return null;
  const level: AgentInsightLevel[] = channel === 'system' ? ['now'] : ['now', 'soon'];
  return fresh.find((record) => level.includes(record.level) && !isAgentKindQuieted(state, record.kind)) ?? null;
}

export function countNewAgentInsights(state: AgentMindState, now: number): number {
  if (!state.settings.enabled) return 0;
  return activeAgentInsights(state.insights, now).filter((record) => record.state === 'new').length;
}

// ---------------------------------------------------------------------------
// The brief: what the assistant says first.
// ---------------------------------------------------------------------------

export type AgentCoverageLine = {
  domain: AgentSignalDomain;
  label: string;
  status: AgentCoverageStatus;
  count: number;
  checkedAt: number | null;
  note: string;
};

export type AgentBrief = {
  greeting: string;
  /** The single most useful sentence right now. */
  headline: string;
  lines: string[];
  /** What happened since the user last looked; null when nothing did. */
  away: string | null;
  /** Follow-up questions the user can tap. */
  suggestions: string[];
};

const DOMAIN_LABEL: Record<AgentSignalDomain, string> = {
  class: '課表',
  calendar: '行事曆',
  coursework: '作業與測驗',
  feedback: '成績回饋',
  announcement: '公告',
  notification: '通知',
  order: '訂單',
  library: '圖書館',
  event: '活動',
  followup: '已安排的事',
  transit: '交通',
  dormitory: '宿舍',
  lostfound: '失物招領',
  social: '社群',
};

export function agentDomainLabel(domain: AgentSignalDomain): string {
  return DOMAIN_LABEL[domain];
}

/** What the assistant can currently see, one line per source it was given. */
export function agentCoverageLines(world: AgentWorld | null): AgentCoverageLine[] {
  if (!world) return [];
  return AGENT_SIGNAL_DOMAINS.flatMap((domain) => {
    const coverage = world.coverage[domain];
    if (!coverage) return [];
    return [
      {
        domain,
        label: DOMAIN_LABEL[domain],
        status: coverage.status,
        count: world.signals.filter((signal) => signal.domain === domain).length,
        checkedAt: coverage.checkedAt,
        note: coverage.note,
      },
    ];
  });
}

const GREETING: Record<ReturnType<typeof agentDayPart>, string> = {
  morning: '早安',
  noon: '午安',
  afternoon: '午安',
  evening: '晚安',
  night: '夜深了',
};

export function agentPreferredName(memories: readonly AgentMindMemory[]): string {
  const memory = memories.find((item) => item.topic === 'name');
  return memory ? agentPlainText(memory.text.replace(/^稱呼[:：]\s*/u, ''), 12) : '';
}

const title = (signal: AgentSignal) => `「${agentPlainText(signal.title, 30)}」`;
const at = (signal: AgentSignal) => (signal.place ? `，在 ${signal.place}` : '');

export function composeAgentBrief(state: AgentMindState, now: number): AgentBrief {
  const name = agentPreferredName(state.memories);
  const greeting = `${GREETING[agentDayPart(now)]}${name ? `，${name}` : ''}`;
  const world = state.world;
  if (!state.settings.enabled || !world) {
    return {
      greeting,
      headline: state.settings.enabled ? '我正在讀你的課表和待繳，稍等一下。' : '持續留意已關閉。打開後，我會主動整理課表、待繳和新變化。',
      lines: [],
      away: null,
      suggestions: [],
    };
  }
  const reading = readAgentNow(world, now);
  const classes = reading.wholeDay.filter((signal) => signal.domain === 'class');
  const left = reading.today.filter((signal) => signal.domain === 'class');
  const urgent = reading.dueToday[0] ?? null;
  const ready = world.signals.find((signal) => signal.domain === 'order' && signal.state === 'ready');
  const lines: string[] = [];
  let headline: string;

  if (ready) {
    headline = `${title(ready)}可以取餐了。`;
  } else if (reading.current) {
    headline = `現在是${title(reading.current)}（到 ${agentClock(reading.current.endsAt!)}${reading.current.place ? `，${reading.current.place}` : ''}）。`;
    if (reading.next) lines.push(`接著是 ${agentClock(reading.next.startsAt!)} 的${title(reading.next)}${at(reading.next)}。`);
  } else if (reading.next && reading.next.startsAt! - now <= HOUR) {
    headline = `${agentSpan(reading.next.startsAt! - now)}後是${title(reading.next)}${at(reading.next)}。`;
  } else if (urgent && urgent.dueAt! - now <= 3 * HOUR) {
    headline = `${title(urgent)}還有 ${agentSpan(urgent.dueAt! - now)}截止。`;
  } else if (!reading.scheduleKnown) {
    // 'unavailable' only survives into the world when nothing could be carried from an earlier read:
    // the student may well have a timetable, so asking them to add one would be wrong.
    headline = world.coverage.class?.note === 'stale_term'
      ? '你存的課表不是這學期的，更新後我才能提醒上課。'
      : agentCoverage(world, 'class') === 'unavailable'
        ? '課表暫時讀不到，稍後我會再試。'
        : '我還看不到你的課表，加入後我才能提醒上課和找空檔。';
  } else if (reading.next) {
    const gap = reading.next.startsAt! - now;
    headline = `下一件事是 ${agentClock(reading.next.startsAt!)} 的${title(reading.next)}${at(reading.next)}，還有 ${agentSpan(gap)}。`;
  } else if (classes.length && !left.length) {
    headline = '今天的課都結束了。';
  } else if (reading.tomorrowFirst && agentDayPart(now) !== 'morning') {
    headline = '今天沒有排課。';
  } else {
    headline = classes.length ? '今天的課都結束了。' : '今天沒有排課。';
  }

  if (reading.scheduleKnown && classes.length && !reading.current) {
    const done = classes.length - left.length;
    lines.push(
      left.length
        ? `今天 ${classes.length} 堂課${done ? `，已上完 ${done} 堂` : ''}；${left
            .slice(0, 3)
            .map((signal) => `${agentClock(signal.startsAt!)} ${agentPlainText(signal.title, 16)}`)
            .join('、')}${left.length > 3 ? ' 等' : ''}。`
        : `今天 ${classes.length} 堂課都上完了。`,
    );
  }
  if (reading.overdue.length) {
    lines.push(`有 ${reading.overdue.length} 項已過截止還在待繳：${reading.overdue.slice(0, 2).map(title).join('、')}。`);
  }
  if (reading.dueToday.length) {
    lines.push(
      `今天截止 ${reading.dueToday.length} 項：${reading.dueToday
        .slice(0, 3)
        .map((signal) => `${title(signal)} ${agentClock(signal.dueAt!)}`)
        .join('、')}。`,
    );
  } else if (reading.dueSoon.length) {
    const first = reading.dueSoon[0];
    lines.push(`三天內要交 ${reading.dueSoon.length} 項，最近的是${title(first)}（${agentWhen(first.dueAt!, now)}）。`);
  } else if (reading.courseworkKnown && !reading.overdue.length) {
    lines.push('三天內沒有要交的作業或測驗。');
  }
  const gap = reading.freeWindows.find((window) => window.endsAt - Math.max(window.startsAt, now) >= HOUR);
  const target = reading.dueToday[0] ?? reading.dueSoon[0];
  // The free-time line is only a suggestion; it is the first to give way when the brief is full.
  let suggestion: string | null = null;
  if (gap && target && agentDayPart(now) !== 'night') {
    suggestion = `${agentClock(Math.max(gap.startsAt, now))}–${agentClock(gap.endsAt)} 有空檔，可以先處理${title(target)}。`;
    lines.push(suggestion);
  }
  if (!reading.next && !reading.current && reading.tomorrowFirst && agentDayPart(now) !== 'morning') {
    lines.push(
      `明天第一堂是 ${agentClock(reading.tomorrowFirst.startsAt!)} 的${title(reading.tomorrowFirst)}${at(reading.tomorrowFirst)}。`,
    );
  }
  const allDay = world.signals.filter(
    (signal) =>
      signal.allDay && signal.startsAt !== null && signal.endsAt !== null && signal.startsAt <= now && signal.endsAt > now,
  );
  if (allDay.length) lines.push(`今天：${allDay.slice(0, 2).map(title).join('、')}（全天）。`);
  const reminding = upcomingAgentReminders(state.reminders, now).filter((item) => item.at < agentDayStart(now) + DAY);
  if (reminding.length) {
    lines.push(
      `今天還會提醒你：${reminding
        .slice(0, 3)
        .map((item) => `${agentClock(item.at)} ${agentPlainText(item.text, 16)}`)
        .join('、')}${reminding.length > 3 ? ` 等 ${reminding.length} 件` : ''}。`,
    );
  }
  // Only the user's own notebook entries: the wording says "you noted", which would be false for school records.
  const dayEnd = agentDayStart(now) + DAY;
  const errands = world.signals.filter(
    (signal) =>
      signal.domain === 'dormitory' &&
      signal.origin === 'device' &&
      signal.state === 'open' &&
      signal.dueAt !== null &&
      signal.dueAt >= agentDayStart(now) &&
      signal.dueAt < dayEnd,
  );
  const listed = (items: readonly AgentSignal[]) =>
    `${items
      .slice(0, 2)
      .map((signal) => agentPlainText(signal.title, 16))
      .join('、')}${items.length > 2 ? ` 等 ${items.length} 項` : ''}`;
  const parcels = errands.filter((signal) => signal.kind === 'parcel');
  const dates = errands.filter((signal) => signal.kind === 'milestone');
  if (parcels.length) lines.push(`你記下今天要領的包裹：${listed(parcels)}。`);
  if (dates.length) lines.push(`你記下的今天：${listed(dates)}。`);

  const since = state.lastSeenAt;
  const news = state.insights.filter(
    (record) => !record.standing && record.state === 'new' && record.validUntil > now && (since === null || record.raisedAt > since),
  );
  const counts = new Map<string, number>();
  const label: Partial<Record<AgentInsightKind, string>> = {
    new_work: '新作業',
    work_changed: '截止時間異動',
    work_done: '完成或移除的作業',
    feedback: '老師回饋',
    announcement: '新公告',
    notification: '新通知',
    watch_hit: '你要我留意的消息',
    schedule_changed: '行程變動',
    order: '訂單更新',
  };
  for (const record of news) {
    const key = label[record.kind];
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const away = counts.size
    ? `${since === null ? '我注意到' : '你上次看過之後'}：${[...counts.entries()].map(([key, count]) => `${key} ${count} 項`).join('、')}。`
    : null;

  const suggestions = [
    reading.scheduleKnown ? '接下來有什麼課' : '',
    reading.courseworkKnown ? '最近要交什麼' : '',
    reading.scheduleKnown ? '我什麼時候有空' : '',
    '你注意到什麼',
    state.memories.length ? '你記得我什麼' : '你在留意什麼',
  ].filter(Boolean);

  const shown = lines.length > 5 && suggestion !== null ? lines.filter((line) => line !== suggestion) : lines;
  return { greeting, headline, lines: shown.slice(0, 5), away, suggestions: suggestions.slice(0, 4) };
}

// ---------------------------------------------------------------------------
// Storage format. Stored state is untrusted on the way back in.
// ---------------------------------------------------------------------------

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
function instant(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 8.64e15 ? Math.trunc(value) : null;
}
function list(value: unknown, max: number): unknown[] {
  return Array.isArray(value) ? value.slice(0, max) : [];
}
function oneOf<T extends string>(value: unknown, options: readonly T[]): T | null {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : null;
}

/**
 * `base` supplies every value that is missing or invalid. Storage passes the factory defaults;
 * a settings patch passes the current settings, so one bad field never resets a choice the user made.
 */
function parseSettings(value: unknown, base: AgentMindSettings = defaultAgentMindSettings()): AgentMindSettings {
  const row = record(value) ?? {};
  const quiet = record(row.quiet) ?? {};
  const flag = (key: keyof AgentMindSettings, fallback: boolean) => (typeof row[key] === 'boolean' ? (row[key] as boolean) : fallback);
  const lead = typeof row.leadMinutes === 'number' && Number.isFinite(row.leadMinutes) ? Math.round(row.leadMinutes) : base.leadMinutes;
  return {
    enabled: flag('enabled', base.enabled),
    learn: flag('learn', base.learn),
    activity: flag('activity', base.activity),
    nudge: flag('nudge', base.nudge),
    systemNotify: flag('systemNotify', base.systemNotify),
    leadMinutes: Math.max(5, Math.min(120, lead)),
    quiet: {
      enabled: typeof quiet.enabled === 'boolean' ? quiet.enabled : base.quiet.enabled,
      start: typeof quiet.start === 'string' && CLOCK.test(quiet.start) ? quiet.start : base.quiet.start,
      end: typeof quiet.end === 'string' && CLOCK.test(quiet.end) ? quiet.end : base.quiet.end,
    },
    mutedKinds: Array.isArray(row.mutedKinds)
      ? [...new Set(list(row.mutedKinds, AGENT_INSIGHT_KINDS.length).flatMap((item) => oneOf(item, AGENT_INSIGHT_KINDS) ?? []))]
      : [...base.mutedKinds],
  };
}

function parseSignal(value: unknown): AgentSignal | null {
  const row = record(value);
  if (!row) return null;
  const domain = oneOf(row.domain, AGENT_SIGNAL_DOMAINS);
  const state = oneOf(row.state, AGENT_SIGNAL_STATES) as AgentSignalState | null;
  const title = agentPlainText(row.title, 200);
  if (!domain || !state || !title || typeof row.id !== 'string' || !row.id.startsWith(`${domain}:`) || row.id.length > 100) return null;
  if (typeof row.kind !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(row.kind)) return null;
  if (typeof row.version !== 'string' || !/^[0-9a-f]{8,64}$/.test(row.version)) return null;
  return {
    id: row.id,
    domain,
    kind: row.kind,
    series: typeof row.series === 'string' && row.series.length <= 80 ? row.series : null,
    title,
    detail: agentPlainText(row.detail, 500),
    context: agentPlainText(row.context, 120),
    place: agentPlainText(row.place, 120),
    href: agentSignalHref(row.href),
    state,
    startsAt: instant(row.startsAt),
    endsAt: instant(row.endsAt),
    dueAt: instant(row.dueAt),
    publishedAt: instant(row.publishedAt),
    allDay: row.allDay === true,
    origin: row.origin === 'server' ? 'server' : 'device',
    version: row.version,
  };
}

function parseWorld(value: unknown, schoolId: string): AgentWorld | null {
  const row = record(value);
  const capturedAt = instant(row?.capturedAt);
  if (!row || row.version !== 1 || row.schoolId !== schoolId || capturedAt === null) return null;
  const coverage: AgentWorld['coverage'] = {};
  const stored = record(row.coverage) ?? {};
  for (const domain of AGENT_SIGNAL_DOMAINS) {
    const item = record(stored[domain]);
    const status = oneOf(item?.status, ['ready', 'partial', 'unavailable', 'missing', 'off'] as const);
    if (!item || !status) continue;
    const entry: AgentDomainCoverage = { status, checkedAt: instant(item.checkedAt), note: agentPlainText(item.note, 80) };
    coverage[domain] = entry;
  }
  const seen = new Set<string>();
  const signals = list(row.signals, AGENT_WORLD_MAX_SIGNALS).flatMap((item) => {
    const signal = parseSignal(item);
    if (!signal || seen.has(signal.id)) return [];
    seen.add(signal.id);
    return [signal];
  });
  return { version: 1, schoolId, capturedAt, coverage, signals };
}

function parseInsight(value: unknown): AgentInsightRecord | null {
  const row = record(value);
  if (!row) return null;
  const kind = oneOf(row.kind, AGENT_INSIGHT_KINDS);
  const level = oneOf(row.level, ['now', 'soon', 'fyi'] as const);
  const state = oneOf(row.state, ['new', 'seen', 'snoozed', 'dismissed', 'muted', 'resolved', 'expired'] as const) as AgentInsightState | null;
  const title = agentPlainText(row.title, 120);
  const firstAt = instant(row.firstAt);
  const raisedAt = instant(row.raisedAt);
  const validUntil = instant(row.validUntil);
  if (!kind || !level || !state || !title || typeof row.id !== 'string' || !row.id || row.id.length > 200) return null;
  if (firstAt === null || raisedAt === null || validUntil === null) return null;
  return {
    id: row.id,
    kind,
    stage: typeof row.stage === 'number' && Number.isFinite(row.stage) ? Math.max(1, Math.min(9999, Math.trunc(row.stage))) : 1,
    level,
    score: typeof row.score === 'number' && Number.isFinite(row.score) ? Math.max(0, Math.min(100, row.score)) : 0,
    title,
    body: agentPlainText(row.body, 300),
    reason: agentPlainText(row.reason, 120),
    signalIds: list(row.signalIds, 8).filter((item): item is string => typeof item === 'string' && item.length <= 100),
    href: agentSignalHref(row.href),
    ask: typeof row.ask === 'string' ? agentPlainText(row.ask, 160) || null : null,
    when: instant(row.when),
    validUntil,
    standing: row.standing !== false,
    state,
    firstAt,
    raisedAt,
    snoozedUntil: instant(row.snoozedUntil),
    closedAt: instant(row.closedAt),
  };
}

function parseMemory(value: unknown): AgentMindMemory | null {
  const row = record(value);
  if (!row) return null;
  const kind = oneOf(row.kind, ['preference', 'goal', 'note'] as const) as AgentMindMemoryKind | null;
  const text = agentPlainText(row.text, AGENT_MIND_MEMORY_MAX_LENGTH);
  const createdAt = instant(row.createdAt);
  const updatedAt = instant(row.updatedAt);
  if (!kind || !text || typeof row.id !== 'string' || !/^mem_[0-9a-f]{20}$/.test(row.id)) return null;
  if (createdAt === null || updatedAt === null || typeof row.topic !== 'string' || !row.topic || row.topic.length > 80) return null;
  return { id: row.id, kind, text, topic: row.topic, source: row.source === 'told' ? 'told' : 'learned', createdAt, updatedAt };
}

function parseWatch(value: unknown): AgentWatch | null {
  const row = record(value);
  if (!row) return null;
  const text = agentPlainText(row.text, 80);
  const createdAt = instant(row.createdAt);
  if (!text || createdAt === null || typeof row.id !== 'string' || !/^watch_[0-9a-f]{16}$/.test(row.id)) return null;
  const terms = list(row.terms, AGENT_WATCH_MAX_TERMS).flatMap((item) => agentPlainText(item, 30) || []);
  const domains = [...new Set(list(row.domains, AGENT_SIGNAL_DOMAINS.length).flatMap((item) => oneOf(item, AGENT_SIGNAL_DOMAINS) ?? []))];
  if (!terms.length && !domains.length) return null;
  const reported: Record<string, string> = {};
  for (const [key, version] of Object.entries(record(row.reported) ?? {}).slice(-200)) {
    if (key.length <= 100 && typeof version === 'string' && /^[0-9a-f]{8,64}$/.test(version)) reported[key] = version;
  }
  return { id: row.id, text, terms, domains, createdAt, reported, lastHitAt: instant(row.lastHitAt) };
}

function parseReminder(value: unknown): AgentReminder | null {
  const row = record(value);
  if (!row) return null;
  const text = agentPlainText(row.text, 80);
  const at = instant(row.at);
  const createdAt = instant(row.createdAt);
  if (!text || at === null || createdAt === null || typeof row.id !== 'string' || !/^rem_[0-9a-f]{16}$/.test(row.id)) return null;
  return {
    id: row.id,
    text,
    at,
    repeat: oneOf(row.repeat, ['daily', 'weekdays', 'weekly'] as const),
    createdAt,
    doneAt: instant(row.doneAt),
  };
}

/**
 * Finished reminders are kept for a day next to up to AGENT_REMINDER_MAX open ones, so a busy day can
 * hold more than the stored cap. Open ones are what the user still waits for: they are kept first, and
 * the most recently finished fill what room is left.
 */
function parseReminders(value: unknown): AgentReminder[] {
  const all = unique(list(value, AGENT_REMINDER_MAX * 4).flatMap((item) => parseReminder(item) ?? []));
  const open = all.filter((item) => item.doneAt === null).slice(0, AGENT_REMINDER_MAX);
  const done = all
    .filter((item) => item.doneAt !== null)
    .sort((a, b) => b.doneAt! - a.doneAt! || a.id.localeCompare(b.id))
    .slice(0, AGENT_REMINDER_MAX * 2 - open.length);
  return [...open, ...done].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

function unique<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

function parseActivity(value: unknown): AgentActivityEvent | null {
  const row = record(value);
  const at = instant(row?.at);
  const area = oneOf(row?.area, AGENT_ACTIVITY_AREAS) as AgentActivityArea | null;
  if (!row || at === null || !area) return null;
  return { at, area, label: agentPlainText(row.label, 60), href: agentSignalHref(row.href) };
}

/** Read stored state back. Anything malformed is dropped; a wrong campus or version yields null. */
export function parseAgentMind(input: unknown, schoolId: string): AgentMindState | null {
  let value = input;
  if (typeof input === 'string') {
    if (input.length > AGENT_MIND_MAX_BYTES) return null;
    try {
      value = JSON.parse(input);
    } catch {
      return null;
    }
  }
  const row = record(value);
  const updatedAt = instant(row?.updatedAt);
  if (!row || row.version !== AGENT_MIND_VERSION || row.schoolId !== schoolId || updatedAt === null) return null;
  const stats: AgentMindState['stats'] = {};
  for (const [key, item] of Object.entries(record(row.stats) ?? {})) {
    const kind = oneOf(key, AGENT_INSIGHT_KINDS);
    const counts = record(item);
    if (!kind || !counts) continue;
    const count = (field: string) => {
      const raw = counts[field];
      return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(9999, Math.trunc(raw))) : 0;
    };
    stats[kind] = { raised: count('raised'), opened: count('opened'), dismissed: count('dismissed') };
  }
  return {
    version: 1,
    schoolId,
    settings: parseSettings(row.settings),
    world: parseWorld(row.world, schoolId),
    // The live log holds up to LOG_MAX records plus MUTED_MAX muted ones; reading back fewer would drop
    // mutes on reload and the muted topics would be raised again.
    insights: unique(list(row.insights, AGENT_INSIGHT_LOG_MAX + AGENT_INSIGHT_MUTED_MAX).flatMap((item) => parseInsight(item) ?? [])),
    memories: unique(list(row.memories, AGENT_MIND_MAX_MEMORIES).flatMap((item) => parseMemory(item) ?? [])),
    watches: unique(list(row.watches, AGENT_WATCH_MAX).flatMap((item) => parseWatch(item) ?? [])),
    reminders: parseReminders(row.reminders),
    activity: list(row.activity, AGENT_ACTIVITY_MAX)
      .flatMap((item) => parseActivity(item) ?? [])
      .sort((a, b) => a.at - b.at),
    stats,
    lastSeenAt: instant(row.lastSeenAt),
    lastActiveAt: instant(row.lastActiveAt),
    pausedUntil: instant(row.pausedUntil),
    reader: readerLabel(row.reader),
    updatedAt,
  };
}

export function serializeAgentMind(state: AgentMindState): string {
  return JSON.stringify(state);
}

/** A tick is due at the next minute boundary where something may change. */
export function nextAgentMindPassAt(state: AgentMindState, now: number): number {
  const soon = activeAgentInsights(state.insights, now).some((record) => record.level === 'now');
  const dayStart = agentDayStart(now);
  const step = soon ? MINUTE : 2 * MINUTE;
  const next = now + step - ((now - dayStart) % step);
  // Idle: the first minute boundary at least five minutes away.
  const later = now + 5 * MINUTE;
  const idleAt = later + ((MINUTE - ((later - dayStart) % MINUTE)) % MINUTE);
  const idle = agentCoverage(state.world, 'class') === 'off' && !state.world?.signals.length ? Math.max(next, idleAt) : next;
  // A reminder is raised at its own minute, not at the next routine pass.
  const reminder = upcomingAgentReminders(state.reminders, now)[0];
  const repeatAt = reminder ? nextAgentReminderAt(reminder, now) : null;
  return repeatAt !== null && repeatAt > now ? Math.min(idle, repeatAt) : idle;
}
