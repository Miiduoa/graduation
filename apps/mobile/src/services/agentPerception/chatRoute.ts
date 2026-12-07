import { agentPlainText } from '@campus/shared/src/agentPerception';
import { parseAgentAsk } from '@campus/shared/src/agentAsk';
import { agentMemoriesNamedOnly } from '@campus/shared/src/agentLearning';
import type { AgentMindState } from '@campus/shared/src/agentMind';
import type { AgentDevicePort, AgentDeviceRoute, AgentPerceptionValue } from './types';

/**
 * Port of apps/web/src/components/agentPerception/chatRoute.ts: what the phone can do with a chat
 * sentence by itself.
 *
 * - 'instruction': the user tells the assistant to do something it keeps on this phone (a reminder,
 *   a standing watch, something to remember). The chat carries it out before any data route can
 *   read the sentence as a question about coursework or the calendar.
 * - 'read': a question it can answer from what it has noticed. The chat uses it only when nothing
 *   more specific claims the sentence, and only when the answer is grounded.
 * - null: not for the phone; the chat handles it its usual way.
 */
export const AGENT_DEVICE_INSTRUCTIONS: ReadonlySet<string> = new Set([
  'pause',
  'resume',
  'watch_add',
  'watch_remove',
  'remind_add',
  'remind_remove',
  'remember',
  'forget',
  'forget_all',
]);

export type AgentChatRoute = 'instruction' | 'read' | null;

/**
 * `ready`: the engine has loaded this identity's mind. `learn`: learning from conversation is on;
 * a plain statement about oneself is only for the phone while it is. `state`: the mind as it is now,
 * so that an answer to what the phone just asked ("明天九點", after "要什麼時候提醒你？") is an
 * instruction too.
 */
export function routeAgentDeviceAsk(
  text: string,
  opts: { ready: boolean; learn: boolean; now?: number; state?: Pick<AgentMindState, 'asked'> | null },
): AgentDeviceRoute {
  if (!opts?.ready || typeof text !== 'string') return null;
  const intent = parseAgentAsk(text, opts.now ?? Date.now(), opts.state);
  if (!intent) return null;
  if (intent.type === 'learned') return opts.learn ? { kind: 'instruction', intent: intent.type } : null;
  return { kind: AGENT_DEVICE_INSTRUCTIONS.has(intent.type) ? 'instruction' : 'read', intent: intent.type };
}

/** Same signature and answers as the web agentChatRoute. */
export function agentChatRoute(
  perception: Pick<AgentPerceptionValue, 'ready' | 'state'> | null,
  text: string,
  now = Date.now(),
): AgentChatRoute {
  const route = routeAgentDeviceAsk(text, {
    ready: !!perception?.ready,
    learn: !!perception?.state?.settings.learn,
    now,
    state: perception?.state,
  });
  return route ? route.kind : null;
}

const MEMORY_LINE_ITEMS = 8;

/** What the phone remembers, as one line for the chat; null when nothing. */
export function agentMemoriesText(perception: Pick<AgentPerceptionValue, 'state'> | null): string | null {
  const memories = perception?.state?.memories ?? [];
  const texts = memories
    .map((memory) => agentPlainText(memory?.text, 60))
    .filter(Boolean)
    .slice(0, MEMORY_LINE_ITEMS);
  if (!texts.length) return null;
  const more = memories.length > texts.length ? `等 ${memories.length} 項` : '';
  return `${texts.join('、')}${more}`;
}

/** The port the chat is given, built from the context value; null where the provider is not mounted. */
export function agentDevicePort(perception: AgentPerceptionValue | null): AgentDevicePort | null {
  if (!perception) return null;
  const learn = () => !!perception.state?.settings.learn;
  return {
    ready: perception.ready,
    enabled: perception.enabled,
    learn: learn(),
    route: (text) => routeAgentDeviceAsk(text, { ready: perception.ready, learn: learn(), state: perception.state }),
    grounded: (text) => perception.grounded(text),
    ask: (text) => perception.ask(text),
    heard: (text) => perception.heard(text),
    memoriesText: () => agentMemoriesText(perception),
    forgetAll: () => {
      if (!perception.ready || !perception.state?.memories.length) return false;
      perception.forget('all');
      return true;
    },
    forgetMatching: (text) => {
      const none: { forgot: string[]; unsure: string[] } = { forgot: [], unsure: [] };
      const memories = perception.state?.memories ?? [];
      if (!perception.ready || !memories.length) return none;
      const intent = parseAgentAsk(text, Date.now(), perception.state);
      if (!intent || intent.type !== 'forget') return none;
      // Same reading as the web's agentChatForgetTargets: one note is named, or none is touched.
      const found = agentMemoriesNamedOnly(memories, intent.query);
      if (found.named.length) perception.forget(found.named.map((memory) => memory.id));
      return { forgot: found.named.map((memory) => memory.text), unsure: found.unsure.map((memory) => memory.text) };
    },
    situation: () => {
      if (!perception.ready || !perception.enabled || !learn()) return null;
      const text = perception.situation();
      return text ? text : null;
    },
  };
}
