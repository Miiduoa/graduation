import { parseAgentAsk } from '@campus/shared/src/agentAsk';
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
 */
export function agentChatRoute(
  perception: Pick<AgentPerceptionValue, 'ready' | 'state'> | null,
  text: string,
  now = Date.now(),
): AgentChatRoute {
  if (!perception?.ready) return null;
  const intent = parseAgentAsk(text, now);
  if (!intent) return null;
  // A plain statement about oneself is only "for the device" while learning from conversation is on.
  if (intent.type === 'learned') return perception.state?.settings.learn ? 'instruction' : null;
  return INSTRUCTIONS.has(intent.type) ? 'instruction' : 'read';
}
