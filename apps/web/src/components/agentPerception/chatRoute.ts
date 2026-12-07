import { agentAskDefersToConversation, parseAgentAsk } from '@campus/shared/src/agentAsk';
import { agentMemoriesNamedOnly, type AgentMindMemory } from '@campus/shared/src/agentLearning';
import type { AgentPerceptionValue } from './AgentPerceptionContext';

/** Sentences that tell the assistant to do something on this device, as opposed to asking what it sees. */
const INSTRUCTIONS: ReadonlySet<string> = new Set([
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
 * What this device can do with a chat sentence by itself.
 *
 * - 'instruction': the user is telling the assistant to do something it keeps
 *   on this device (a reminder, a standing watch, something to remember). A
 *   conversation carries it out before any data route can read the sentence as
 *   a question about coursework or the calendar.
 * - 'read': a question it can answer from what it has noticed. A conversation
 *   uses it only when nothing more specific claims the sentence.
 * - null: not for the device; the conversation handles it its usual way.
 *
 * The sentence is read with the device's state: an answer to what it just asked ("明天九點", after
 * "要什麼時候提醒你？") is an instruction too.
 */
export function agentChatRoute(
  perception: Pick<AgentPerceptionValue, 'ready' | 'state'> | null,
  text: string,
  now = Date.now(),
): AgentChatRoute {
  if (!perception?.ready) return null;
  const intent = parseAgentAsk(text, now, perception.state);
  if (!intent) return null;
  // A plain statement about oneself is only "for the device" while learning from conversation is on.
  if (intent.type === 'learned') return perception.state?.settings.learn ? 'instruction' : null;
  return INSTRUCTIONS.has(intent.type) ? 'instruction' : 'read';
}

/**
 * A question this device answers but gives to a conversation first: finding time, or ordering work.
 * A conversation that cannot take it (no cloud answer allowed) answers it here instead.
 */
export function agentChatDefersToConversation(
  perception: Pick<AgentPerceptionValue, 'ready' | 'state'> | null,
  text: string,
  now = Date.now(),
): boolean {
  if (agentChatRoute(perception, text, now) !== 'read') return false;
  const intent = parseAgentAsk(text, now, perception?.state);
  return intent !== null && agentAskDefersToConversation(intent);
}

/**
 * The notes on this device that a "忘記：…" sentence answered by the account also names. The account
 * deletes only the memory whose whole text was said, so the device is as careful beside it: `forget` is
 * the note that says exactly that, or the only one that holds the words. Several that merely hold them
 * are `unsure`, and none of them is to be forgotten. Both empty when the sentence is not such an
 * instruction or nothing matches.
 */
export function agentChatForgetTargets(
  perception: Pick<AgentPerceptionValue, 'ready' | 'state'> | null,
  text: string,
  now = Date.now(),
): { forget: AgentMindMemory[]; unsure: AgentMindMemory[] } {
  const none = { forget: [], unsure: [] };
  const memories = perception?.state?.memories;
  if (!memories?.length || agentChatRoute(perception, text, now) !== 'instruction') return none;
  const intent = parseAgentAsk(text, now, perception?.state);
  if (intent?.type !== 'forget') return none;
  const found = agentMemoriesNamedOnly(memories, intent.query);
  return { forget: found.named, unsure: found.unsure };
}
