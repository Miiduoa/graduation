import { retryTransientFirestoreRead } from '../state/profileLoadRetry';

test.each([0, 1])('does not initiate a read at or beyond the deadline (overshoot %i ms)', async (overshoot) => {
  const error = { code: 'unavailable' };
  const load = jest.fn().mockRejectedValue(error);
  const waits: number[] = [];
  let clock = 0;

  await expect(
    retryTransientFirestoreRead(load, {
      timeoutMs: 1_000,
      now: () => clock,
      wait: async (ms) => {
        waits.push(ms);
        clock += ms + (ms === 600 ? overshoot : 0);
      },
    }),
  ).rejects.toBe(error);

  expect(load).toHaveBeenCalledTimes(2);
  expect(waits).toEqual([400, 600]);
});

test('preserves a successful initial read with no retry budget', async () => {
  const load = jest.fn().mockResolvedValue({ uid: 'test-student-a' });
  await expect(
    retryTransientFirestoreRead(load, { timeoutMs: 0, now: () => 0 }),
  ).resolves.toEqual({ uid: 'test-student-a' });
  expect(load).toHaveBeenCalledTimes(1);
});
