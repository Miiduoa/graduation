import { afterEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import {
  WAKE_REQUEST_TIMEOUT_MS,
  isWakeRetryableFailure,
  withWakeRetry,
} from '@campus/shared/src/wakeAwareRequest';

afterEach(() => {
  vi.useRealTimers();
});

it('retries a waking-database failure once and waits at least ten seconds', async () => {
  expect(WAKE_REQUEST_TIMEOUT_MS).toBe(10_000);
  expect(isWakeRetryableFailure(new NuniError(503, 'SERVICE_UNAVAILABLE'))).toBe(true);
  expect(isWakeRetryableFailure(new NuniError(401, 'SIGN_IN_REQUIRED'))).toBe(false);
  expect(isWakeRetryableFailure(new NuniError(0, 'REQUEST_CANCELLED'))).toBe(false);

  const run = vi
    .fn()
    .mockRejectedValueOnce(new NuniError(503, 'SERVICE_UNAVAILABLE'))
    .mockResolvedValueOnce({ ok: true });
  await expect(withWakeRetry(run, { timeoutMs: 10_000 })).resolves.toEqual({ ok: true });
  expect(run).toHaveBeenCalledTimes(2);
});

it('does not retry a caller abort or a 4xx failure', async () => {
  const controller = new AbortController();
  controller.abort();
  const run = vi.fn(async () => {
    throw new NuniError(0, 'REQUEST_CANCELLED');
  });
  await expect(withWakeRetry(run, { externalSignal: controller.signal })).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(0);

  const forbidden = vi.fn(async () => {
    throw new NuniError(403, 'FORBIDDEN');
  });
  await expect(withWakeRetry(forbidden)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(forbidden).toHaveBeenCalledTimes(1);
});

async function withoutNativeSignalAny(run: () => Promise<void>): Promise<void> {
  const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
  Object.defineProperty(AbortSignal, 'any', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  try {
    await run();
  } finally {
    if (descriptor) Object.defineProperty(AbortSignal, 'any', descriptor);
    else Reflect.deleteProperty(AbortSignal, 'any');
  }
}

it('releases legacy abort listeners after every attempt, including a retry', async () => {
  await withoutNativeSignalAny(async () => {
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, 'addEventListener');
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const run = vi
      .fn()
      .mockRejectedValueOnce(new NuniError(503, 'SERVICE_UNAVAILABLE'))
      .mockResolvedValueOnce('ready');
    try {
      await expect(withWakeRetry(run, { externalSignal: controller.signal })).resolves.toBe(
        'ready',
      );
      expect(run).toHaveBeenCalledTimes(2);
      const listeners = add.mock.calls
        .filter(([type]) => type === 'abort')
        .map(([, listener]) => listener);
      expect(listeners).toHaveLength(2);
      for (const listener of listeners) {
        expect(remove).toHaveBeenCalledWith('abort', listener);
      }
      expect(remove).toHaveBeenCalledTimes(2);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});

it('preserves the caller abort reason and removes the legacy listener without retrying', async () => {
  await withoutNativeSignalAny(async () => {
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const reason = new Error('navigation cancelled');
    const run = vi.fn(
      (signal: AbortSignal) =>
        new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          controller.abort(reason);
        }),
    );
    try {
      await expect(withWakeRetry(run, { externalSignal: controller.signal })).rejects.toBe(reason);
      expect(run).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      remove.mockRestore();
    }
  });
});

it('releases legacy listeners after a non-retryable failure', async () => {
  await withoutNativeSignalAny(async () => {
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const run = vi.fn(async () => {
      throw new NuniError(403, 'FORBIDDEN');
    });
    try {
      await expect(withWakeRetry(run, { externalSignal: controller.signal })).rejects.toMatchObject(
        { code: 'FORBIDDEN' },
      );
      expect(run).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      remove.mockRestore();
    }
  });
});

it.each(['code', 'status', 'cause', 'message'])(
  'preserves the original rejection when %s cannot be inspected',
  async (field) => {
    const original = new Error('transport failed');
    Object.defineProperty(original, field, {
      get() {
        throw new Error('metadata access failed');
      },
    });
    const run = vi.fn(async () => {
      throw original;
    });
    await expect(withWakeRetry(run)).rejects.toBe(original);
    expect(run).toHaveBeenCalledTimes(1);
    expect(isWakeRetryableFailure(original)).toBe(false);
  },
);

it.each([402, 405, 406, 407, 410, 412, 415, 418, 423, 425, 451, 499])(
  'does not retry HTTP %i even when its message or cause resembles a network failure',
  async (status) => {
    const error = { status, message: 'network request failed', cause: new Error('timeout') };
    const run = vi.fn().mockRejectedValue(error);
    expect(isWakeRetryableFailure(error)).toBe(false);
    await expect(withWakeRetry(run)).rejects.toBe(error);
    expect(run).toHaveBeenCalledTimes(1);
  },
);

it('preserves wake retries for HTTP 408 with timeout evidence and HTTP 503', async () => {
  for (const error of [{ status: 408, message: 'request timeout' }, { status: 503 }]) {
    const run = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce('ready');
    expect(isWakeRetryableFailure(error)).toBe(true);
    await expect(withWakeRetry(run)).resolves.toBe('ready');
    expect(run).toHaveBeenCalledTimes(2);
  }
});

it.each([
  [NaN, WAKE_REQUEST_TIMEOUT_MS],
  [Infinity, WAKE_REQUEST_TIMEOUT_MS],
  [-Infinity, WAKE_REQUEST_TIMEOUT_MS],
  [-1, WAKE_REQUEST_TIMEOUT_MS],
  [12_345.9, 12_345],
  [Number.MAX_SAFE_INTEGER, 2_147_483_647],
])('normalizes native timeout %s to %s', async (input, expected) => {
  const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  const signal = new AbortController().signal;
  const timeout = vi.fn(() => signal);
  Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: timeout });
  try {
    const run = vi.fn(async () => 'ready');
    await expect(withWakeRetry(run, { timeoutMs: input })).resolves.toBe('ready');
    expect(timeout).toHaveBeenCalledExactlyOnceWith(expected);
    expect(run).toHaveBeenCalledExactlyOnceWith(signal);
  } finally {
    if (descriptor) Object.defineProperty(AbortSignal, 'timeout', descriptor);
    else Reflect.deleteProperty(AbortSignal, 'timeout');
  }
});
