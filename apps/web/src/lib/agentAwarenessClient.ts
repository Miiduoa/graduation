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
const DEFINITE_REJECTIONS = new Set([400, 401, 403, 409, 422]);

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
  let responseStatus: number | undefined;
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
    responseStatus = response.status;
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
    if (signal?.aborted) throw new NuniError(499, 'REQUEST_CANCELLED');
    // A malformed or interrupted rejection body cannot turn a definite refusal
    // into an ambiguous write and start a second request.
    if (responseStatus !== undefined && DEFINITE_REJECTIONS.has(responseStatus) &&
        (!(error instanceof NuniError) || error.status !== responseStatus))
      throw new NuniError(responseStatus, 'INVALID_RESPONSE');
    if (error instanceof NuniError) throw error;
    throw new NuniError(0, 'NETWORK_ERROR');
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

/**
 * The write outcome is unknown and the single bounded readback has already
 * happened. `latest` is that readback when it returned the same account/campus
 * scope, or null when the read itself failed or returned another scope.
 * Callers must not read again to reconcile the same write.
 */
export class AgentAwarenessResultUnknownError extends NuniError {
  constructor(public readonly latest: AgentAwarenessSnapshot | null) {
    super(502, 'AGENT_AWARENESS_RESULT_UNKNOWN');
    this.name = 'AgentAwarenessResultUnknownError';
  }
}

function confirmsMutation(result: AgentAwarenessSnapshot, mutation: AgentAwarenessMutation): boolean {
  if (result.revision !== mutation.expectedRevision + 1) return false;
  const command = mutation.command;
  if (command.type === 'preferences.update') return JSON.stringify(result.preferences) === JSON.stringify(command.preferences);
  if (command.type === 'memory.upsert') return result.memories.some(memory =>
    memory.id === command.memory.id && memory.kind === command.memory.kind && memory.text === command.memory.text && memory.expiresAt === command.memory.expiresAt);
  if (command.type === 'memory.delete') return !result.memories.some(memory => memory.id === command.id);
  if (command.type === 'memory.clear') return result.memories.length === 0;
  return result.notifications.some(item => item.id === command.id &&
    item.state === (command.type === 'notification.read' ? 'read' : 'dismissed'));
}

/** A lost write response gets one bounded readback; mutations are never automatically retried. */
export async function updateAgentAwareness(
  scope: AgentAwarenessScope,
  input: AgentAwarenessMutation,
  signal?: AbortSignal,
): Promise<AgentAwarenessSnapshot> {
  const mutation = parseAgentAwarenessMutation(input);
  const target = { accountId: scope.accountId, context: scope.context, schoolId: scope.schoolId };
  if (!isAgentAwarenessScope(target) || mutation.schoolId !== target.schoolId)
    throw new NuniError(400, 'INVALID_REQUEST');
  const assertCurrent = () => {
    if (signal?.aborted) throw new NuniError(499, 'REQUEST_CANCELLED');
    if (scope.accountId !== target.accountId || scope.context !== target.context || scope.schoolId !== target.schoolId)
      throw new NuniError(409, 'SESSION_CHANGED');
  };
  assertCurrent();
  try {
    const result = await requestAwareness(target, mutation, signal);
    assertCurrent();
    if (!confirmsMutation(result, mutation)) throw new NuniError(502, 'INVALID_RESPONSE');
    return result;
  } catch (error) {
    assertCurrent();
    if (!(error instanceof NuniError) || error.code === 'SESSION_CHANGED' ||
        DEFINITE_REJECTIONS.has(error.status) ||
        !(error.status === 0 || error.status >= 500 || error.status === 408 || error.status === 499 || error.code === 'INVALID_RESPONSE'))
      throw error;
  }
  // An unchanged read can race the original write; a later revision may belong
  // to another command. Neither proves this mutation failed or succeeded.
  let latest: AgentAwarenessSnapshot | null = null;
  try {
    const result = await requestAwareness(target, undefined, signal);
    assertCurrent();
    if (confirmsMutation(result, mutation)) return result;
    latest = result;
  } catch {
    assertCurrent();
  }
  throw new AgentAwarenessResultUnknownError(latest);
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
