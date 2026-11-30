import { withConcurrencyLimit, withRetry, withTimeout } from '../../utils/retry';

describe('withRetry abort listener lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const config = { baseDelayMs: 100, exponentialBackoff: false, jitter: false };

  it('removes the same abort listener after each completed retry delay', async () => {
    const controller = new AbortController();
    const add = jest.spyOn(controller.signal, 'addEventListener');
    const remove = jest.spyOn(controller.signal, 'removeEventListener');
    const fn = jest.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce('ok');

    const result = withRetry(fn, { ...config, signal: controller.signal });
    await jest.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(100);
    expect(remove).toHaveBeenNthCalledWith(1, 'abort', add.mock.calls[0][1]);
    expect(add).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBe('ok');
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenNthCalledWith(2, 'abort', add.mock.calls[1][1]);
    controller.abort();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('clears the pending delay and removes its listener on abort', async () => {
    const controller = new AbortController();
    const add = jest.spyOn(controller.signal, 'addEventListener');
    const remove = jest.spyOn(controller.signal, 'removeEventListener');
    const fn = jest.fn().mockRejectedValue(new Error('network'));

    const result = withRetry(fn, { ...config, signal: controller.signal });
    const assertion = expect(result).rejects.toThrow('Aborted');
    await jest.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledTimes(1);
    const pendingTimers = jest.getTimerCount();
    controller.abort();
    await assertion;
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1]);
    expect(jest.getTimerCount()).toBe(pendingTimers - 1);
    await jest.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not register a listener or start a request for an already aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const add = jest.spyOn(controller.signal, 'addEventListener');
    const fn = jest.fn().mockResolvedValue('ok');

    await expect(withRetry(fn, { ...config, signal: controller.signal })).rejects.toThrow('Aborted');
    expect(fn).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it('skips retry policy and notifications if the active request fails after cancellation', async () => {
    const controller = new AbortController();
    let rejectRequest!: (error: Error) => void;
    const fn = jest.fn(
      () =>
        new Promise<string>((_, reject) => {
          rejectRequest = reject;
        }),
    );
    const shouldRetry = jest.fn(() => true);
    const onRetry = jest.fn();
    const timersBefore = jest.getTimerCount();

    const result = withRetry(fn, {
      ...config,
      signal: controller.signal,
      shouldRetry,
      onRetry,
    });
    const assertion = expect(result).rejects.toThrow('Aborted');
    controller.abort();
    rejectRequest(new Error('network'));
    await assertion;

    expect(fn).toHaveBeenCalledTimes(1);
    expect(shouldRetry).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(timersBefore);
  });

  it.each([true, false])('does not notify when the retry policy cancels (decision: %s)', async (decision) => {
    const controller = new AbortController();
    const fn = jest.fn().mockRejectedValue(new Error('network'));
    const shouldRetry = jest.fn(() => {
      controller.abort();
      return decision;
    });
    const onRetry = jest.fn();
    const timersBefore = jest.getTimerCount();

    await expect(withRetry(fn, {
      ...config,
      signal: controller.signal,
      shouldRetry,
      onRetry,
    })).rejects.toThrow('Aborted');

    expect(fn).toHaveBeenCalledTimes(1);
    expect(shouldRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(timersBefore);
  });

  it('uses the default retry count when maxRetries is explicitly undefined', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('ok');
    const result = withRetry(fn, { ...config, maxRetries: undefined });
    await jest.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('uses default delay, backoff and jitter for explicitly undefined fields', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const onRetry = jest.fn();
    const fn = jest.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce('ok');
    const result = withRetry(fn, {
      baseDelayMs: undefined,
      maxDelayMs: undefined,
      exponentialBackoff: undefined,
      jitter: undefined,
      onRetry,
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(onRetry).toHaveBeenNthCalledWith(1, expect.any(Error), 1, 750);
    await jest.advanceTimersByTimeAsync(750);
    expect(onRetry).toHaveBeenNthCalledWith(2, expect.any(Error), 2, 1500);
    await jest.advanceTimersByTimeAsync(1500);
    await expect(result).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('preserves an explicit zero retry count', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('network'));
    const onRetry = jest.fn();
    await expect(withRetry(fn, { ...config, maxRetries: 0, onRetry })).rejects.toThrow('network');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('preserves explicit zero delays and disabled backoff and jitter', async () => {
    const onRetry = jest.fn();
    const fn = jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('ok');
    const result = withRetry(fn, {
      baseDelayMs: 0,
      maxDelayMs: 0,
      exponentialBackoff: false,
      jitter: false,
      onRetry,
    });
    await jest.advanceTimersByTimeAsync(0);
    await expect(result).resolves.toBe('ok');
    expect(onRetry).toHaveBeenCalledWith(expect.any(Error), 1, 0);
  });

  it.each([
    { field: 'maxRetries', config: { maxRetries: -1 } },
    { field: 'maxRetries', config: { maxRetries: NaN } },
    { field: 'maxRetries', config: { maxRetries: 1.5 } },
    { field: 'maxRetries', config: { maxRetries: Infinity } },
    { field: 'baseDelayMs', config: { baseDelayMs: NaN } },
    { field: 'baseDelayMs', config: { baseDelayMs: -1 } },
    { field: 'baseDelayMs', config: { baseDelayMs: Infinity } },
    { field: 'maxDelayMs', config: { maxDelayMs: NaN } },
    { field: 'maxDelayMs', config: { maxDelayMs: -1 } },
    { field: 'maxDelayMs', config: { maxDelayMs: 2_147_483_648 } },
    { field: 'maxDelayMs', config: { maxDelayMs: Infinity } },
  ])('rejects invalid $field before starting work', async ({ field, config: invalidConfig }) => {
    const fn = jest.fn().mockResolvedValue('ok');
    const onRetry = jest.fn();
    const timersBefore = jest.getTimerCount();
    const result = withRetry(fn, { ...config, ...invalidConfig, onRetry });

    await expect(result).rejects.toThrow(RangeError);
    await expect(result).rejects.toThrow(field);
    expect(fn).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(timersBefore);
  });

  it('preserves retry behavior without an abort signal', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('ok');
    const result = withRetry(fn, config);
    await jest.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('withConcurrencyLimit settlement tracking', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it('keeps the actual pending tasks within the limit and returns results in input order', async () => {
    const tasks = Array.from({ length: 5 }, () => deferred<number>());
    const run = jest.fn((index: number) => tasks[index].promise);
    const result = withConcurrencyLimit([0, 1, 2, 3, 4], run, 2);

    await flush();
    expect(run.mock.calls.map(([index]) => index)).toEqual([0, 1]);

    tasks[0].resolve(10);
    await flush();
    expect(run.mock.calls.map(([index]) => index)).toEqual([0, 1, 2]);

    tasks[2].resolve(30);
    await flush();
    expect(run.mock.calls.map(([index]) => index)).toEqual([0, 1, 2, 3]);

    tasks[3].resolve(40);
    await flush();
    expect(run.mock.calls.map(([index]) => index)).toEqual([0, 1, 2, 3, 4]);

    tasks[4].resolve(50);
    tasks[1].resolve(20);
    await expect(result).resolves.toEqual([10, 20, 30, 40, 50]);
  });

  it('does not resolve while an earlier, slower task is still pending', async () => {
    const tasks = Array.from({ length: 3 }, () => deferred<number>());
    let finished = false;
    const result = withConcurrencyLimit([0, 1, 2], (index) => tasks[index].promise, 2)
      .then((values) => {
        finished = true;
        return values;
      });

    await flush();
    tasks[0].resolve(10);
    await flush();
    tasks[2].resolve(30);
    await flush();
    expect(finished).toBe(false);

    tasks[1].resolve(20);
    await expect(result).resolves.toEqual([10, 20, 30]);
  });

  it('propagates a rejection from a slower task instead of losing it', async () => {
    const tasks = Array.from({ length: 3 }, () => deferred<number>());
    const error = new Error('slow task failed');
    const result = withConcurrencyLimit([0, 1, 2], (index) => tasks[index].promise, 2);
    const assertion = expect(result).rejects.toBe(error);

    await flush();
    tasks[0].resolve(10);
    await flush();
    tasks[1].reject(error);
    tasks[2].resolve(30);
    await assertion;
  });

  it('does not repeatedly race a slow pending task as fast tasks complete', async () => {
    const slow = deferred<number>();
    const items = Array.from({ length: 128 }, (_, index) => index);
    const run = jest.fn((index: number) => index === 0 ? slow.promise : Promise.resolve(index));
    const race = jest.spyOn(Promise, 'race');

    try {
      const result = withConcurrencyLimit(items, run, 2);
      await flush();
      const raceCalls = race.mock.calls.length;
      slow.resolve(0);
      await expect(result).resolves.toEqual(items);
      expect(run).toHaveBeenCalledTimes(items.length);
      expect(raceCalls).toBe(0);
    } finally {
      slow.resolve(0);
      race.mockRestore();
    }
  });

  it('rejects promptly, observes late failures and stops dispatching queued work', async () => {
    const slow = deferred<number>();
    const failure = deferred<number>();
    const error = new Error('first failure');
    const run = jest.fn((index: number) => index === 0 ? slow.promise : failure.promise);
    const result = withConcurrencyLimit([0, 1, 2, 3], run, 2);
    const assertion = expect(result).rejects.toBe(error);

    await flush();
    failure.reject(error);
    await assertion;
    slow.reject(new Error('late failure'));
    await flush();

    expect(run.mock.calls.map(([index]) => index)).toEqual([0, 1]);
  });

  it('returns an empty list without starting any work', async () => {
    const run = jest.fn();
    await expect(withConcurrencyLimit([], run)).resolves.toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('withTimeout timer lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it.each([NaN, -1, Infinity, 2_147_483_648])(
    'rejects invalid timeout %s without allocating a timer',
    async (timeoutMs) => {
      const timersBefore = jest.getTimerCount();
      await expect(withTimeout(Promise.resolve('ok'), timeoutMs)).rejects.toThrow(RangeError);
      expect(jest.getTimerCount()).toBe(timersBefore);
    },
  );

  it('observes a late rejection even when the timeout is invalid', async () => {
    let rejectRequest!: (error: Error) => void;
    const request = new Promise<string>((_, reject) => {
      rejectRequest = reject;
    });
    const timersBefore = jest.getTimerCount();
    await expect(withTimeout(request, NaN)).rejects.toThrow(RangeError);
    rejectRequest(new Error('late failure'));
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(timersBefore);
  });

  it.each([0, 100, 2_147_483_647])('clears a valid timeout %s after success', async (timeoutMs) => {
    const timersBefore = jest.getTimerCount();
    await expect(withTimeout(Promise.resolve('ok'), timeoutMs)).resolves.toBe('ok');
    expect(jest.getTimerCount()).toBe(timersBefore);
  });

  it('preserves the original rejection and clears its timer', async () => {
    const error = new Error('request failed');
    const timersBefore = jest.getTimerCount();
    await expect(withTimeout(Promise.reject(error), 100)).rejects.toBe(error);
    expect(jest.getTimerCount()).toBe(timersBefore);
  });

  it('reports the timeout and observes a subsequent request rejection', async () => {
    let rejectRequest!: (error: Error) => void;
    const request = new Promise<string>((_, reject) => {
      rejectRequest = reject;
    });
    const timersBefore = jest.getTimerCount();
    const result = withTimeout(request, 100, 'deadline');
    const assertion = expect(result).rejects.toThrow('deadline');
    await jest.advanceTimersByTimeAsync(100);
    await assertion;
    rejectRequest(new Error('late failure'));
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(timersBefore);
  });
});
