'use client';

import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import {
  parseAgentAwarenessMutation,
  parseAgentAwarenessSnapshot,
  type AgentAwarenessMutation,
  type AgentAwarenessSnapshot,
} from '@campus/shared/src/agentAwareness';

export type AgentAwarenessScope = { accountId: string; context: string; schoolId: string };

const ENDPOINT = '/api/nuni/agent-awareness';
const BODY_LIMIT = 6_000_000;
const CHANGE_PREFIX = 'campus.agent-awareness.changed.v1:';
const CHANGE_EVENT = 'campus:agent-awareness-changed';

export function isAgentAwarenessScope(scope: AgentAwarenessScope | null): scope is AgentAwarenessScope {
  return !!scope && /^pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scope.accountId) &&
    /^[A-Za-z0-9_-]{43}$/.test(scope.context) && /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(scope.schoolId);
}

export function agentAwarenessScopeKey(scope: AgentAwarenessScope): string {
  return JSON.stringify([scope.context, scope.accountId, scope.schoolId]);
}

function changeKey(scope: Pick<AgentAwarenessScope, 'accountId' | 'schoolId'>): string {
  return CHANGE_PREFIX + [scope.accountId, scope.schoolId].map(encodeURIComponent).join(':');
}

/** This signal contains no observations, memories or session credential. Every reader rechecks the server. */
export function announceAgentAwarenessChange(scope: AgentAwarenessScope): void {
  const key = changeKey(scope);
  try {
    localStorage.setItem(key, crypto.randomUUID());
  } catch {
    // A confirmed server write remains successful if cross-tab signalling is unavailable.
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { key } }));
}

export function subscribeAgentAwarenessChange(scope: AgentAwarenessScope, changed: () => void): () => void {
  const key = changeKey(scope);
  const onLocal = (event: Event) => {
    if ((event as CustomEvent<{ key?: unknown }>).detail?.key === key) changed();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === key) changed();
  };
  window.addEventListener(CHANGE_EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
  };
}

async function requestAwareness(
  scope: AgentAwarenessScope,
  mutation: AgentAwarenessMutation | undefined,
  signal?: AbortSignal,
  refreshSources = false,
): Promise<AgentAwarenessSnapshot> {
  if (!isAgentAwarenessScope(scope)) throw new NuniError(400, 'INVALID_REQUEST');
  if (signal?.aborted) throw new NuniError(499, 'REQUEST_CANCELLED');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 20_000);
  try {
    const post = mutation !== undefined || refreshSources;
    const response = await fetch(refreshSources ? ENDPOINT + '/refresh' : mutation ? ENDPOINT : ENDPOINT + '?' + new URLSearchParams({ schoolId: scope.schoolId }), {
      method: post ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-Campus-Session': scope.context,
        ...(post ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(post ? { body: JSON.stringify(mutation ?? { schoolId: scope.schoolId }) } : {}),
    });
    const body = await response.text();
    if (body.length > BODY_LIMIT) throw new NuniError(502, 'INVALID_RESPONSE');
    let raw: unknown;
    try {
      raw = JSON.parse(body);
    } catch {
      throw new NuniError(response.ok ? 502 : response.status, 'INVALID_RESPONSE');
    }
    if (!response.ok) {
      const value = nuniRecord(raw);
      const code = typeof value.error === 'string' ? value.error : nuniRecord(value.error).code;
      throw new NuniError(response.status, typeof code === 'string' && /^[A-Z0-9_]{1,100}$/.test(code) ? code : 'REQUEST_FAILED');
    }
    if (controller.signal.aborted) throw new NuniError(499, 'REQUEST_CANCELLED');
    try {
      return parseAgentAwarenessSnapshot(raw, { accountId: scope.accountId, schoolId: scope.schoolId });
    } catch {
      throw new NuniError(502, 'INVALID_RESPONSE');
    }
  } catch (error) {
    if (error instanceof NuniError) throw error;
    throw new NuniError(signal?.aborted ? 499 : 0, signal?.aborted ? 'REQUEST_CANCELLED' : 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export function readAgentAwareness(scope: AgentAwarenessScope, signal?: AbortSignal): Promise<AgentAwarenessSnapshot> {
  return requestAwareness(scope, undefined, signal);
}

/** Explicit source refresh. Scheduled reads never call this endpoint. */
export function refreshAgentAwarenessSources(scope: AgentAwarenessScope, signal?: AbortSignal): Promise<AgentAwarenessSnapshot> {
  return requestAwareness(scope, undefined, signal, true);
}

/** A lost write response must be reconciled by reading; mutations are never automatically retried. */
export async function updateAgentAwareness(
  scope: AgentAwarenessScope,
  input: AgentAwarenessMutation,
  signal?: AbortSignal,
): Promise<AgentAwarenessSnapshot> {
  const mutation = parseAgentAwarenessMutation(input);
  if (mutation.schoolId !== scope.schoolId) throw new NuniError(400, 'INVALID_REQUEST');
  const result = await requestAwareness(scope, mutation, signal);
  if (result.revision !== mutation.expectedRevision + 1) throw new NuniError(502, 'INVALID_RESPONSE');
  const command = mutation.command;
  let confirmed = false;
  if (command.type === 'preferences.update') confirmed = JSON.stringify(result.preferences) === JSON.stringify(command.preferences);
  else if (command.type === 'memory.upsert') confirmed = result.memories.some(memory =>
    memory.id === command.memory.id && memory.kind === command.memory.kind && memory.text === command.memory.text && memory.expiresAt === command.memory.expiresAt);
  else if (command.type === 'memory.delete') confirmed = !result.memories.some(memory => memory.id === command.id);
  else if (command.type === 'memory.clear') confirmed = result.memories.length === 0;
  else confirmed = result.notifications.some(item => item.id === command.id &&
    item.state === (command.type === 'notification.read' ? 'read' : 'dismissed'));
  if (!confirmed) throw new NuniError(502, 'INVALID_RESPONSE');
  return result;
}

export function agentAwarenessErrorMessage(error: unknown): string {
  if (error instanceof NuniError) {
    if (error.status === 401 || error.status === 403 || error.code === 'SESSION_CHANGED')
      return '登入或資料授權已變更，請重新確認帳號。';
    if (error.status === 409) return '設定已在其他地方更新；你的變更仍保留，請先讀取最新版本。';
    if (error.status === 503) return '記憶與背景追蹤服務目前無法連線，請稍後重試。';
  }
  return '暫時無法確認帳號中的記憶與追蹤狀態，請重新讀取。';
}
