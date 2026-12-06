import { defaultAgentAwarenessPreferences, type AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { emptyAgentSourceSnapshots } from '@campus/shared/src/agentAttentionPolicy';

export const awarenessAccount = 'pa_11111111-1111-4111-8111-111111111111';
export function awarenessSnapshot(patch: Partial<AgentAwarenessSnapshot> = {}): AgentAwarenessSnapshot {
  return { version: 1, accountId: awarenessAccount, schoolId: 'pu', revision: 1,
    serverTime: new Date().toISOString(), preferences: defaultAgentAwarenessPreferences(),
    memories: [], sources: emptyAgentSourceSnapshots(), observations: [], notifications: [],
    runtime: { status: 'paused', lastCheckedAt: null, nextCheckAt: null }, ...patch };
}
export function awarenessDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
