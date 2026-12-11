export const BROWSER_PUSH_TIMEOUT_MS = 8_000;

type BrowserPushSubscription = { unsubscribe: () => Promise<boolean> };
type BrowserPushRegistration = {
  pushManager?: { getSubscription: () => Promise<BrowserPushSubscription | null> };
};

export type BrowserServiceWorker = {
  getRegistration: () => Promise<BrowserPushRegistration | undefined>;
};

export type BrowserPushUnsubscribeResult = {
  status: 'unsubscribed' | 'not-subscribed' | 'unsupported' | 'failed' | 'timeout';
};

function currentServiceWorker(): BrowserServiceWorker | null {
  try {
    return typeof navigator !== 'undefined' &&
      typeof navigator.serviceWorker?.getRegistration === 'function'
      ? navigator.serviceWorker
      : null;
  } catch {
    return null;
  }
}

/** Never registers a worker, asks for permission, or waits indefinitely for ready. */
export async function unsubscribeBrowserPush(
  serviceWorker: BrowserServiceWorker | null = currentServiceWorker(),
  timeoutMs = BROWSER_PUSH_TIMEOUT_MS,
): Promise<BrowserPushUnsubscribeResult> {
  if (!serviceWorker) return { status: 'unsupported' };
  const duration =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : BROWSER_PUSH_TIMEOUT_MS;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const attempt = async (): Promise<BrowserPushUnsubscribeResult> => {
    try {
      const registration = await serviceWorker.getRegistration();
      if (expired) return { status: 'timeout' };
      if (!registration) return { status: 'not-subscribed' };
      if (!registration.pushManager) return { status: 'unsupported' };
      const subscription = await registration.pushManager.getSubscription();
      if (expired) return { status: 'timeout' };
      if (!subscription) return { status: 'not-subscribed' };
      const cancelled = await subscription.unsubscribe();
      return { status: cancelled === true ? 'unsubscribed' : 'failed' };
    } catch {
      return { status: 'failed' };
    }
  };

  try {
    return await Promise.race([
      attempt(),
      new Promise<BrowserPushUnsubscribeResult>((resolve) => {
        timer = setTimeout(() => {
          expired = true;
          resolve({ status: 'timeout' });
        }, duration);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
