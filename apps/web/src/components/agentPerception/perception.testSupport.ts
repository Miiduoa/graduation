import { vi } from 'vitest';
import { agentAskHeard, agentAskIsGrounded, answerAgentAsk, analyzeAgentUtterance, buildAgentSituation, parseAgentAsk } from '@campus/shared/src/agentAsk';
import type { AgentMindMemory } from '@campus/shared/src/agentLearning';
import { activeAgentInsights } from '@campus/shared/src/agentInsights';
import {
  agentCoverageLines,
  attendAgentMind,
  composeAgentBrief,
  createAgentMind,
  forgetInAgentMind,
  rememberInAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { agentSignal, buildAgentWorld, type AgentSignal } from '@campus/shared/src/agentPerception';
import type { AgentPerceptionValue } from './AgentPerceptionContext';

const HOUR = 3_600_000;

/**
 * A mind that has really looked at one class (微積分, in 15 minutes, E201) and
 * one assignment (線性代數作業三, due in 20 hours), built with the engine itself
 * so tests see the same replies a user would.
 */
export function noticedMind(patch: Partial<AgentMindState['settings']> = {}, now = Date.now()): AgentMindState {
  const signals = (list: (AgentSignal | null)[]) => list.filter((signal): signal is AgentSignal => signal !== null);
  const world = buildAgentWorld({
    schoolId: 'pu',
    now,
    parts: [
      {
        domain: 'class',
        status: 'ready',
        checkedAt: now,
        signals: signals([
          agentSignal({ domain: 'class', key: 'c1', kind: 'class', title: '微積分', place: 'E201', state: 'active',
            startsAt: now + 15 * 60_000, endsAt: now + 2 * HOUR }),
        ]),
      },
      {
        domain: 'coursework',
        status: 'ready',
        checkedAt: now,
        signals: signals([
          agentSignal({ domain: 'coursework', key: 'w1', kind: 'assignment', title: '線性代數作業三', context: '線性代數',
            state: 'open', dueAt: now + 20 * HOUR, href: '/courses/la/assignments/3' }),
        ]),
      },
    ],
  });
  const mind = attendAgentMind(createAgentMind('pu', now), { world, now, foreground: true }).state;
  return { ...mind, settings: { ...mind.settings, ...patch } };
}

/**
 * The provider's contract on top of the real engine functions, without storage,
 * timers or network: what a conversation sees through the context.
 */
export function devicePerception(initial: AgentMindState) {
  let state = initial;
  const value = {
    ready: true,
    get state() {
      return state;
    },
    get enabled() {
      return state.settings.enabled;
    },
    now: Date.now(),
    get brief() {
      return composeAgentBrief(state, Date.now());
    },
    get active() {
      return state.settings.enabled ? activeAgentInsights(state.insights, Date.now()) : [];
    },
    get newCount() {
      return this.active.filter((record) => record.state === 'new').length;
    },
    get badgeCount() {
      return this.active.filter((record) => record.state === 'new' && record.level !== 'fyi').length;
    },
    nudge: null,
    get coverage() {
      return state.settings.enabled ? agentCoverageLines(state.world) : [];
    },
    canAnswer: (question: string) => parseAgentAsk(question, Date.now(), state) !== null,
    grounded: (question: string) => {
      const intent = parseAgentAsk(question, Date.now(), state);
      return !!intent && agentAskIsGrounded(state, intent, Date.now());
    },
    heard: vi.fn((sentence: string) => {
      state = agentAskHeard(state, sentence, Date.now());
    }),
    ask: vi.fn(async (question: string) => {
      const intent = parseAgentAsk(question, Date.now(), state);
      if (!intent) return null;
      const result = answerAgentAsk(state, intent, Date.now());
      state = result.state;
      return result.reply;
    }),
    learn: vi.fn((message: string): AgentMindMemory[] => {
      if (!state.settings.learn) return [];
      const saved: AgentMindMemory[] = [];
      for (const candidate of analyzeAgentUtterance(message).candidates.filter((item) => !item.sensitive)) {
        const result = rememberInAgentMind(state, candidate, 'learned', Date.now());
        state = result.state;
        if (result.memory) saved.push(result.memory);
      }
      return saved;
    }),
    forget: vi.fn((ids: readonly string[] | 'all') => {
      state = forgetInAgentMind(state, ids, Date.now());
    }),
    situation: () => buildAgentSituation(state, Date.now()),
    act: vi.fn(),
    open: vi.fn(),
    markSeen: vi.fn(),
    unwatch: vi.fn(),
    cancelReminders: vi.fn(),
    updateSettings: vi.fn(),
    pause: vi.fn(),
    refresh: vi.fn(),
    erase: vi.fn(),
    dismissNudge: vi.fn(),
    notificationPermission: 'default',
    requestSystemNotifications: vi.fn(async () => 'default' as const),
  } satisfies AgentPerceptionValue;
  return { value: value as AgentPerceptionValue, current: () => state, ask: value.ask, heard: value.heard, learn: value.learn, forget: value.forget };
}
