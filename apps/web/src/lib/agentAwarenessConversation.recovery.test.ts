import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentAwarenessCommand } from '@campus/shared/src/agentAwareness';
import { answerAgentAwarenessQuestion } from './agentAwarenessConversation';
import { awarenessAlice, awarenessBob, awarenessJson, awarenessNow, awarenessSnapshot } from './agentAwareness.testSupport';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(awarenessNow));
  localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('recovers a lost write response by reading the saved memory once without replaying the write', async () => {
  let stored = awarenessSnapshot();
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init.method!);
    if (init.method === 'POST') {
      const { command } = JSON.parse(String(init.body)) as { command: AgentAwarenessCommand };
      if (command.type !== 'memory.upsert') throw new Error('Expected memory upsert');
      stored = { ...stored, revision: 1, memories: [...stored.memories,
        { ...command.memory, createdAt: awarenessNow, updatedAt: awarenessNow }] };
      throw new TypeError('Connection lost after the server committed');
    }
    return awarenessJson(stored);
  }));
  const answer = await answerAgentAwarenessQuestion('記住偏好：我喜歡早上讀書', awarenessAlice, new AbortController().signal);
  expect(answer).toContain('已記住：我喜歡早上讀書');
  expect(requests).toEqual(['GET', 'POST', 'GET']);
  expect(stored.memories.filter(memory => memory.text === '我喜歡早上讀書')).toHaveLength(1);
});

it.each([
  ['忘記：重要作業提早一天提醒', '已從你的帳號記憶中刪除'],
  ['清除全部記憶', '已清除這個帳號與校園'],
  ['把記憶「重要作業提早一天提醒」改成「重要作業提早兩天提醒」', '已更新帳號記憶：重要作業提早兩天提醒'],
])('checks the result of %s without sending a second mutation', async (question, expected) => {
  let stored = awarenessSnapshot();
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init.method!);
    if (init.method === 'POST') {
      const { command } = JSON.parse(String(init.body)) as { command: AgentAwarenessCommand };
      stored = { ...stored, revision: 1, memories: command.type === 'memory.upsert'
        ? [{ ...command.memory, createdAt: awarenessNow, updatedAt: awarenessNow }] : [] };
      return new Response('receipt interrupted', { status: 200 });
    }
    return awarenessJson(stored);
  }));
  expect(await answerAgentAwarenessQuestion(question, awarenessAlice, new AbortController().signal)).toContain(expected);
  expect(requests).toEqual(['GET', 'POST', 'GET']);
});

it.each(['unchanged', 'newer', 'missing-value'] as const)
('keeps the outcome unknown when readback is %s', async failure => {
  let reads = 0;
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init.method!);
    if (init.method === 'POST') throw new TypeError('Connection lost after dispatch');
    if (++reads === 1) return awarenessJson(awarenessSnapshot());
    return awarenessJson({ ...awarenessSnapshot(),
      revision: failure === 'unchanged' ? 0 : failure === 'newer' ? 2 : 1,
      memories: failure === 'missing-value' ? awarenessSnapshot().memories : [],
    });
  }));
  const answer = await answerAgentAwarenessQuestion('清除全部記憶', awarenessAlice, new AbortController().signal);
  expect(answer).toContain('這次記憶變更的結果尚未確認');
  expect(answer).not.toContain('已清除');
  expect(requests).toEqual(['GET', 'POST', 'GET']);
  expect(Object.keys(localStorage)).toEqual([]);
});

it.each(['other-account', 'other-campus', 'read-unavailable'] as const)
('keeps the outcome unknown when readback is %s', async failure => {
  let reads = 0;
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init.method!);
    if (init.method === 'POST') throw new TypeError('Connection lost after dispatch');
    if (++reads === 1) return awarenessJson(awarenessSnapshot());
    if (failure === 'read-unavailable') throw new TypeError('Read is still offline');
    const scope = failure === 'other-account' ? awarenessBob
      : { ...awarenessAlice, schoolId: 'nthu' };
    return awarenessJson({ ...awarenessSnapshot(scope), revision: 1, memories: [] });
  }));
  await expect(answerAgentAwarenessQuestion('清除全部記憶', awarenessAlice, new AbortController().signal)).rejects.toBeTruthy();
  expect(requests).toEqual(['GET', 'POST', 'GET']);
  expect(Object.keys(localStorage)).toEqual([]);
});

it.each([401, 403, 409])('does not turn an explicit %i rejection into a retry or a successful readback', async status => {
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init.method!);
    return init.method === 'POST'
      ? awarenessJson({ error: status === 409 ? 'AGENT_AWARENESS_REVISION_CONFLICT' : 'SESSION_CHANGED' }, status)
      : awarenessJson(awarenessSnapshot());
  }));
  await expect(answerAgentAwarenessQuestion('清除全部記憶', awarenessAlice, new AbortController().signal))
    .rejects.toMatchObject({ status });
  expect(requests).toEqual(['GET', 'POST']);
});

it('does not read or acknowledge a late mutation after the session aborts', async () => {
  const controller = new AbortController();
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init.method!);
    if (init.method === 'POST') {
      controller.abort();
      throw new TypeError('Session changed while the write was in flight');
    }
    return awarenessJson(awarenessSnapshot());
  }));
  await expect(answerAgentAwarenessQuestion('清除全部記憶', awarenessAlice, controller.signal)).rejects.toBeTruthy();
  expect(requests).toEqual(['GET', 'POST']);
  expect(Object.keys(localStorage)).toEqual([]);
});
