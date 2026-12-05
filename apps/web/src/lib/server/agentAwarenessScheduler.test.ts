// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startAgentAwarenessScheduler, stopAgentAwarenessScheduler, AGENT_AWARENESS_WORKER_INTERVAL_MS } from './agentAwarenessScheduler';
vi.mock('server-only', () => ({}));
const env = { CAMPUS_AGENT_AWARENESS_WORKER_ENABLED: 'true' };
const result = { claimed: 1, checked: 1, failed: 0, linked: 1, deferred: 0, suppressed: 0, deliveryFailed: 0 };
beforeEach(() => { vi.useFakeTimers(); stopAgentAwarenessScheduler(); });
afterEach(() => { stopAgentAwarenessScheduler(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('starts with no browser and never overlaps a slow worker batch', async () => {
  let complete!: (value: typeof result) => void;
  const run = vi.fn().mockReturnValueOnce(new Promise(resolve => { complete = resolve; })).mockResolvedValue(result);
  expect(startAgentAwarenessScheduler(env, run)).toBe(true);
  expect(startAgentAwarenessScheduler(env, run)).toBe(false);
  await Promise.resolve(); expect(run).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(AGENT_AWARENESS_WORKER_INTERVAL_MS);
  expect(run).toHaveBeenCalledOnce();
  complete(result); await vi.advanceTimersByTimeAsync(AGENT_AWARENESS_WORKER_INTERVAL_MS);
  expect(run).toHaveBeenCalledTimes(2);
});
it('cancels an over-budget batch and resumes only after it settles', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const run = vi.fn((signal: AbortSignal) => new Promise<typeof result>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  startAgentAwarenessScheduler(env, run);
  await vi.advanceTimersByTimeAsync(45_000); expect(run).toHaveBeenCalledOnce();
  expect(run.mock.calls[0][0].aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(30_000); expect(run).toHaveBeenCalledTimes(2);
  stopAgentAwarenessScheduler(); expect(run.mock.calls[1][0].aborted).toBe(true);
});
it('does not start without explicit worker configuration', async () => {
  const run = vi.fn(); expect(startAgentAwarenessScheduler({}, run)).toBe(false);
  await Promise.resolve(); expect(run).not.toHaveBeenCalled();
});
