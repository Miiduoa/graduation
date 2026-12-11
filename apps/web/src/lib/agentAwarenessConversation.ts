import { parseAgentAwarenessIntent, agentMemoryCommandFromIntent,
  formatAgentAwarenessBriefing, formatAgentMemories } from '@campus/shared/src/agentAwarenessIntent';
import type { AgentAwarenessCommand, AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { NuniError } from '@campus/shared/src/nuni';
import { announceAgentAwarenessChange, readAgentAwareness, refreshAgentAwarenessSources,
  type AgentAwarenessScope } from './agentAwarenessClient';
import { writeAgentAwarenessWithReadback } from './agentAwarenessWriteReadback';

/** A later revision may include other edits, so it cannot acknowledge this original CAS write. */
function confirmsMemoryChange(previous: AgentAwarenessSnapshot, current: AgentAwarenessSnapshot,
  command: AgentAwarenessCommand): boolean {
  if (current.accountId !== previous.accountId || current.schoolId !== previous.schoolId ||
    current.revision !== previous.revision + 1) return false;
  switch (command.type) {
    case 'memory.upsert': return current.memories.some(memory => memory.id === command.memory.id &&
      memory.kind === command.memory.kind && memory.text === command.memory.text && memory.expiresAt === command.memory.expiresAt);
    case 'memory.delete': return current.memories.every(memory => memory.id !== command.id);
    case 'memory.clear': return current.memories.length === 0;
    case 'preferences.update':
    case 'notification.read':
    case 'notification.dismiss':
      return false;
    default: {
      const _exhaustive: never = command;
      return _exhaustive;
    }
  }
}

/** Explicit account-memory commands and evidence-only briefs do not require a model. */
export async function answerAgentAwarenessQuestion(question: string, scope: AgentAwarenessScope, signal: AbortSignal): Promise<string | null> {
  const intent = parseAgentAwarenessIntent(question);
  if (!intent) return null;
  const snapshot = intent.kind === 'briefing' ? await refreshAgentAwarenessSources(scope, signal) : await readAgentAwareness(scope, signal);
  signal.throwIfAborted();
  if (intent.kind === 'briefing') return formatAgentAwarenessBriefing(snapshot);
  if (intent.kind === 'memories') return formatAgentMemories(snapshot);
  const result = agentMemoryCommandFromIntent(intent, snapshot, crypto.randomUUID());
  if (result.status === 'unchanged') return '這筆內容已經保存在你的帳號記憶中。';
  if (result.status === 'not_found') return '找不到全文相同的記憶。請說「你記得我什麼」，再指定要修改或刪除的完整內容。';
  if (result.status === 'ambiguous') return '有多筆內容相同的記憶，請到助理設定選擇要修改或刪除的那一筆。';
  if (result.status !== 'command') return null;
  const outcome = await writeAgentAwarenessWithReadback(scope,
    { schoolId: scope.schoolId, expectedRevision: snapshot.revision, command: result.command }, signal);
  signal.throwIfAborted();
  if (outcome.status === 'unconfirmed') {
    // Rejections and changed sessions stay rejected. Only a lost/invalid response can
    // be reconciled, with one scoped read and never another mutation or source refresh.
    if (outcome.writeError instanceof NuniError && outcome.writeError.status >= 400 &&
      outcome.writeError.status < 500) throw outcome.writeError;
    // Exact next revision plus matching memory identity can acknowledge this CAS write.
    // Matching values alone cannot: the helper still reports unconfirmed, and another
    // device may have written the same text.
    if (outcome.latest && confirmsMemoryChange(snapshot, outcome.latest, result.command)) {
      // Fall through to the confirmed acknowledgement below.
    } else if (!outcome.latest) {
      throw outcome.writeError;
    } else {
      // A scoped read helps the user inspect the current contents; it cannot
      // establish that this particular write committed, even if values match.
      return '這次記憶變更的結果尚未確認。\n\n重新讀取的帳號記憶：\n' + formatAgentMemories(outcome.latest);
    }
  }
  announceAgentAwarenessChange(scope);
  if (intent.kind === 'clear-memory') return '已清除這個帳號與校園的全部助理記憶。';
  if (intent.kind === 'forget') return '已從你的帳號記憶中刪除這筆內容。';
  if (intent.kind === 'update-memory') return `已更新帳號記憶：${intent.text}`;
  return `已記住：${intent.text}\n同一帳號在其他裝置也能讀到；你可以隨時說「你記得我什麼」或到助理設定修改、刪除。`;
}
