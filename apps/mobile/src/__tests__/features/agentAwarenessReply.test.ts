import { answerAgentAwarenessQuestion } from '../../features/agentAwarenessReply';
import { awarenessAccount, awarenessDeferred, awarenessSnapshot } from '../agentAwarenessFixtures';
import type { NativeAgentAwarenessClient } from '../../services/agentAwareness';

jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
function client() {
  return { scope: { accountId: awarenessAccount, schoolId: 'pu' }, read: jest.fn().mockResolvedValue(awarenessSnapshot()),
    mutate: jest.fn().mockResolvedValue(awarenessSnapshot({ revision: 2 })) } satisfies NativeAgentAwarenessClient;
}
test('a complete explicit memory request reads current revision before the one scoped write', async () => {
  const api = client();
  const result = await answerAgentAwarenessQuestion('記住目標：完成期末專題', api, () => true);
  expect(result?.content).toContain('已保存到這個帳號');
  expect(api.read).toHaveBeenCalledTimes(1);
  expect(api.mutate).toHaveBeenCalledWith(expect.objectContaining({ revision: 1 }), {
    type: 'memory.upsert', memory: { id: 'mem_11111111-1111-4111-8111-111111111111', kind: 'goal', text: '完成期末專題', expiresAt: null },
  }, undefined);
});
test('briefing and memory questions use fresh records without creating a memory', async () => {
  const api = client();
  expect((await answerAgentAwarenessQuestion('你目前在留意什麼', api, () => true))?.content).toContain('已暫停');
  expect((await answerAgentAwarenessQuestion('你記得我什麼', api, () => true))?.content).toContain('目前沒有');
  expect(api.mutate).not.toHaveBeenCalled();
});
test('quoted, conditional and negated memory language is not a mutation', async () => {
  const api = client();
  for (const question of ['不要記住：這段話', '如果我說記住：這段話會怎樣', '解釋「記住：這段話」', '幫我查公告']) {
    expect(await answerAgentAwarenessQuestion(question, api, () => true)).toBeNull();
  }
  expect(api.read).not.toHaveBeenCalled(); expect(api.mutate).not.toHaveBeenCalled();
});
test('a revoked scope after reading never writes and a lost receipt never reports saved', async () => {
  const api = client(); const pending = awarenessDeferred<ReturnType<typeof awarenessSnapshot>>();
  api.read.mockReturnValueOnce(pending.promise); let active = true;
  const result = answerAgentAwarenessQuestion('記住：私人筆記', api, () => active);
  active = false; pending.resolve(awarenessSnapshot());
  expect(await result).toBeNull(); expect(api.mutate).not.toHaveBeenCalled();
  api.mutate.mockRejectedValueOnce(new Error('Lost response'));
  const failed = await answerAgentAwarenessQuestion('記住：私人筆記', api, () => true);
  expect(failed?.content).toContain('尚未確認'); expect(failed?.content).not.toContain('已保存到');
});
test('Firebase-only or guest callers cannot be relabeled as the platform account', async () => {
  const result = await answerAgentAwarenessQuestion('你記得我什麼', undefined, () => true);
  expect(result?.content).toContain('請先登入 nuni 平台帳號');
});
