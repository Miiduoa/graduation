import { NuniError } from '@campus/shared/src/nuni';
import {
  parseAgentAwarenessCommand, parseAgentAwarenessMutation, parseAgentAwarenessSnapshot,
  type AgentAwarenessCommand, type AgentAwarenessScope, type AgentAwarenessSnapshot,
} from '@campus/shared/src/agentAwareness';

export type NativeAgentAwarenessAccess = AgentAwarenessScope & {
  context: string;
  isCurrent(): boolean;
  bffRequest(path: string, context: string, input?: Record<string, unknown>, method?: 'PUT',
    query?: Record<string, string>, signal?: AbortSignal): Promise<unknown>;
};
export type NativeAgentAwarenessClient = {
  scope: AgentAwarenessScope;
  read(signal?: AbortSignal): Promise<AgentAwarenessSnapshot>;
  mutate(snapshot: AgentAwarenessSnapshot, command: AgentAwarenessCommand, signal?: AbortSignal): Promise<AgentAwarenessSnapshot>;
};
function acknowledged(snapshot: AgentAwarenessSnapshot, command: AgentAwarenessCommand): boolean {
  switch (command.type) {
    case 'preferences.update': return JSON.stringify(snapshot.preferences) === JSON.stringify(command.preferences);
    case 'memory.upsert': return snapshot.memories.some(memory => memory.id === command.memory.id &&
      memory.kind === command.memory.kind && memory.text === command.memory.text && memory.expiresAt === command.memory.expiresAt);
    case 'memory.delete': return snapshot.memories.every(memory => memory.id !== command.id);
    case 'memory.clear': return snapshot.memories.length === 0;
    case 'notification.read': return snapshot.notifications.some(item => item.id === command.id && item.state === 'read');
    case 'notification.dismiss': return snapshot.notifications.some(item => item.id === command.id && item.state === 'dismissed');
  }
}

/** Credentials stay inside the existing session controller; there is no UID fallback or local durable copy. */
export function createNativeAgentAwarenessClient(access: NativeAgentAwarenessAccess): NativeAgentAwarenessClient {
  const scope = { accountId: access.accountId, schoolId: access.schoolId };
  const check = (signal?: AbortSignal) => {
    if (signal?.aborted) throw new NuniError(499, 'REQUEST_CANCELLED');
    if (!access.context || !access.isCurrent()) throw new NuniError(409, 'SESSION_CHANGED');
  };
  return {
    scope,
    async read(signal) {
      check(signal);
      const raw = await access.bffRequest('agent-awareness', access.context, undefined, undefined,
        { schoolId: scope.schoolId }, signal);
      check(signal);
      return parseAgentAwarenessSnapshot(raw, scope);
    },
    async mutate(snapshot, rawCommand, signal) {
      check(signal);
      const previous = parseAgentAwarenessSnapshot(snapshot, scope);
      const command = parseAgentAwarenessCommand(rawCommand);
      const mutation = parseAgentAwarenessMutation({ schoolId: scope.schoolId, expectedRevision: previous.revision, command });
      const raw = await access.bffRequest('agent-awareness', access.context, mutation, undefined, undefined, signal);
      check(signal);
      const next = parseAgentAwarenessSnapshot(raw, scope);
      if (next.revision !== previous.revision + 1 || !acknowledged(next, command)) throw new NuniError(502, 'INVALID_RESPONSE');
      return next;
    },
  };
}

export function nativeAgentAwarenessError(error: unknown): string {
  const code = (error as { code?: string })?.code;
  if (code === 'AGENT_AWARENESS_REVISION_CONFLICT') return '其他裝置已更新設定或記憶。請重新讀取最新內容，再儲存你的變更。';
  if (code === 'SESSION_CHANGED' || code === 'SESSION_EXPIRED') return '登入狀態已改變，請重新開啟助理設定。';
  if (code === 'INVALID_INPUT') return '請核對記憶內容、提醒頻率與完整的免打擾時間。';
  if (code === 'AGENT_MEMORY_LIMIT') return '已達記憶數量上限，請先整理不再需要的記憶。';
  return '目前無法確認伺服器的最新內容，請重新讀取後再試。';
}
