import { defaultAgentAwarenessPreferences, type AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import type { AgentAwarenessScope } from './agentAwarenessClient';

export const awarenessNow = '2026-12-05T05:00:00.000Z';
export const awarenessAlice: AgentAwarenessScope = { accountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'a'.repeat(43), schoolId: 'pu' };
export const awarenessBob: AgentAwarenessScope = { accountId: 'pa_22222222-2222-4222-8222-222222222222', context: 'b'.repeat(43), schoolId: 'pu' };

export function awarenessSnapshot(scope = awarenessAlice): AgentAwarenessSnapshot {
  const href = '/classroom/course/cw_11111111-1111-4111-8111-111111111111?schoolId=' + scope.schoolId + '#assignment-task-1';
  return {
    version: 1, accountId: scope.accountId, schoolId: scope.schoolId, revision: 0, serverTime: awarenessNow,
    preferences: { ...defaultAgentAwarenessPreferences(), enabled: true },
    memories: [{ id: 'memory-1', kind: 'preference', text: '重要作業提早一天提醒', expiresAt: null, createdAt: awarenessNow, updatedAt: awarenessNow }],
    sources: [
      { source: 'coursework', status: 'ready', coverage: 'complete', checkedAt: awarenessNow, validUntil: '2026-12-05T06:00:00.000Z', itemCount: 1, message: null },
      { source: 'calendar', status: 'ready', coverage: 'complete', checkedAt: awarenessNow, validUntil: '2026-12-05T06:00:00.000Z', itemCount: 0, message: null },
      { source: 'announcements', status: 'disabled', coverage: 'none', checkedAt: null, validUntil: null, itemCount: 0, message: null },
      { source: 'tronclass', status: 'not_connected', coverage: 'none', checkedAt: null, validUntil: null, itemCount: 0, message: '需要來源授權' },
    ],
    observations: [{ id: 'coursework:task:1', source: 'coursework', schoolId: scope.schoolId, kind: 'assignment', roles: ['student'], title: '資料結構作業', detail: '尚未繳交',
      href, version: 'source-v1', observedAt: awarenessNow, validUntil: '2026-12-05T06:00:00.000Z', state: 'pending', startsAt: null, endsAt: null,
      dueAt: '2026-12-05T15:59:00.000Z', publishedAt: null }],
    notifications: [{ id: 'notice-1', dedupeKey: 'coursework:task:1:due', kind: 'due_soon', source: 'coursework', observationIds: ['coursework:task:1'], sourceVersions: { 'coursework:task:1': 'source-v1' },
      title: '資料結構作業即將到期', body: '來源仍顯示尚未繳交。', href, createdAt: awarenessNow, deliverAt: awarenessNow, validUntil: '2026-12-05T06:00:00.000Z', state: 'delivered' }],
    runtime: { status: 'ready', lastCheckedAt: awarenessNow, nextCheckAt: '2026-12-05T05:15:00.000Z' },
  };
}

export function awarenessJson(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

export function awarenessDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
