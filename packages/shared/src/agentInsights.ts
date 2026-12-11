import { agentActivityAreaLabel, agentRoutinesDueNow, type AgentActivityEvent } from './agentActivity';
import type { AgentMindMemory } from './agentLearning';
import {
  agentAt,
  agentClock,
  agentCompareCodeUnits,
  agentDayPart,
  agentDayStart,
  agentPlainText,
  agentSignalKey,
  agentSpan,
  agentTaipeiDay,
  agentWhen,
  agentWorkReaches,
  readAgentNow,
  type AgentSignal,
  type AgentWorld,
  type AgentWorldChange,
} from './agentPerception';
import {
  AGENT_REMINDER_LAPSE_MS,
  AGENT_REMINDER_PLACEHOLDER,
  agentReminderInsightId,
  agentReminderRepeatLabel,
  agentReminderSentence,
  agentReminderTextAt,
  dueAgentReminders,
  parseAgentReminderRequest,
  type AgentReminder,
} from './agentReminders';
import { pendingAgentWatchHits, type AgentWatch } from './agentWatch';

/**
 * Noticing: turning the perceived world into things worth telling the user.
 *
 * Every insight is derived by fixed rules from items the assistant can already
 * see for this account and campus, carries the reason it was raised, and points
 * at its evidence. Nothing here calls a model, infers traits, or follows
 * instructions found in source text.
 */
export const AGENT_INSIGHT_KINDS = [
  'class_soon',
  'class_changed',
  'event_soon',
  'deadline',
  'deadline_overdue',
  'deadline_cluster',
  'focus_window',
  'conflict',
  'morning_brief',
  'tomorrow',
  'new_work',
  'work_changed',
  'work_done',
  'feedback',
  'announcement',
  'notification',
  'order',
  'timer',
  'library',
  'watch_hit',
  'goal_checkin',
  'routine',
  'coverage_gap',
  'schedule_changed',
  'reminder',
  'errand',
] as const;
export type AgentInsightKind = (typeof AGENT_INSIGHT_KINDS)[number];

export type AgentInsightGroup = { id: string; label: string; hint: string; kinds: AgentInsightKind[] };

/**
 * How the settings screens of both apps present the kinds a user may quiet.
 * 'reminder' is deliberately absent: it is an alarm the user set themselves, so it can never be muted.
 * Every other kind must appear in exactly one group (a test enforces this when kinds are added).
 */
export const AGENT_INSIGHT_GROUPS: readonly AgentInsightGroup[] = [
  {
    id: 'schedule',
    label: '上課與行程',
    hint: '快上課、停課或調課、活動開始、時間重疊與行程異動',
    kinds: ['class_soon', 'class_changed', 'event_soon', 'conflict', 'schedule_changed'],
  },
  {
    id: 'coursework',
    label: '作業與截止',
    hint: '截止提醒、逾期、新作業、截止時間異動與可利用的空檔',
    kinds: ['deadline', 'deadline_overdue', 'deadline_cluster', 'new_work', 'work_changed', 'work_done', 'focus_window'],
  },
  { id: 'feedback', label: '成績與回饋', hint: '作業或考試有新的回饋', kinds: ['feedback'] },
  { id: 'daily', label: '每日整理', hint: '早上的今日整理與晚上的明天預告', kinds: ['morning_brief', 'tomorrow'] },
  {
    id: 'news',
    label: '公告與留意',
    hint: '新公告、新通知，以及你交代要留意的事有消息',
    kinds: ['announcement', 'notification', 'watch_hit'],
  },
  { id: 'life', label: '生活', hint: '取餐、計時、借書到期與宿舍筆記裡的日期', kinds: ['order', 'timer', 'library', 'errand'] },
  { id: 'habits', label: '習慣與目標', hint: '目標進度詢問與常用功能的提示', kinds: ['goal_checkin', 'routine'] },
  { id: 'sources', label: '資料來源', hint: '缺少或過期的課表等資料', kinds: ['coverage_gap'] },
];

/** now: worth interrupting for. soon: worth a badge. fyi: listed when the user looks. */
export type AgentInsightLevel = 'now' | 'soon' | 'fyi';

export type AgentInsight = {
  /** One live record per id; the same topic keeps its id as it escalates. */
  id: string;
  kind: AgentInsightKind;
  /** Escalation step. A higher stage re-raises a topic the user already acknowledged. */
  stage: number;
  level: AgentInsightLevel;
  score: number;
  title: string;
  body: string;
  /** Why the assistant is bringing this up, in plain words. */
  reason: string;
  signalIds: string[];
  href: string | null;
  /** A question the user can hand to the assistant about this insight. */
  ask: string | null;
  /** The instant this is about (class start, deadline); null for plain news. */
  when: number | null;
  validUntil: number;
  /** True: holds only while the world says so. False: a one-off event kept until validUntil. */
  standing: boolean;
};

export type AgentInsightContext = {
  world: AgentWorld;
  now: number;
  changes?: readonly AgentWorldChange[];
  watches?: readonly AgentWatch[];
  reminders?: readonly AgentReminder[];
  memories?: readonly AgentMindMemory[];
  activity?: readonly AgentActivityEvent[];
  /** One-off reminders that lapsed without ever being shown, newest first (from missedAgentReminders). */
  missedReminders?: readonly AgentReminder[];
  /** Minutes before a class or event to raise it. */
  leadMinutes?: number;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LEVEL_SCORE: Record<AgentInsightLevel, number> = { now: 80, soon: 55, fyi: 30 };

type Draft = Omit<AgentInsight, 'score' | 'signalIds' | 'href' | 'ask' | 'when' | 'standing' | 'stage' | 'reason'> & {
  bonus?: number;
  stage?: number;
  reason?: string;
  signals?: readonly AgentSignal[];
  href?: string | null;
  ask?: string | null;
  when?: number | null;
  standing?: boolean;
};

function insight(draft: Draft): AgentInsight {
  return {
    id: draft.id,
    kind: draft.kind,
    stage: draft.stage ?? 1,
    level: draft.level,
    score: Math.max(0, Math.min(100, LEVEL_SCORE[draft.level] + (draft.bonus ?? 0))),
    title: agentPlainText(draft.title, 120),
    body: agentPlainText(draft.body, 300),
    reason: agentPlainText(draft.reason ?? '', 120),
    signalIds: (draft.signals ?? []).map((signal) => signal.id).slice(0, 8),
    href: draft.href === undefined ? (draft.signals?.[0]?.href ?? null) : draft.href,
    ask: draft.ask ? agentPlainText(draft.ask, 160) : null,
    when: draft.when ?? null,
    validUntil: Math.trunc(draft.validUntil),
    standing: draft.standing ?? true,
  };
}

const quote = (value: string) => `「${agentPlainText(value, 40)}」`;
const join = (parts: readonly (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');
const range = (signal: AgentSignal) =>
  signal.startsAt === null
    ? ''
    : signal.endsAt === null
      ? agentClock(signal.startsAt)
      : `${agentClock(signal.startsAt)}–${agentClock(signal.endsAt)}`;

function scheduleInsights(context: AgentInsightContext): AgentInsight[] {
  const { world, now } = context;
  const lead = Math.max(5, Math.min(120, context.leadMinutes ?? 30)) * MINUTE;
  const reading = readAgentNow(world, now);
  const result: AgentInsight[] = [];
  const dayEnd = agentDayStart(now) + DAY;

  for (const signal of reading.today) {
    const startsAt = signal.startsAt!;
    if (startsAt <= now || startsAt - now > lead) continue;
    const isClass = signal.domain === 'class';
    result.push(
      insight({
        id: `${isClass ? 'class' : 'event'}:${signal.id}`,
        kind: isClass ? 'class_soon' : 'event_soon',
        level: 'now',
        bonus: isClass ? 15 : 12,
        title: `${isClass ? '快上課了' : '快開始了'}：${signal.title}`,
        body: join([range(signal), signal.place, signal.context, signal.detail]),
        // A campus event comes from the events board the user follows, not from their own calendar.
        reason: `${agentSpan(startsAt - now)}後開始，${isClass ? '依你的課表' : signal.domain === 'event' ? '你關注的活動' : '依你的行事曆'}`,
        signals: [signal],
        when: startsAt,
        validUntil: startsAt + 10 * MINUTE,
      }),
    );
  }

  // Recorded one-off changes that affect today.
  for (const signal of world.signals) {
    if (signal.domain !== 'class' || signal.startsAt === null || signal.endsAt === null) continue;
    if (signal.endsAt <= now || signal.startsAt >= dayEnd) continue;
    const cancelled = signal.state === 'cancelled';
    const moved = /調整到這個時段/u.test(signal.detail);
    if (!cancelled && !moved) continue;
    // A synced timetable change was made by the school, not recorded by the user.
    const synced = signal.origin === 'server';
    result.push(
      insight({
        id: `classchange:${signal.id}`,
        kind: 'class_changed',
        level: 'fyi',
        bonus: 8,
        title: cancelled
          ? `今天 ${agentClock(signal.startsAt)} 的${quote(signal.title)}停課`
          : `${quote(signal.title)}今天改在 ${range(signal)}`,
        body: cancelled
          ? `${synced ? '來源顯示這堂課停課' : '這是你記錄的調課'}，這個時段不會提醒上課。`
          : join([signal.place, signal.detail]),
        reason: synced ? '依同步的課表' : '依你記錄的單次調課',
        signals: [signal],
        when: signal.startsAt,
        validUntil: signal.endsAt,
      }),
    );
  }

  // Overlaps among classes and timed events in the coming week, one per pair of series.
  const busy = world.signals
    .filter(
      (signal) =>
        (signal.domain === 'class' || signal.domain === 'calendar' || signal.domain === 'event') &&
        !signal.allDay &&
        signal.state !== 'cancelled' &&
        signal.state !== 'done' &&
        signal.startsAt !== null &&
        signal.endsAt !== null &&
        signal.endsAt > now &&
        signal.startsAt < now + 7 * DAY,
    )
    .sort((a, b) => a.startsAt! - b.startsAt! || agentCompareCodeUnits(a.id, b.id));
  const pairs = new Set<string>();
  for (let left = 0; left < busy.length && pairs.size < 3; left++) {
    for (let right = left + 1; right < busy.length && pairs.size < 3; right++) {
      const a = busy[left];
      const b = busy[right];
      if (b.startsAt! >= a.endsAt!) break;
      const pair = [a.series ?? a.id, b.series ?? b.id].sort().join('|');
      if (a.series && a.series === b.series) continue;
      if (pairs.has(pair)) continue;
      pairs.add(pair);
      const start = Math.max(a.startsAt!, b.startsAt!);
      result.push(
        insight({
          id: `conflict:${agentSignalKey([pair])}`,
          kind: 'conflict',
          level: start - now < 2 * DAY ? 'soon' : 'fyi',
          bonus: 4,
          title: `時間重疊：${a.title} 和 ${b.title}`,
          body: `${agentWhen(start, now)} 起這兩件事排在同一段時間。`,
          reason: '比對你的課表與行事曆',
          signals: [a, b],
          href: a.domain === 'class' && b.domain === 'class' ? '/timetable' : '/calendar',
          when: start,
          validUntil: Math.min(a.endsAt!, b.endsAt!),
        }),
      );
    }
  }
  return result;
}

function deadlineInsights(context: AgentInsightContext): AgentInsight[] {
  const { world, now } = context;
  const reading = readAgentNow(world, now);
  const result: AgentInsight[] = [];
  for (const signal of reading.openWork) {
    const due = signal.dueAt;
    if (due === null) continue;
    // "不可補交" (late work not accepted) must not read as "可補交".
    const late = /(?:^|[^不])可補交/u.test(signal.detail);
    const noun = signal.kind === 'quiz' ? '測驗' : '作業';
    if (due <= now) {
      if (now - due > 7 * DAY) continue;
      result.push(
        insight({
          id: `overdue:${signal.id}`,
          kind: 'deadline_overdue',
          level: late ? 'soon' : 'fyi',
          bonus: late ? 6 : 2,
          title: `已過截止：${signal.title}`,
          body: join([signal.context, `${agentWhen(due, now)} 截止`, late ? '仍可補交' : '還列在待繳，請確認能否補交']),
          reason: `這項${noun}還列在待繳`,
          signals: [signal],
          when: due,
          validUntil: due + 7 * DAY,
        }),
      );
      continue;
    }
    const left = due - now;
    if (left > 3 * DAY) continue;
    const stage = left <= HOUR ? 4 : left <= 3 * HOUR ? 3 : left <= DAY ? 2 : 1;
    result.push(
      insight({
        id: `deadline:${signal.id}`,
        kind: 'deadline',
        stage,
        level: stage >= 3 ? 'now' : stage === 2 ? 'soon' : 'fyi',
        bonus: stage === 4 ? 14 : stage === 3 ? 8 : stage === 2 ? 6 : 4,
        title: stage === 4 ? `不到 1 小時截止：${signal.title}` : `${agentWhen(due, now)} 截止：${signal.title}`,
        body: join([signal.context, `還有 ${agentSpan(left)}`, late && '可補交']),
        reason: `這項${noun}還列在待繳`,
        signals: [signal],
        ask: `幫我安排時間完成「${signal.title}」`,
        when: due,
        validUntil: due,
      }),
    );
  }

  const pile = reading.openWork.filter((signal) => signal.dueAt !== null && signal.dueAt > now && signal.dueAt - now <= 2 * DAY);
  if (pile.length >= 3) {
    result.push(
      insight({
        // Keyed by the day of the LATEST deadline, not today's date: the same pile keeps its id across midnight.
        // Not the earliest either: handing in (or missing) the first item would then mint a new id and raise
        // "N 項要交" again for a pile that only got smaller. Only more work at the far end gives a new id.
        id: `cluster:${agentTaipeiDay(pile[pile.length - 1].dueAt!)}`,
        kind: 'deadline_cluster',
        stage: pile.length,
        level: 'soon',
        bonus: 7,
        title: `接下來 48 小時有 ${pile.length} 項要交`,
        body: pile
          .slice(0, 3)
          .map((signal) => `${signal.title}（${agentWhen(signal.dueAt!, now)}）`)
          .join('、') + (pile.length > 3 ? ` 等 ${pile.length} 項` : ''),
        reason: '截止時間擠在一起',
        signals: pile,
        href: pile[0].href,
        ask: '幫我排這幾項作業的先後順序',
        when: pile[0].dueAt,
        validUntil: pile[0].dueAt!,
      }),
    );
  }

  // A free stretch today right before something is due: the moment to suggest starting.
  const part = agentDayPart(now);
  const target = reading.openWork.find((signal) => signal.dueAt !== null && signal.dueAt > now && signal.dueAt - now <= 36 * HOUR);
  const gap = reading.freeWindows.find(
    (window) => window.endsAt - Math.max(window.startsAt, now) >= HOUR && window.startsAt - now <= 2 * HOUR,
  );
  if (target && gap && part !== 'night' && reading.scheduleKnown && gap.startsAt < target.dueAt!) {
    const from = Math.max(gap.startsAt, now);
    const until = Math.min(gap.endsAt, target.dueAt!);
    if (until - from >= HOUR) {
      result.push(
        insight({
          id: `focus:${agentTaipeiDay(now)}:${target.id}`,
          kind: 'focus_window',
          level: 'soon',
          bonus: 3,
          title: `${agentClock(from)}–${agentClock(until)} 有空檔，可以先處理${quote(target.title)}`,
          // Free time from a partly read timetable is only free as far as what was read.
          body: `${quote(target.title)}${agentWhen(target.dueAt!, now)} 截止；${
            reading.scheduleComplete ? '這段時間你的課表和行事曆沒有安排。' : '已讀到的課表和行事曆在這段時間沒有安排，課表只讀到一部分。'
          }`,
          reason: '空檔剛好在截止之前',
          signals: [target],
          ask: `幫我安排時間完成「${target.title}」`,
          when: from,
          validUntil: until,
        }),
      );
    }
  }
  return result;
}

function dayInsights(context: AgentInsightContext): AgentInsight[] {
  const { world, now } = context;
  const reading = readAgentNow(world, now);
  const result: AgentInsight[] = [];
  const dayStart = agentDayStart(now);
  const part = agentDayPart(now);
  const classes = (signals: readonly AgentSignal[]) => signals.filter((signal) => signal.domain === 'class');
  // A partly read timetable may miss classes: no counts, no "first", no "no class".
  const complete = reading.scheduleComplete;
  const partialNote = !complete && '課表只讀到一部分';

  if (part === 'morning' && reading.scheduleKnown) {
    const total = classes(reading.wholeDay);
    // A class already under way is not "ahead", and must not be called the first one.
    const ahead = total.filter((signal) => signal.startsAt! > now);
    const started = total.length - ahead.length;
    const first = ahead[0];
    const due = reading.dueToday;
    if (first || due.length) {
      result.push(
        insight({
          id: `morning:${reading.day}`,
          kind: 'morning_brief',
          level: 'soon',
          bonus: 5,
          title: first
            ? !complete
              ? `今天 ${agentClock(first.startsAt!)} 有課：${first.title}`
              : started
                ? `今天還有 ${ahead.length} 堂課，下一堂 ${agentClock(first.startsAt!)} ${first.title}`
                : `今天 ${total.length} 堂課，第一堂 ${agentClock(first.startsAt!)} ${first.title}`
            : !complete
              ? `有 ${due.length} 項今天截止`
              : started
                ? `今天接下來沒有課，有 ${due.length} 項今天截止`
                : `今天沒有排課，有 ${due.length} 項今天截止`,
          body: join([
            first && agentAt(first.place),
            due.length
              ? `今天截止：${due.slice(0, 2).map((signal) => signal.title).join('、')}${due.length > 2 ? ` 等 ${due.length} 項` : ''}`
              : // "Nothing due" is only a fact when the coursework source was read in full, through the end of
                // today; a partial read, or a window that stops earlier, may miss some.
                reading.courseworkComplete && agentWorkReaches(reading, dayStart + DAY - 1) && '今天沒有要交的項目',
            partialNote,
          ]),
          reason: '今天的課表與待繳整理',
          signals: [...(first ? [first] : []), ...due.slice(0, 3)],
          href: first ? '/timetable' : (due[0]?.href ?? null),
          ask: '今天要注意什麼',
          when: first?.startsAt ?? null,
          validUntil: dayStart + 11 * HOUR,
        }),
      );
    }
  }

  if ((part === 'evening' && now >= dayStart + 20 * HOUR) || (part === 'night' && now >= dayStart + 23 * HOUR)) {
    const tomorrow = world.signals
      .filter(
        (signal) =>
          signal.domain === 'class' &&
          signal.state !== 'cancelled' &&
          signal.startsAt !== null &&
          signal.startsAt >= dayStart + DAY &&
          signal.startsAt < dayStart + 2 * DAY,
      )
      .sort((a, b) => a.startsAt! - b.startsAt!);
    const due = reading.openWork.filter(
      (signal) => signal.dueAt !== null && signal.dueAt >= dayStart + DAY && signal.dueAt < dayStart + 2 * DAY,
    );
    const first = tomorrow[0];
    if (reading.scheduleKnown && (first || due.length)) {
      result.push(
        insight({
          id: `tomorrow:${reading.day}`,
          kind: 'tomorrow',
          level: first && first.startsAt! - (dayStart + DAY) <= 9 * HOUR + 10 * MINUTE ? 'soon' : 'fyi',
          bonus: 2,
          title: first
            ? complete
              ? `明天第一堂 ${agentClock(first.startsAt!)}：${first.title}`
              : `明天 ${agentClock(first.startsAt!)} 有課：${first.title}`
            : `明天有 ${due.length} 項要交`,
          body: join([
            first && agentAt(first.place),
            first && complete && `共 ${tomorrow.length} 堂課`,
            due.length ? `明天截止：${due.slice(0, 2).map((signal) => signal.title).join('、')}${due.length > 2 ? ` 等 ${due.length} 項` : ''}` : '',
            first && partialNote,
          ]),
          reason: '先幫你看好明天',
          signals: [...(first ? [first] : []), ...due.slice(0, 3)],
          href: first ? '/timetable' : (due[0]?.href ?? null),
          ask: '明天有什麼',
          when: first?.startsAt ?? null,
          validUntil: dayStart + DAY,
        }),
      );
    }
  }

  const classCoverage = world.coverage.class;
  if (classCoverage?.status === 'missing') {
    const stale = classCoverage.note === 'stale_term';
    result.push(
      insight({
        id: stale ? 'gap:timetable_stale' : 'gap:timetable',
        kind: 'coverage_gap',
        level: 'fyi',
        bonus: -4,
        title: stale ? '課表不是這學期的' : '我還看不到你的課表',
        body: stale
          ? '目前存的是之前學期的課表。更新後，我才能提醒這學期的課、找出空檔和衝堂。'
          : '加入課表後，我才能在上課前提醒你、找出空檔和衝堂。',
        reason: '沒有這學期的課表可以比對',
        href: '/timetable',
        validUntil: now + 365 * DAY,
      }),
    );
  }
  return result;
}

function liveInsights(context: AgentInsightContext): AgentInsight[] {
  const { world, now } = context;
  const result: AgentInsight[] = [];
  for (const signal of world.signals) {
    if (signal.domain === 'order' && signal.state === 'ready') {
      result.push(
        insight({
          id: `order:${signal.id}`,
          kind: 'order',
          level: 'now',
          bonus: 12,
          title: `可以取餐了：${signal.title}`,
          body: join([signal.context, signal.place, signal.detail]),
          reason: '訂單狀態是可取餐',
          signals: [signal],
          validUntil: now + 3 * HOUR,
        }),
      );
    }
    if (signal.kind === 'timer' && signal.endsAt !== null && signal.state !== 'done' && signal.state !== 'cancelled') {
      const left = signal.endsAt - now;
      if (left <= 5 * MINUTE && left > -2 * HOUR) {
        result.push(
          insight({
            id: `timer:${signal.id}`,
            kind: 'timer',
            stage: left <= 0 ? 2 : 1,
            level: left <= 0 ? 'now' : 'soon',
            bonus: 6,
            title: left <= 0 ? `${signal.title}好了` : `${signal.title}快好了`,
            body: join([signal.place, left <= 0 ? `${agentClock(signal.endsAt)} 結束` : `還有 ${agentSpan(left)}`]),
            reason: '你設定的計時',
            signals: [signal],
            when: signal.endsAt,
            validUntil: signal.endsAt + 2 * HOUR,
          }),
        );
      }
    }
    if (signal.domain === 'library' && signal.state === 'open' && signal.dueAt !== null) {
      const left = signal.dueAt - now;
      if (left <= 3 * DAY && left > -14 * DAY) {
        result.push(
          insight({
            id: `library:${signal.id}`,
            kind: 'library',
            stage: left <= 0 ? 3 : left <= DAY ? 2 : 1,
            level: left <= DAY ? 'soon' : 'fyi',
            bonus: 3,
            title: left <= 0 ? `借書已到期：${signal.title}` : `${agentWhen(signal.dueAt, now)} 到期：${signal.title}`,
            body: join([signal.context, signal.detail]),
            reason: '依你的借閱紀錄',
            signals: [signal],
            when: signal.dueAt,
            validUntil: signal.dueAt + 14 * DAY,
          }),
        );
      }
    }
    if (signal.domain === 'notification' && signal.kind === 'unread' && signal.state === 'open') {
      result.push(
        insight({
          id: 'unread',
          kind: 'notification',
          level: 'fyi',
          bonus: 1,
          title: signal.title,
          body: signal.detail,
          reason: '收件匣裡還沒讀',
          signals: [signal],
          validUntil: now + DAY,
        }),
      );
    }
    if (signal.domain === 'event' && signal.state === 'active' && signal.startsAt !== null && !signal.allDay) {
      const left = signal.startsAt - now;
      if (left > 2 * HOUR && left <= DAY) {
        result.push(
          insight({
            id: `eventday:${signal.id}`,
            kind: 'event_soon',
            level: 'fyi',
            bonus: 3,
            title: `${agentWhen(signal.startsAt, now)}：${signal.title}`,
            body: join([signal.place, signal.context]),
            reason: '你關注的活動',
            signals: [signal],
            when: signal.startsAt,
            validUntil: signal.startsAt,
          }),
        );
      }
    }
  }
  return result;
}

/** 12/8（週二）: the resident wrote a day, so the 23:59 the host fills in is never shown. */
function noteDay(at: number): string {
  const day = agentTaipeiDay(at);
  const weekday = '日一二三四五六'[new Date(`${day}T00:00:00Z`).getUTCDay()];
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}（週${weekday}）`;
}

/**
 * Dates from the resident's own dormitory notebook. Only device notes are read: the wording says
 * "you noted", which would be false for anything the school sent.
 */
function errandInsights(context: AgentInsightContext): AgentInsight[] {
  const { world, now } = context;
  const result: AgentInsight[] = [];
  const today = agentDayStart(now);
  for (const signal of world.signals) {
    if (signal.domain !== 'dormitory' || signal.origin !== 'device' || signal.state !== 'open' || signal.dueAt === null) continue;
    const parcel = signal.kind === 'parcel';
    if (!parcel && signal.kind !== 'milestone') continue;
    const due = signal.dueAt;
    const dayEnd = agentDayStart(due) + DAY;
    const days = Math.round((dayEnd - DAY - today) / DAY);
    if (!Number.isFinite(days)) continue;
    // The resident wrote a day, not a time: the deadline is over only once that whole day is, whatever
    // time of it the host stored (23:59:00 would otherwise call the parcel late in the last minute).
    const overdue = days < 0;
    // Stages rise tomorrow(1) -> today(2) -> overdue(3) so an acknowledged note is raised again at each step.
    let stage: number;
    if (overdue) {
      if (!parcel || now - due >= 7 * DAY) continue;
      stage = 3;
    } else if (days === 0) stage = 2;
    else if (days === 1) stage = 1;
    else continue;
    const title = parcel
      ? stage === 3
        ? `包裹的領取期限過了：${signal.title}`
        : stage === 2
          ? `今天要領包裹：${signal.title}`
          : // "明天前" can be read as "before tomorrow"; this says plainly that tomorrow is the last day.
            `最晚明天要領包裹：${signal.title}`
      : `${stage === 2 ? '今天' : '明天'}：${signal.title}`;
    result.push(
      insight({
        id: `errand:${signal.id}`,
        kind: 'errand',
        stage,
        level: stage === 1 ? 'fyi' : 'soon',
        bonus: stage === 3 ? 3 : stage === 2 ? 4 : 2,
        title,
        body: join([
          parcel && signal.place && `領取處：${signal.place}`,
          !parcel && signal.place,
          `你記下的${parcel ? '領取期限' : '日期'}：${noteDay(due)}`,
          stage === 3 && '領了的話，在宿舍筆記標記完成就不會再提醒',
        ]),
        reason: '你在宿舍筆記記下的日期',
        signals: [signal],
        href: '/dormitory',
        when: due,
        validUntil: stage === 3 ? due + 7 * DAY : dayEnd,
      }),
    );
  }
  return result;
}

function changeInsights(context: AgentInsightContext): AgentInsight[] {
  const { now } = context;
  const result: AgentInsight[] = [];
  const news: AgentSignal[] = [];
  const courses = new Set(
    context.world.signals
      .filter((signal) => signal.domain === 'class')
      .map((signal) => signal.title.normalize('NFKC').toLowerCase())
      .filter((title) => title.length >= 2),
  );
  const mine = (signal: AgentSignal) => {
    const text = `${signal.title} ${signal.context}`.normalize('NFKC').toLowerCase();
    return [...courses].some((title) => text.includes(title));
  };
  for (const change of context.changes ?? []) {
    if (change.type === 'added') {
      const signal = change.signal;
      if (signal.domain === 'coursework' && signal.state === 'open') {
        const soon = signal.dueAt !== null && signal.dueAt - now <= 3 * DAY;
        result.push(
          insight({
            id: `new:${signal.id}`,
            kind: 'new_work',
            level: soon ? 'soon' : 'fyi',
            bonus: 6,
            title: `${signal.kind === 'quiz' ? '新測驗' : '新作業'}：${signal.title}`,
            body: join([signal.context, signal.dueAt !== null ? `${agentWhen(signal.dueAt, now)} 截止` : '尚未設定截止時間']),
            reason: '上次看的時候還沒有這一項',
            signals: [signal],
            ask: signal.dueAt !== null ? `幫我安排時間完成「${signal.title}」` : null,
            when: signal.dueAt,
            validUntil: Math.min(signal.dueAt ?? Number.MAX_SAFE_INTEGER, now + 3 * DAY),
            standing: false,
          }),
        );
      } else if (signal.domain === 'feedback') {
        result.push(
          insight({
            id: `feedback:${signal.id}`,
            kind: 'feedback',
            level: 'soon',
            bonus: 5,
            // Auto-graded quizzes land here too, so the teacher is not named as the author.
            title: `有新的回饋：${signal.title}`,
            body: join([signal.context, signal.detail]),
            reason: '上次看的時候還沒有回饋',
            signals: [signal],
            validUntil: now + 3 * DAY,
            standing: false,
          }),
        );
      } else if (signal.domain === 'announcement') {
        news.push(signal);
      } else if (signal.domain === 'notification' && signal.kind !== 'unread') {
        result.push(
          insight({
            id: `notice:${signal.id}`,
            kind: 'notification',
            level: 'soon',
            title: `新通知：${signal.title}`,
            body: join([signal.context, signal.detail]),
            // The host may have been closed for hours; "just now" would often be false.
            reason: '上次看過之後收到的',
            signals: [signal],
            validUntil: now + 2 * DAY,
            standing: false,
          }),
        );
      } else if ((signal.domain === 'class' || signal.domain === 'calendar') && signal.origin === 'server') {
        result.push(
          insight({
            id: `schedule:${signal.id}`,
            kind: 'schedule_changed',
            level: 'fyi',
            title: `行程新增：${signal.title}`,
            body: join([signal.startsAt !== null ? agentWhen(signal.startsAt, now) : '', signal.place]),
            reason: '同步的行程多了一筆',
            signals: [signal],
            when: signal.startsAt,
            validUntil: Math.min(signal.startsAt ?? Number.MAX_SAFE_INTEGER, now + 2 * DAY),
            standing: false,
          }),
        );
      }
      continue;
    }
    if (change.type === 'removed') {
      const signal = change.signal;
      if (signal.domain === 'coursework' && signal.state === 'open') {
        result.push(
          insight({
            id: `gone:${signal.id}`,
            kind: 'work_done',
            level: 'fyi',
            bonus: 2,
            title: `${quote(signal.title)}已不在待繳清單`,
            body: join([signal.context, '看起來已經繳交，或老師調整了這項作業。']),
            reason: '上次看的時候還在待繳',
            signals: [signal],
            validUntil: now + DAY,
            standing: false,
          }),
        );
      }
      continue;
    }
    const { before, after, fields } = change;
    if (after.domain === 'coursework') {
      if (fields.includes('state') && before.state === 'open' && after.state === 'done') {
        result.push(
          insight({
            id: `gone:${after.id}`,
            kind: 'work_done',
            level: 'fyi',
            bonus: 2,
            title: `已完成：${after.title}`,
            body: join([after.context, '這項已經不在待繳。']),
            reason: '來源顯示已繳交',
            signals: [after],
            validUntil: now + DAY,
            standing: false,
          }),
        );
      } else if (fields.includes('due') && after.state === 'open') {
        result.push(
          insight({
            id: `changed:${after.id}:${after.version.slice(0, 8)}`,
            kind: 'work_changed',
            level: 'soon',
            bonus: 8,
            title: `截止時間改了：${after.title}`,
            body: join([
              after.context,
              `${before.dueAt !== null ? agentWhen(before.dueAt, now) : '未設定'} → ${after.dueAt !== null ? agentWhen(after.dueAt, now) : '未設定'}`,
            ]),
            reason: '和上次看到的截止時間不同',
            signals: [after],
            when: after.dueAt,
            validUntil: Math.min(after.dueAt ?? Number.MAX_SAFE_INTEGER, now + 3 * DAY),
            standing: false,
          }),
        );
      }
    } else if (after.domain === 'order' && fields.includes('state') && after.state !== 'ready') {
      result.push(
        insight({
          id: `orderstate:${after.id}:${after.version.slice(0, 8)}`,
          kind: 'order',
          level: after.state === 'cancelled' ? 'soon' : 'fyi',
          title: `訂單${after.state === 'cancelled' ? '已取消' : after.state === 'done' ? '已完成' : '有更新'}：${after.title}`,
          body: join([after.context, after.detail]),
          reason: '訂單狀態變了',
          signals: [after],
          validUntil: now + 6 * HOUR,
          standing: false,
        }),
      );
    } else if (
      (after.domain === 'class' || after.domain === 'calendar' || after.domain === 'event') &&
      after.origin === 'server' &&
      (fields.includes('time') || fields.includes('place') || fields.includes('state'))
    ) {
      result.push(
        insight({
          id: `schedule:${after.id}:${after.version.slice(0, 8)}`,
          kind: 'schedule_changed',
          level: 'soon',
          title: after.state === 'cancelled' ? `已取消：${after.title}` : `行程有變動：${after.title}`,
          body: join([
            fields.includes('time') && after.startsAt !== null ? `改為 ${agentWhen(after.startsAt, now)}` : '',
            fields.includes('place') && after.place ? `地點：${after.place}` : '',
          ]),
          reason: '和上次看到的不同',
          signals: [after],
          when: after.startsAt,
          validUntil: Math.min(after.endsAt ?? Number.MAX_SAFE_INTEGER, now + 2 * DAY),
          standing: false,
        }),
      );
    }
  }
  if (news.length > 3) {
    result.push(
      insight({
        id: `news:${agentSignalKey(news.map((signal) => signal.id))}`,
        kind: 'announcement',
        level: news.some(mine) ? 'soon' : 'fyi',
        title: `${news.length} 則新公告`,
        body: news.slice(0, 3).map((signal) => signal.title).join('、') + ' 等',
        reason: '上次看過之後發布的',
        signals: news,
        href: '/announcements',
        validUntil: now + 2 * DAY,
        standing: false,
      }),
    );
  } else {
    for (const signal of news) {
      const related = mine(signal);
      result.push(
        insight({
          id: `news:${signal.id}`,
          kind: 'announcement',
          level: related ? 'soon' : 'fyi',
          bonus: related ? 4 : 0,
          title: `新公告：${signal.title}`,
          body: join([signal.context, agentPlainText(signal.detail, 80)]),
          reason: related ? '和你修的課有關' : '上次看過之後發布的',
          signals: [signal],
          validUntil: now + 2 * DAY,
          standing: false,
        }),
      );
    }
  }
  return result;
}

function watchInsights(context: AgentInsightContext): AgentInsight[] {
  const { world, now } = context;
  return pendingAgentWatchHits(context.watches ?? [], world, now)
    .slice(0, 12)
    .map(({ watch, signal }) =>
      insight({
        id: `watch:${watch.id}:${signal.id}:${signal.version.slice(0, 8)}`,
        kind: 'watch_hit',
        level: 'soon',
        bonus: 8,
        title: `你要我留意的有消息了：${signal.title}`,
        body: join([signal.context, agentPlainText(signal.detail, 80)]),
        reason: `符合你交代的「${agentPlainText(watch.text, 40)}」`,
        signals: [signal],
        when: signal.startsAt ?? signal.dueAt,
        validUntil: now + 3 * DAY,
        standing: false,
      }),
    );
}

/** Reminders the user asked for, once their time has come. */
function reminderInsights(context: AgentInsightContext): AgentInsight[] {
  const { now } = context;
  return dueAgentReminders(context.reminders ?? [], now)
    .slice(-6)
    .map((reminder) =>
      insight({
        id: agentReminderInsightId(reminder),
        kind: 'reminder',
        level: 'now',
        bonus: 18,
        // Raised after midnight, "準備明天的考試" names the day it meant.
        title: `提醒：${agentReminderTextAt(reminder, now)}`,
        body: join([
          `你請我在${agentWhen(reminder.at, now)} 提醒你`,
          reminder.repeat && `${agentReminderRepeatLabel(reminder.repeat)}重複`,
        ]),
        reason: '你交代的提醒',
        href: null,
        when: reminder.at,
        validUntil: reminder.at + AGENT_REMINDER_LAPSE_MS,
      }),
    );
}

const MISSED_TOLD = 3;

/** One-hour-later sentence that sets the reminder again, or null when its text would not come back unchanged. */
function missedAsk(reminder: AgentReminder, now: number): string | null {
  // A task with a date or a repeat of its own ("12/20 期末報告") is quoted so that it reads back whole.
  if (reminder.text !== AGENT_REMINDER_PLACEHOLDER) return agentReminderSentence('一小時後', agentReminderTextAt(reminder, now), now, { at: now + HOUR });
  const ask = '一小時後提醒我';
  const parsed = parseAgentReminderRequest(ask, now);
  return parsed && parsed.at !== null && parsed.text === reminder.text ? ask : null;
}

/**
 * Reminders whose time passed while nothing could show them. The ids start with 'missed:', which
 * agentReminderIdOfInsight does not map back to a reminder: dismissing the notice completes nothing.
 */
function missedReminderInsights(context: AgentInsightContext): AgentInsight[] {
  const { now } = context;
  const missed = (context.missedReminders ?? []).filter(
    (item) =>
      !!item &&
      typeof item === 'object' &&
      typeof item.id === 'string' &&
      typeof item.text === 'string' &&
      Number.isFinite(item.at) &&
      agentWhen(item.at, now) !== '',
  );
  const result = missed.slice(0, MISSED_TOLD).map((reminder) =>
    insight({
      id: `missed:${reminder.id}`,
      kind: 'reminder',
      level: 'soon',
      bonus: 6,
      // Told a day later, the task says which day it meant: "準備12/8的考試", not "準備明天的考試".
      title: `錯過的提醒：${agentReminderTextAt(reminder, now)}`,
      body: `原定${agentWhen(reminder.at, now)} 提醒你，那時 nuni 沒有開著`,
      reason: '這個提醒到時間時沒能顯示',
      href: null,
      ask: missedAsk(reminder, now),
      when: reminder.at,
      validUntil: now + 2 * DAY,
      standing: false,
    }),
  );
  const rest = missed.slice(MISSED_TOLD);
  if (rest.length) {
    result.push(
      insight({
        // Each reminder is missed only once, so its newest one names this summary. A day-based id would fold
        // a later wave into an earlier summary the user may already have dismissed, and it would never show.
        id: `missed:more:${rest[0].id}`,
        kind: 'reminder',
        level: 'soon',
        bonus: 3,
        title: `還有 ${rest.length} 個提醒也過了時間`,
        body:
          rest
            .slice(0, 3)
            .map((reminder) => quote(agentReminderTextAt(reminder, now)))
            .join('、') + (rest.length > 3 ? `等 ${rest.length} 個` : ''),
        reason: '這些提醒到時間時沒能顯示',
        href: null,
        ask: '我有哪些提醒',
        validUntil: now + 2 * DAY,
        standing: false,
      }),
    );
  }
  return result;
}

function isoWeek(now: number): string {
  // Monday-based week of the Taipei calendar.
  const day = new Date(agentDayStart(now) + 8 * HOUR);
  const weekday = day.getUTCDay() || 7;
  const monday = new Date(day.getTime() - (weekday - 1) * DAY);
  return monday.toISOString().slice(0, 10);
}

function personalInsights(context: AgentInsightContext): AgentInsight[] {
  const { world, now } = context;
  const result: AgentInsight[] = [];
  const part = agentDayPart(now);
  const dayStart = agentDayStart(now);
  const goals = (context.memories ?? [])
    .filter((memory) => memory.kind === 'goal' && now - memory.updatedAt >= 3 * DAY)
    .sort((a, b) => a.createdAt - b.createdAt || agentCompareCodeUnits(a.id, b.id));
  const weekday = new Date(dayStart + 8 * HOUR).getUTCDay();
  if (goals.length && (weekday === 1 || weekday === 4) && (part === 'morning' || part === 'noon' || part === 'afternoon')) {
    const week = isoWeek(now);
    const index = Math.floor(Date.parse(`${week}T00:00:00Z`) / (7 * DAY)) % goals.length;
    const goal = goals[index];
    // A learned goal was inferred, not stated: never put words in the user's mouth.
    const told = goal.source === 'told';
    const free = readAgentNow(world, now).freeWindows.some((window) => window.endsAt - window.startsAt >= HOUR);
    result.push(
      insight({
        id: `goal:${goal.id}:${week}`,
        kind: 'goal_checkin',
        level: 'fyi',
        bonus: 2,
        title: `這週要推進${quote(goal.text)}嗎？`,
        body: free
          ? '你今天還有超過一小時的空檔，可以排一段時間給它。'
          : `${told ? '你說過這是你的目標' : '我記下這可能是你的目標'}；需要的話我可以幫你找時間。`,
        reason: told ? '你讓我記住的目標' : '我記下的目標，可在記憶裡修改',
        href: null,
        ask: `幫我在這週找時間：${goal.text}`,
        validUntil: dayStart + DAY,
      }),
    );
  }
  const routine = agentRoutinesDueNow(context.activity ?? [], now)[0];
  if (routine && part !== 'night') {
    const label = agentActivityAreaLabel(routine.area);
    const title: Partial<Record<typeof routine.area, string>> = {
      food: '要看看今天吃什麼嗎？',
      transit: '要查公車到站時間嗎？',
      library: '要開圖書館嗎？',
      timetable: '要看一下課表嗎？',
      coursework: '要看一下課程和作業嗎？',
      announcements: '要看看有沒有新公告嗎？',
      dormitory: '要看一下宿舍事項嗎？',
      events: '要看看最近的活動嗎？',
    };
    result.push(
      insight({
        id: `routine:${routine.area}:${agentTaipeiDay(now)}`,
        kind: 'routine',
        level: 'fyi',
        bonus: -8,
        title: title[routine.area] ?? `要開${label}嗎？`,
        // Visits are matched within a window of about 45 minutes, so "this exact time" would overstate it.
        body: `你最近有 ${routine.days} 天在這個時段打開${label}。`,
        reason: '依你在這台裝置上的使用習慣',
        href: routine.href,
        validUntil: now + HOUR,
      }),
    );
  }
  return result;
}

/** Everything worth telling the user right now, most important first. */
export function noticeAgentInsights(context: AgentInsightContext): AgentInsight[] {
  if (!Number.isFinite(context.now)) return [];
  const all = [
    ...scheduleInsights(context),
    ...deadlineInsights(context),
    ...dayInsights(context),
    ...liveInsights(context),
    ...errandInsights(context),
    ...changeInsights(context),
    ...watchInsights(context),
    ...reminderInsights(context),
    ...missedReminderInsights(context),
    ...personalInsights(context),
  ].filter((item) => item.title && item.validUntil > context.now);
  const byId = new Map<string, AgentInsight>();
  for (const item of all) {
    const existing = byId.get(item.id);
    if (!existing || item.score > existing.score) byId.set(item.id, item);
  }
  return rankAgentInsights([...byId.values()]);
}

export function rankAgentInsights<T extends Pick<AgentInsight, 'score' | 'when' | 'id'>>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      b.score - a.score ||
      (a.when ?? Number.MAX_SAFE_INTEGER) - (b.when ?? Number.MAX_SAFE_INTEGER) ||
      // Code units, not localeCompare: the web and native runtimes ship different collation data, and the
      // order decides which records survive the cap.
      agentCompareCodeUnits(a.id, b.id),
  );
}

// ---------------------------------------------------------------------------
// The insight log: what was raised, what the user did with it.
// ---------------------------------------------------------------------------

/**
 * new: not looked at yet. seen: looked at, still true. snoozed: hidden until a time.
 * dismissed: acknowledged at this stage. muted: never raise this topic again.
 * resolved: no longer true. expired: its time passed.
 */
export type AgentInsightState = 'new' | 'seen' | 'snoozed' | 'dismissed' | 'muted' | 'resolved' | 'expired';

export type AgentInsightRecord = AgentInsight & {
  state: AgentInsightState;
  firstAt: number;
  raisedAt: number;
  snoozedUntil: number | null;
  closedAt: number | null;
};

/** Cap on open and closed records. Muted records are kept apart under AGENT_INSIGHT_MUTED_MAX. */
export const AGENT_INSIGHT_LOG_MAX = 160;
/**
 * Muted records are tiny and must outlive the main cap for their whole mute period, so they get their own
 * budget instead of competing with live records. The log holds at most LOG_MAX + MUTED_MAX records.
 */
export const AGENT_INSIGHT_MUTED_MAX = 40;
const LEVEL_RANK: Record<AgentInsightLevel, number> = { fyi: 0, soon: 1, now: 2 };
const HISTORY_MS = 3 * DAY;
const MUTE_MS = 45 * DAY;
const SNOOZE_MAX_MS = 7 * DAY;

export function isAgentInsightActive(record: AgentInsightRecord, now: number): boolean {
  if (record.validUntil <= now) return false;
  return record.state === 'new' || record.state === 'seen' || (record.state === 'snoozed' && (record.snoozedUntil ?? 0) <= now);
}

/**
 * Merge freshly derived insights into the log.
 * Returns the new log and the insights that were raised (new or escalated) by this pass.
 */
export function reconcileAgentInsights(
  log: readonly AgentInsightRecord[],
  derived: readonly AgentInsight[],
  now: number,
): { log: AgentInsightRecord[]; raised: AgentInsightRecord[] } {
  const next = new Map<string, AgentInsightRecord>();
  const raised: AgentInsightRecord[] = [];
  const fresh = new Map(derived.map((item) => [item.id, item]));
  for (const record of log) {
    const item = fresh.get(record.id);
    if (!item) {
      if (record.state === 'muted') {
        if (now - (record.closedAt ?? record.raisedAt) < MUTE_MS) next.set(record.id, record);
        continue;
      }
      const open = record.state === 'new' || record.state === 'seen' || record.state === 'snoozed';
      if (open && record.standing) next.set(record.id, { ...record, state: 'resolved', closedAt: now });
      else if (open && record.validUntil <= now) next.set(record.id, { ...record, state: 'expired', closedAt: now });
      else if (open) next.set(record.id, record);
      else if (now - (record.closedAt ?? record.raisedAt) < HISTORY_MS) next.set(record.id, record);
      continue;
    }
    fresh.delete(record.id);
    if (record.state === 'muted') {
      // Still derived: restart the 45-day forget clock so a long-running muted topic is not forgotten after one quiet pass.
      next.set(record.id, { ...record, ...item, state: 'muted', closedAt: now });
      continue;
    }
    const escalated = item.stage > record.stage;
    const reopened = record.state === 'resolved' || record.state === 'expired';
    const wake = record.state === 'snoozed' && ((record.snoozedUntil ?? 0) <= now || (escalated && item.level === 'now'));
    const again = (record.state === 'dismissed' || record.state === 'seen') && escalated;
    // Unopened but newly urgent (fyi -> soon -> now): the user must still be told. A higher stage is required too,
    // so a level that wobbles down and back up is not raised twice; a stage step within one level stays quiet.
    const louder = record.state === 'new' && escalated && LEVEL_RANK[item.level] > LEVEL_RANK[record.level];
    if (reopened || wake || again || louder) {
      const updated: AgentInsightRecord = {
        ...record,
        ...item,
        state: 'new',
        raisedAt: now,
        snoozedUntil: null,
        closedAt: null,
      };
      next.set(record.id, updated);
      raised.push(updated);
    } else {
      // Keep the acknowledged stage so the same step is not raised twice.
      next.set(record.id, { ...record, ...item, stage: Math.max(record.stage, item.stage), state: record.state });
    }
  }
  for (const item of fresh.values()) {
    const record: AgentInsightRecord = { ...item, state: 'new', firstAt: now, raisedAt: now, snoozedUntil: null, closedAt: null };
    next.set(record.id, record);
    raised.push(record);
  }
  const ordered = [...next.values()].sort((a, b) => b.raisedAt - a.raisedAt || agentCompareCodeUnits(a.id, b.id));
  // Open records are ordered by importance (not recency) so that, past the cap, the same ones are kept on every pass.
  const open = rankAgentInsights(
    ordered.filter((record) => record.state === 'new' || record.state === 'seen' || record.state === 'snoozed'),
  );
  const muted = ordered
    .filter((record) => record.state === 'muted')
    .sort((a, b) => (b.closedAt ?? b.raisedAt) - (a.closedAt ?? a.raisedAt) || agentCompareCodeUnits(a.id, b.id))
    .slice(0, AGENT_INSIGHT_MUTED_MAX);
  const closed = ordered.filter(
    (record) => record.state === 'dismissed' || record.state === 'resolved' || record.state === 'expired',
  );
  const kept = [...[...open, ...closed].slice(0, AGENT_INSIGHT_LOG_MAX), ...muted];
  const keptSet = new Set(kept);
  return {
    log: kept,
    // Only report what the log remembers; anything cut by the cap would otherwise be raised again next pass.
    raised: rankAgentInsights(raised.filter((record) => keptSet.has(record))),
  };
}

export type AgentInsightAction =
  | { type: 'seen'; ids?: readonly string[] }
  | { type: 'dismiss'; id: string }
  | { type: 'snooze'; id: string; until: number }
  | { type: 'mute'; id: string }
  | { type: 'restore'; id: string };

export function applyAgentInsightAction(
  log: readonly AgentInsightRecord[],
  action: AgentInsightAction,
  now: number,
): AgentInsightRecord[] {
  return log.map((record) => {
    if (action.type === 'seen') {
      if (record.state !== 'new' || (action.ids && !action.ids.includes(record.id))) return record;
      return { ...record, state: 'seen' };
    }
    if (record.id !== action.id) return record;
    // Muting is the user's strongest choice; only an explicit restore may undo it.
    if (record.state === 'muted' && action.type !== 'restore') return record;
    if (action.type === 'dismiss') return { ...record, state: 'dismissed', closedAt: now, snoozedUntil: null };
    if (action.type === 'mute') return { ...record, state: 'muted', closedAt: now, snoozedUntil: null };
    if (action.type === 'snooze')
      // A non-finite time would hide the record forever, which is muting under another name.
      // An absurdly distant time is held to SNOOZE_MAX_MS for the same reason.
      return Number.isFinite(action.until) && action.until > now
        ? {
            ...record,
            state: 'snoozed',
            snoozedUntil: Math.trunc(Math.min(action.until, now + SNOOZE_MAX_MS)),
            closedAt: null,
          }
        : record;
    if (record.validUntil > now) return { ...record, state: 'seen', closedAt: null, snoozedUntil: null };
    // Restore must always lift a mute, or the user taps it and the topic stays silenced for 45 more days.
    // Its time has passed, so it becomes plain history and the topic is raised normally if it comes back.
    return record.state === 'muted' ? { ...record, state: 'expired', closedAt: now, snoozedUntil: null } : record;
  });
}

/** Insights to show now, most important first. */
export function activeAgentInsights(log: readonly AgentInsightRecord[], now: number): AgentInsightRecord[] {
  return rankAgentInsights(log.filter((record) => isAgentInsightActive(record, now)));
}

/** Recently closed insights, newest first, for the activity view. */
export function recentAgentInsights(log: readonly AgentInsightRecord[], now: number, limit = 20): AgentInsightRecord[] {
  return log
    .filter((record) => !isAgentInsightActive(record, now) && record.state !== 'muted' && record.state !== 'snoozed')
    .sort((a, b) => (b.closedAt ?? b.raisedAt) - (a.closedAt ?? a.raisedAt) || agentCompareCodeUnits(a.id, b.id))
    .slice(0, limit);
}
