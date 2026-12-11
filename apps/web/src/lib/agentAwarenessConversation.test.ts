import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { answerAgentAwarenessQuestion } from './agentAwarenessConversation';
import { readAgentAwareness, updateAgentAwareness, refreshAgentAwarenessSources, announceAgentAwarenessChange } from './agentAwarenessClient';
import { awarenessAlice, awarenessSnapshot, awarenessNow } from './agentAwareness.testSupport';
vi.mock('./agentAwarenessClient', async (original) => ({
  ...(await original<typeof import('./agentAwarenessClient')>()),
  readAgentAwareness: vi.fn(), updateAgentAwareness: vi.fn(),
  refreshAgentAwarenessSources: vi.fn(), announceAgentAwarenessChange: vi.fn() }));
const signal = () => new AbortController().signal;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(awarenessNow)); vi.clearAllMocks();
  vi.mocked(readAgentAwareness).mockResolvedValue(awarenessSnapshot());
  vi.mocked(refreshAgentAwarenessSources).mockResolvedValue(awarenessSnapshot());
  vi.mocked(updateAgentAwareness).mockResolvedValue({ ...awarenessSnapshot(), revision: 1 });
});
afterEach(() => vi.useRealTimers());
it('reads saved account memory with no write and refreshes sources only for a current briefing', async () => {
  expect(await answerAgentAwarenessQuestion('你記得我什麼', awarenessAlice, signal())).toContain('重要作業提早一天提醒');
  expect(updateAgentAwareness).not.toHaveBeenCalled(); expect(refreshAgentAwarenessSources).not.toHaveBeenCalled();
  expect(await answerAgentAwarenessQuestion('你在留意什麼', awarenessAlice, signal())).toContain('資料結構作業');
  expect(refreshAgentAwarenessSources).toHaveBeenCalledOnce();
});
it('saves an explicit command with the freshly read revision and acknowledges only the confirmed write', async () => {
  expect(await answerAgentAwarenessQuestion('記住偏好：我喜歡早上讀書', awarenessAlice, signal())).toContain('已記住');
  expect(updateAgentAwareness).toHaveBeenCalledWith(awarenessAlice, { schoolId: 'pu', expectedRevision: 0,
    command: { type: 'memory.upsert', memory: { id: expect.any(String), kind: 'preference', text: '我喜歡早上讀書', expiresAt: null } } }, expect.any(AbortSignal));
  expect(announceAgentAwarenessChange).toHaveBeenCalledWith(awarenessAlice);
});
it('shows the latest account memory without claiming an uncertain write was saved or retrying it', async () => {
  vi.mocked(updateAgentAwareness).mockRejectedValue(new Error('revision conflict'));
  const answer = await answerAgentAwarenessQuestion('記住：重要事項', awarenessAlice, signal());
  expect(answer).toContain('這次記憶變更的結果尚未確認');
  expect(answer).toContain('重要作業提早一天提醒');
  expect(answer).not.toContain('已記住');
  expect(readAgentAwareness).toHaveBeenCalledTimes(2);
  expect(updateAgentAwareness).toHaveBeenCalledOnce(); expect(announceAgentAwarenessChange).not.toHaveBeenCalled();
});
it('keeps a clear-memory request uncertain when the follow-up read is empty', async () => {
  vi.mocked(updateAgentAwareness).mockRejectedValue(new Error('response lost'));
  vi.mocked(readAgentAwareness).mockResolvedValueOnce(awarenessSnapshot())
    // A later revision is not this CAS write, even if the list is already empty.
    .mockResolvedValueOnce({ ...awarenessSnapshot(), revision: 2, memories: [] });
  const answer = await answerAgentAwarenessQuestion('清除全部記憶', awarenessAlice, signal());
  expect(answer).toContain('這次記憶變更的結果尚未確認');
  expect(answer).not.toContain('已清除');
  expect(updateAgentAwareness).toHaveBeenCalledOnce();
  expect(announceAgentAwarenessChange).not.toHaveBeenCalled();
});
it('uses the existing error path if both the write response and readback are unavailable', async () => {
  vi.mocked(updateAgentAwareness).mockRejectedValue(new Error('write response lost'));
  vi.mocked(readAgentAwareness).mockResolvedValueOnce(awarenessSnapshot())
    .mockRejectedValueOnce(new Error('offline'));
  await expect(answerAgentAwarenessQuestion('記住：重要事項', awarenessAlice, signal()))
    .rejects.toThrow('write response lost');
  expect(updateAgentAwareness).toHaveBeenCalledOnce();
  expect(announceAgentAwarenessChange).not.toHaveBeenCalled();
});
it('requires the full matching memory for deletion and ignores quoted/negated commands', async () => {
  expect(await answerAgentAwarenessQuestion('忘記：重要作業', awarenessAlice, signal())).toContain('找不到全文相同');
  expect(await answerAgentAwarenessQuestion('不要記住：新內容', awarenessAlice, signal())).toBeNull();
  expect(updateAgentAwareness).not.toHaveBeenCalled();
  await answerAgentAwarenessQuestion('忘記：重要作業提早一天提醒', awarenessAlice, signal());
  expect(updateAgentAwareness).toHaveBeenCalledWith(awarenessAlice, { schoolId: 'pu', expectedRevision: 0,
    command: { type: 'memory.delete', id: 'memory-1' } }, expect.any(AbortSignal));
});
