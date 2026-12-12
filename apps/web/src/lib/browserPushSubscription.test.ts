import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BROWSER_PUSH_TIMEOUT_MS,
  unsubscribeBrowserPush,
  type BrowserServiceWorker,
} from './browserPushSubscription';

afterEach(() => vi.useRealTimers());

function fixture() {
  const unsubscribe = vi.fn(async () => true);
  const getSubscription = vi.fn(async () => ({ unsubscribe }));
  const registration = { pushManager: { getSubscription } };
  const getRegistration = vi.fn(async () => registration);
  const serviceWorker = {
    getRegistration,
    get ready(): never {
      throw new Error('must not wait for or register a worker');
    },
  };
  return { serviceWorker, registration, getRegistration, getSubscription, unsubscribe };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('browser push withdrawal', () => {
  it('offers a supported fallback without accessing a missing service worker', async () => {
    expect(await unsubscribeBrowserPush(null)).toEqual({ status: 'unsupported' });
  });

  it('recognizes no existing registration without waiting for serviceWorker.ready', async () => {
    const getRegistration = vi.fn(async () => undefined);
    expect(await unsubscribeBrowserPush({ getRegistration })).toEqual({ status: 'not-subscribed' });
    expect(getRegistration).toHaveBeenCalledTimes(1);
  });

  it('does not claim cancellation when push management is unsupported', async () => {
    expect(await unsubscribeBrowserPush({ getRegistration: async () => ({}) })).toEqual({
      status: 'unsupported',
    });
  });

  it('recognizes an existing worker without a subscription', async () => {
    expect(
      await unsubscribeBrowserPush({
        getRegistration: async () => ({ pushManager: { getSubscription: async () => null } }),
      }),
    ).toEqual({ status: 'not-subscribed' });
  });

  it('reports success only when unsubscribe returns true and clears its timeout', async () => {
    vi.useFakeTimers();
    const f = fixture();
    expect(await unsubscribeBrowserPush(f.serviceWorker)).toEqual({ status: 'unsubscribed' });
    expect(f.unsubscribe).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not claim success when unsubscribe returns false', async () => {
    const f = fixture();
    f.unsubscribe.mockResolvedValue(false);
    expect(await unsubscribeBrowserPush(f.serviceWorker)).toEqual({ status: 'failed' });
  });

  it.each(['registration', 'subscription', 'unsubscribe'])(
    'does not expose private exceptions from %s',
    async (stage) => {
      const f = fixture();
      const failed =
        stage === 'registration'
          ? f.getRegistration
          : stage === 'subscription'
            ? f.getSubscription
            : f.unsubscribe;
      failed.mockRejectedValue(new Error('private-push-endpoint'));
      expect(await unsubscribeBrowserPush(f.serviceWorker)).toEqual({ status: 'failed' });
    },
  );

  it('times out a registration lookup and does not begin cancellation after that timeout', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const pending = deferred<typeof f.registration>();
    f.getRegistration.mockReturnValue(pending.promise);
    const result = unsubscribeBrowserPush(f.serviceWorker);
    await vi.advanceTimersByTimeAsync(BROWSER_PUSH_TIMEOUT_MS);
    expect(await result).toEqual({ status: 'timeout' });
    pending.resolve(f.registration);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.getSubscription).not.toHaveBeenCalled();
    expect(f.unsubscribe).not.toHaveBeenCalled();
  });

  it('times out a stalled subscription lookup without claiming the browser has no subscription', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.getSubscription.mockReturnValue(new Promise(() => {}));
    const result = unsubscribeBrowserPush(f.serviceWorker);
    await vi.advanceTimersByTimeAsync(BROWSER_PUSH_TIMEOUT_MS);
    expect(await result).toEqual({ status: 'timeout' });
    expect(f.unsubscribe).not.toHaveBeenCalled();
  });

  it('returns uncertainty if a native cancellation stalls', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.unsubscribe.mockReturnValue(new Promise(() => {}));
    const result = unsubscribeBrowserPush(f.serviceWorker as BrowserServiceWorker);
    await vi.advanceTimersByTimeAsync(BROWSER_PUSH_TIMEOUT_MS);
    expect(await result).toEqual({ status: 'timeout' });
    expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
