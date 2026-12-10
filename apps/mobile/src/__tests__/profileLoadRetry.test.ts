import {
  isTransientFirestoreReadError,
  retryTransientFirestoreRead,
} from '../state/profileLoadRetry';

test('treats Firestore offline and unavailable reads as transient', () => {
  expect(
    isTransientFirestoreReadError({
      code: 'unavailable',
      message: 'Failed to get document because the client is offline.',
    }),
  ).toBe(true);
  expect(isTransientFirestoreReadError(new Error('the client is offline'))).toBe(true);
  expect(isTransientFirestoreReadError({ code: 'firestore/unavailable' })).toBe(true);
  expect(isTransientFirestoreReadError({ code: 'permission-denied' })).toBe(false);
  expect(isTransientFirestoreReadError(new Error('Missing or insufficient permissions.'))).toBe(
    false,
  );
});

test('retries a transient offline read until the profile loads', async () => {
  const waits: number[] = [];
  let clock = 0;
  const load = jest
    .fn()
    .mockRejectedValueOnce({
      code: 'unavailable',
      message: 'Failed to get document because the client is offline.',
    })
    .mockResolvedValueOnce({ uid: 'test-student-a' });

  await expect(
    retryTransientFirestoreRead(load, {
      now: () => clock,
      wait: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    }),
  ).resolves.toEqual({ uid: 'test-student-a' });
  expect(load).toHaveBeenCalledTimes(2);
  expect(waits).toEqual([400]);
});

test('does not retry a permission failure', async () => {
  const error = { code: 'permission-denied', message: 'Missing or insufficient permissions.' };
  const load = jest.fn().mockRejectedValue(error);
  await expect(
    retryTransientFirestoreRead(load, {
      now: () => 0,
      wait: async () => {
        throw new Error('should not wait');
      },
    }),
  ).rejects.toBe(error);
  expect(load).toHaveBeenCalledTimes(1);
});

test('does not start a read after the request has been cancelled', async () => {
  const load = jest.fn();
  const wait = jest.fn();
  await expect(
    retryTransientFirestoreRead(load, { isCancelled: () => true, wait }),
  ).rejects.toThrow('profile-load-cancelled');
  expect(load).not.toHaveBeenCalled();
  expect(wait).not.toHaveBeenCalled();
});

test('does not start another read when cancelled during the retry delay', async () => {
  const error = new Error('the client is offline');
  const load = jest.fn().mockRejectedValue(error);
  let cancelled = false;
  const wait = jest.fn(async () => {
    cancelled = true;
  });
  await expect(
    retryTransientFirestoreRead(load, {
      isCancelled: () => cancelled,
      now: () => 0,
      wait,
    }),
  ).rejects.toBe(error);
  expect(load).toHaveBeenCalledTimes(1);
  expect(wait).toHaveBeenCalledTimes(1);
});

test('stops retrying once the deadline has passed', async () => {
  const error = {
    code: 'unavailable',
    message: 'Failed to get document because the client is offline.',
  };
  const load = jest.fn().mockRejectedValue(error);
  let clock = 0;
  await expect(
    retryTransientFirestoreRead(load, {
      timeoutMs: 1_000,
      now: () => clock,
      wait: async (ms) => {
        clock += ms;
      },
    }),
  ).rejects.toBe(error);
  expect(load.mock.calls.length).toBeGreaterThan(1);
});
