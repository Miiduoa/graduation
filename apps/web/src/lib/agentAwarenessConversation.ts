import { parseAgentAwarenessIntent, agentMemoryCommandFromIntent,
  formatAgentAwarenessBriefing, formatAgentMemories } from '@campus/shared/src/agentAwarenessIntent';
import { announceAgentAwarenessChange, readAgentAwareness, refreshAgentAwarenessSources,
  type AgentAwarenessScope } from './agentAwarenessClient';
import { writeAgentAwarenessWithReadback } from './agentAwarenessWriteReadback';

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
    // A scoped read helps the user inspect the current contents; it cannot
    // establish that this particular write committed, even if values match.
    if (!outcome.latest) throw outcome.writeError;
    return '這次記憶變更的結果尚未確認。\n\n重新讀取的帳號記憶：\n' + formatAgentMemories(outcome.latest);
  }
  announceAgentAwarenessChange(scope);
  if (intent.kind === 'clear-memory') return '已清除這個帳號與校園的全部助理記憶。';
  if (intent.kind === 'forget') return '已從你的帳號記憶中刪除這筆內容。';
  if (intent.kind === 'update-memory') return `已更新帳號記憶：${intent.text}`;
  return `已記住：${intent.text}\n同一帳號在其他裝置也能讀到；你可以隨時說「你記得我什麼」或到助理設定修改、刪除。`;
}
