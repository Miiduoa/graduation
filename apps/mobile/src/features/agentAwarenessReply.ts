import { randomUUID } from 'expo-crypto';
import { parseAgentAwarenessIntent, agentMemoryCommandFromIntent, formatAgentAwarenessBriefing,
  formatAgentMemories } from '@campus/shared/src/agentAwarenessIntent';
import { nativeAgentAwarenessError, type NativeAgentAwarenessClient } from '../services/agentAwareness';

/** This path is grounded in a fresh server snapshot and never calls the local or cloud model. */
export async function answerAgentAwarenessQuestion(question: string, client: NativeAgentAwarenessClient | undefined,
  active: () => boolean, signal?: AbortSignal): Promise<{ content: string; tool: 'agent-awareness'; hasActions: false } | null> {
  const intent = parseAgentAwarenessIntent(question);
  if (!intent) return null;
  const reply = (content: string) => ({ content, tool: 'agent-awareness' as const, hasActions: false as const });
  const current = () => active() && !signal?.aborted;
  if (!current()) return null;
  if (!client) return reply('請先登入 nuni 平台帳號並選擇校園，再使用持續留意與跨裝置記憶。');
  let writing = false;
  try {
    const snapshot = await client.read(signal);
    if (!current()) return null;
    if (intent.kind === 'briefing') return reply(formatAgentAwarenessBriefing(snapshot));
    if (intent.kind === 'memories') return reply(formatAgentMemories(snapshot));
    const result = agentMemoryCommandFromIntent(intent, snapshot, `mem_${randomUUID()}`);
    if (result.status !== 'command') return reply({ read_only: '請重新輸入要查詢的記憶。',
      unchanged: '這筆內容已經保存，沒有重複新增。', not_found: '找不到完全相同的記憶，請先查看已保存內容。',
      ambiguous: '有多筆內容相同的記憶，請到設定逐筆選擇要修改的項目。' }[result.status]);
    if (!current()) return null;
    writing = true;
    await client.mutate(snapshot, result.command, signal);
    if (!current()) return null;
    return reply(result.command.type === 'memory.clear' ? '已清除這個帳號在目前校園保存的全部記憶。'
      : result.command.type === 'memory.delete' ? '已刪除指定的記憶，其他裝置重新讀取後也會同步更新。'
        : '已保存到這個帳號的跨裝置記憶。你可以到設定查看、修改或刪除。');
  } catch (error) {
    if (!current()) return null;
    return reply((writing ? '尚未確認這次記憶變更已完成。' : '') + nativeAgentAwarenessError(error));
  }
}
