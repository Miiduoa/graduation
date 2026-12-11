import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import {
  attendAgentMind,
  createAgentMind,
  nextAgentMindPassAt,
  pauseAgentMind,
  pickAgentNudge,
  remindInAgentMind,
  updateAgentMindSettings,
  type AgentMindSettings,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { agentSignal, buildAgentWorld, type AgentSignal, type AgentWorld } from '@campus/shared/src/agentPerception';
import { agentReminderInsightId } from '@campus/shared/src/agentReminders';
import {
  AGENT_NOTIFICATION_PREFIX,
  AGENT_NOTIFICATION_TITLE,
  AGENT_PLAN_HORIZON_MS,
  AGENT_PLAN_MAX_PASSES,
  agentPlanCandidateInstants,
  isAgentNotificationData,
  planAgentNotifications,
  type AgentPlanItem,
} from '../services/agentPerception/notificationPlan';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Monday 2026-03-02 07:00 in Taipei. */
const NOW = Date.parse('2026-03-02T07:00:00+08:00');
const at = (text: string) => Date.parse(`${text}+08:00`);
const SCHOOL = 'pu';
const SCOPE = JSON.stringify({ owner: 'firebase:U1', schoolId: SCHOOL });

function classSignal(key: string, title: string, start: string, end: string): AgentSignal {
  return agentSignal({ domain: 'class', key, kind: 'class', title, place: '理學院 101', startsAt: at(start), endsAt: at(end), state: 'open' })!;
}

function workSignal(key: string, title: string, due: string): AgentSignal {
  return agentSignal({ domain: 'coursework', key, kind: 'assignment', title, dueAt: at(due), state: 'open', href: '/classroom' })!;
}

function worldOf(signals: AgentSignal[], now = NOW): AgentWorld {
  return buildAgentWorld({
    schoolId: SCHOOL,
    now,
    parts: [
      { domain: 'class', status: 'ready', checkedAt: now, signals: signals.filter((signal) => signal.domain === 'class') },
      { domain: 'coursework', status: 'ready', checkedAt: now, signals: signals.filter((signal) => signal.domain === 'coursework') },
    ],
  });
}

const CLASSES = [
  classSignal('calc-mon', '微積分', '2026-03-02T09:10:00', '2026-03-02T11:00:00'),
  classSignal('phys-mon', '普通物理', '2026-03-02T13:10:00', '2026-03-02T15:00:00'),
  classSignal('eng-tue', '英文', '2026-03-03T08:10:00', '2026-03-03T10:00:00'),
  classSignal('early-tue', '晨間實驗', '2026-03-03T07:00:00', '2026-03-03T07:50:00'),
];
const WORK = [workSignal('hw1', '作業一', '2026-03-02T14:00:00'), workSignal('hw2', '期中報告', '2026-03-03T12:00:00')];

/** A mind as the host leaves it after the pass at NOW: system notifications on, the world read. */
function mindAfterPass(world: AgentWorld, patch: Partial<AgentMindSettings> = {}, edit?: (state: AgentMindState) => AgentMindState): AgentMindState {
  let state = createAgentMind(SCHOOL, NOW - HOUR);
  state = updateAgentMindSettings(state, { systemNotify: true, leadMinutes: 20, ...patch }, NOW - HOUR);
  if (edit) state = edit(state);
  return attendAgentMind(state, { world, now: NOW, foreground: true }).state;
}

function remind(state: AgentMindState, text: string, when: number, repeat: 'daily' | null = null): AgentMindState {
  return remindInAgentMind(state, { text, at: when, repeat }, NOW - HOUR).state;
}

/**
 * The reference: the engine stepped at every pass the app itself would make (nextAgentMindPassAt),
 * announcing at each one what that pass raised, as the plan promises to reproduce.
 */
function densePlan(state: AgentMindState, world: AgentWorld, exclude: ReadonlySet<string> = new Set()): Array<[string, number]> {
  const result: Array<[string, number]> = [];
  let sim = state;
  let t = NOW;
  for (;;) {
    t = nextAgentMindPassAt(sim, t);
    if (t > NOW + AGENT_PLAN_HORIZON_MS) break;
    const pass = attendAgentMind(sim, { world, now: t, foreground: false });
    sim = pass.state;
    const ids = new Set(pass.raised.filter((record) => !exclude.has(record.kind)).map((record) => record.id));
    if (!ids.size) continue;
    const pick = pickAgentNudge({ ...sim, insights: sim.insights.filter((record: AgentInsightRecord) => ids.has(record.id)) }, t, 'system');
    if (pick) result.push([pick.id, t]);
  }
  return result;
}

function sparse(state: AgentMindState, world: AgentWorld, exclude: ReadonlySet<string> = new Set()): AgentPlanItem[] {
  return planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, excludeKinds: exclude, budget: 1000 }).filter(
    (item) => item.fireAt <= NOW + AGENT_PLAN_HORIZON_MS,
  );
}

function expectSameAsDense(state: AgentMindState, world: AgentWorld, exclude: ReadonlySet<string> = new Set()) {
  const dense = densePlan(state, world, exclude);
  const plan = sparse(state, world, exclude);
  expect(plan.map((item) => item.insightId)).toEqual(dense.map(([id]) => id));
  plan.forEach((item, index) => expect(Math.abs(item.fireAt - dense[index][1])).toBeLessThanOrEqual(MINUTE));
  return plan;
}

const firesOf = (plan: AgentPlanItem[]) => plan.map((item) => [item.insightId, new Date(item.fireAt).toISOString()]);

describe('planAgentNotifications', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  test('sparse equals dense: classes and deadlines', () => {
    const world = worldOf([...CLASSES, ...WORK]);
    const plan = expectSameAsDense(mindAfterPass(world), world);
    expect(firesOf(plan)).toEqual([
      ['class:class:calc-mon', new Date(at('2026-03-02T08:50:00')).toISOString()],
      ['deadline:coursework:hw1', new Date(at('2026-03-02T11:00:00')).toISOString()],
      ['class:class:phys-mon', new Date(at('2026-03-02T12:50:00')).toISOString()],
      // 06:40 is inside the quiet window (22:30–07:30): the early lab is not announced.
      ['class:class:eng-tue', new Date(at('2026-03-03T07:50:00')).toISOString()],
      ['deadline:coursework:hw2', new Date(at('2026-03-03T09:00:00')).toISOString()],
    ]);
  });

  test('sparse equals dense: reminders, also inside quiet hours', () => {
    const world = worldOf(CLASSES);
    const state = mindAfterPass(world, {}, (s) =>
      remind(remind(remind(s, '倒垃圾', at('2026-03-02T23:15:00')), '吃藥', at('2026-03-02T08:00:00'), 'daily'), '繳費', at('2026-03-02T18:00:00')),
    );
    const plan = expectSameAsDense(state, world);
    const reminders = plan.filter((item) => item.kind === 'reminder');
    expect(reminders.map((item) => new Date(item.fireAt).toISOString())).toEqual(
      [at('2026-03-02T08:00:00'), at('2026-03-02T18:00:00'), at('2026-03-02T23:15:00'), at('2026-03-03T08:00:00')].map((value) =>
        new Date(value).toISOString(),
      ),
    );
    // The 23:15 one is inside quiet hours and still planned: an alarm the person set.
    expect(reminders[2].body).toContain('倒垃圾');
  });

  test('sparse equals dense: a pause holds back everything but reminders', () => {
    const world = worldOf([...CLASSES, ...WORK]);
    const state = mindAfterPass(world, {}, (s) =>
      pauseAgentMind(remind(s, '打電話', at('2026-03-02T09:30:00')), at('2026-03-02T12:00:00'), NOW - HOUR),
    );
    const plan = expectSameAsDense(state, world);
    const times = plan.map((item) => item.fireAt);
    expect(times).not.toContain(at('2026-03-02T08:50:00'));
    expect(times).not.toContain(at('2026-03-02T11:00:00'));
    expect(plan.find((item) => item.kind === 'reminder')?.fireAt).toBe(at('2026-03-02T09:30:00'));
    expect(times).toContain(at('2026-03-02T12:50:00'));
  });

  test('sparse equals dense: muted kinds and a moved quiet window', () => {
    const world = worldOf([...CLASSES, ...WORK]);
    const state = mindAfterPass(world, { mutedKinds: ['deadline'], quiet: { enabled: true, start: '12:00', end: '13:00' } });
    const plan = expectSameAsDense(state, world);
    expect(plan.some((item) => item.kind === 'deadline')).toBe(false);
    // 12:50 is now quiet; the early lab at 06:40 no longer is.
    expect(plan.map((item) => item.insightId)).toEqual(['class:class:calc-mon', 'class:class:early-tue', 'class:class:eng-tue']);
  });

  test('a pass announces only what it raised: an older unread reminder does not hide a class', () => {
    const world = worldOf(CLASSES);
    // Due at 06:50 and raised by the pass at NOW; still unread.
    const state = mindAfterPass(world, {}, (s) => remind(s, '帶傘', at('2026-03-02T06:50:00')));
    const raised = state.insights.find((record) => record.kind === 'reminder');
    expect(raised?.state).toBe('new');
    const plan = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8 });
    expect(plan[0].insightId).toBe('class:class:calc-mon');
    expect(plan.some((item) => item.insightId === raised?.id)).toBe(false);
  });

  test('off, system notifications off, or no room: nothing', () => {
    const world = worldOf([...CLASSES, ...WORK]);
    const base = mindAfterPass(world);
    expect(planAgentNotifications({ state: base, world, now: NOW, scopeKey: SCOPE, budget: 8 }).length).toBeGreaterThan(0);
    const silent = updateAgentMindSettings(base, { systemNotify: false }, NOW);
    expect(planAgentNotifications({ state: silent, world, now: NOW, scopeKey: SCOPE, budget: 8 })).toEqual([]);
    const off = updateAgentMindSettings(base, { enabled: false }, NOW);
    expect(planAgentNotifications({ state: off, world, now: NOW, scopeKey: SCOPE, budget: 8 })).toEqual([]);
    expect(planAgentNotifications({ state: base, world, now: NOW, scopeKey: SCOPE, budget: 0 })).toEqual([]);
  });

  test('the budget keeps the earliest', () => {
    const world = worldOf([...CLASSES, ...WORK]);
    const state = mindAfterPass(world);
    const all = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 100 });
    const two = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 2 });
    expect(two).toEqual(all.slice(0, 2));
  });

  test('two reminders set for the same minute within the horizon each get a notification', () => {
    const world = worldOf([]);
    const nine = at('2026-03-02T09:00:00');
    const state = mindAfterPass(world, {}, (s) => remind(remind(s, '交報告', nine), '買午餐', nine));
    const ids = state.reminders.map((reminder) => agentReminderInsightId(reminder));
    const plan = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8 });
    const reminders = plan.filter((item) => item.kind === 'reminder');
    expect(reminders.map((item) => item.insightId).sort()).toEqual([...ids].sort());
    expect(reminders.every((item) => item.fireAt === nine)).toBe(true);
    expect(reminders.map((item) => item.body.split('\n')[0]).sort()).toEqual(['提醒：交報告', '提醒：買午餐'].sort());
    // The budget and the exclusion list still hold.
    expect(planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 1 })).toHaveLength(1);
    expect(
      planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8, excludeKinds: new Set(['reminder']) }).filter(
        (item) => item.kind === 'reminder',
      ),
    ).toEqual([]);
  });

  test('excluded kinds are left to the feature that already alarms for them; others at the same pass still go', () => {
    const lab = classSignal('lab', '實驗課', '2026-03-02T14:20:00', '2026-03-02T16:00:00');
    // The lab's 14:00 lead and the report's three-hour step fall on the same pass.
    const report = workSignal('rep', '實驗報告', '2026-03-02T17:00:00');
    const world = worldOf([lab, report]);
    const state = mindAfterPass(world);
    const exclude = new Set(['class_soon', 'timer']);
    const plan = expectSameAsDense(state, world, exclude);
    expect(plan.some((item) => item.kind === 'class_soon')).toBe(false);
    expect(plan.map((item) => [item.insightId, item.fireAt])).toContainEqual(['deadline:coursework:rep', at('2026-03-02T14:00:00')]);
    // Without exclusions the class wins that pass.
    const all = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8 });
    expect(all.find((item) => item.fireAt === at('2026-03-02T14:00:00'))?.kind).toBe('class_soon');
  });

  test('reminders beyond the 36-hour horizon are planned up to a week ahead, each at its own time', () => {
    const world = worldOf([]);
    const state = mindAfterPass(world, {}, (s) =>
      remind(remind(s, '回診', at('2026-03-06T10:00:00')), '續借', at('2026-03-12T10:00:00')),
    );
    const plan = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8 });
    expect(plan.map((item) => item.fireAt)).toEqual([at('2026-03-06T10:00:00')]);
    const reminder = state.reminders.find((item) => item.text === '回診')!;
    expect(plan[0].insightId).toBe(agentReminderInsightId(reminder));
  });

  test('copy, link and identifiers come from the engine and are stable; a changed text gets a new identifier', () => {
    const world = worldOf([...CLASSES, ...WORK]);
    const state = mindAfterPass(world);
    const first = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8 });
    const again = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8 });
    expect(again).toEqual(first);
    expect(first.every((item) => item.identifier.startsWith(AGENT_NOTIFICATION_PREFIX) && item.title === AGENT_NOTIFICATION_TITLE)).toBe(true);
    expect(new Set(first.map((item) => item.identifier)).size).toBe(first.length);
    const calc = first.find((item) => item.insightId === 'class:class:calc-mon')!;
    expect(calc.body.startsWith('快上課了：微積分')).toBe(true);
    const deadline = first.find((item) => item.kind === 'deadline')!;
    expect(deadline.href).toBe('/classroom');

    const renamed = worldOf([classSignal('calc-mon', '微積分（一）', '2026-03-02T09:10:00', '2026-03-02T11:00:00'), ...CLASSES.slice(1), ...WORK]);
    const changed = planAgentNotifications({ state: mindAfterPass(renamed), world: renamed, now: NOW, scopeKey: SCOPE, budget: 8 });
    const calcAgain = changed.find((item) => item.insightId === 'class:class:calc-mon')!;
    expect(calcAgain.fireAt).toBe(calc.fireAt);
    expect(calcAgain.identifier).not.toBe(calc.identifier);
    // Another owner never shares an identifier.
    const other = planAgentNotifications({ state, world, now: NOW, scopeKey: JSON.stringify({ owner: 'nuni:A', schoolId: SCHOOL }), budget: 8 });
    expect(other.map((item) => item.identifier)).not.toContain(calc.identifier);
  });

  test('nothing simulated is saved or handed back', () => {
    const world = worldOf([...CLASSES, ...WORK]);
    const state = mindAfterPass(world, {}, (s) => remind(s, '繳費', at('2026-03-02T18:00:00')));
    const before = JSON.stringify(state);
    const plan = planAgentNotifications({ state, world, now: NOW, scopeKey: SCOPE, budget: 8 });
    expect(plan.length).toBeGreaterThan(0);
    expect(JSON.stringify(state)).toBe(before);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(Object.keys(plan[0]).sort()).toEqual(['body', 'fireAt', 'href', 'identifier', 'insightId', 'kind', 'level', 'title']);
  });

  test('candidate instants stay inside (now, now + 36 h] and within the pass cap', () => {
    const many = Array.from({ length: 300 }, (_, index) =>
      agentSignal({ domain: 'coursework', key: `w${index}`, kind: 'assignment', title: `作業 ${index}`, dueAt: NOW + 2 * HOUR + index * 7 * MINUTE, state: 'open' })!,
    );
    const world = worldOf(many);
    const instants = agentPlanCandidateInstants(createAgentMind(SCHOOL, NOW), world, NOW);
    expect(instants.length).toBeLessThanOrEqual(AGENT_PLAN_MAX_PASSES);
    expect(instants.every((value) => value > NOW && value <= NOW + AGENT_PLAN_HORIZON_MS)).toBe(true);
    expect([...instants].sort((a, b) => a - b)).toEqual(instants);
  });

  test('isAgentNotificationData accepts only our payload', () => {
    expect(isAgentNotificationData({ category: 'agent_perception_v1', scope: SCOPE, insightId: 'x', href: null })).toBe(true);
    expect(isAgentNotificationData({ category: 'personal_class_occurrence', scope: SCOPE, insightId: 'x' })).toBe(false);
    expect(isAgentNotificationData({ type: 'grade' })).toBe(false);
    expect(isAgentNotificationData(null)).toBe(false);
    expect(isAgentNotificationData('agent_perception_v1')).toBe(false);
  });
});
