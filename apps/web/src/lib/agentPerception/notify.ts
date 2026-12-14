'use client';

/**
 * System notifications and "is anyone looking?" between tabs.
 *
 * A notification is raised only for something the device itself noticed, only
 * after the user turned it on and the browser granted permission, and only when
 * no tab of the app is in front of the user (the in-app nudge covers that).
 */
export type AgentNotificationPermission = NotificationPermission | 'unsupported';

export function agentNotificationPermission(): AgentNotificationPermission {
  try {
    return typeof Notification === 'function' ? Notification.permission : 'unsupported';
  } catch {
    return 'unsupported';
  }
}

/** Must be called from a user gesture. Resolves to the permission the browser ended up with. */
export async function requestAgentNotificationPermission(): Promise<AgentNotificationPermission> {
  const current = agentNotificationPermission();
  if (current !== 'default') return current;
  try {
    // Older Safari only answers through the callback and returns undefined; current browsers return a
    // promise (and also call the callback). Whichever answers first settles it.
    const answer = await new Promise<unknown>((resolve, reject) => {
      const pending: unknown = Notification.requestPermission((value) => resolve(value));
      if (pending && typeof (pending as Promise<unknown>).then === 'function') (pending as Promise<unknown>).then(resolve, reject);
    });
    return answer === 'granted' || answer === 'denied' || answer === 'default' ? answer : agentNotificationPermission();
  } catch {
    return agentNotificationPermission();
  }
}

export type AgentNotice = { id: string; title: string; body: string; href: string | null };

/** False when the browser would not show it. Notices with the same id replace each other. */
/**
 * `stillWanted` is asked again after the service worker lookup, right before the notice is shown:
 * a caller whose reason to interrupt can lapse meanwhile (the user came back, signed out, turned
 * the switch off) passes it so a stale notice is dropped.
 */
export async function showAgentNotification(
  notice: AgentNotice,
  stillWanted: () => boolean = () => true,
): Promise<boolean> {
  if (agentNotificationPermission() !== 'granted' || !stillWanted()) return false;
  const options: NotificationOptions = {
    body: notice.body,
    tag: `nuni-agent:${notice.id}`.slice(0, 120),
    icon: '/icons/icon-192x192.png',
    // The service worker opens `data.url` (same-origin only) when the notice is tapped.
    data: { url: notice.href ?? '/' },
  };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (!stillWanted()) return false;
    if (registration?.active) {
      await registration.showNotification(notice.title, options);
      return true;
    }
  } catch {
    // Fall through to a page-owned notification.
  }
  // The user may have revoked the permission while the worker was looked up (that is often why the
  // worker refused); a page notification would then be dropped by the browser, not shown.
  if (agentNotificationPermission() !== 'granted' || !stillWanted()) return false;
  try {
    const shown = new Notification(notice.title, options);
    shown.onclick = () => {
      try {
        window.focus();
        // Same-origin paths only. Browsers read '/\\host' like '//host', so a backslash is refused too.
        const href = notice.href;
        if (href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\')) window.location.assign(href);
      } finally {
        shown.close();
      }
    };
    return true;
  } catch {
    // Some mobile browsers only allow notifications through a service worker.
    return false;
  }
}

const CHANNEL = 'campus-agent-presence';
type PresenceMessage = { type: 'ask'; id: string } | { type: 'visible'; id: string };

function openChannel(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
  } catch {
    return null;
  }
}

/** While mounted, tells other tabs "the user is looking at me" when they ask. */
export function answerAgentPresence(): () => void {
  const channel = openChannel();
  if (!channel) return () => {};
  channel.onmessage = (event: MessageEvent<PresenceMessage>) => {
    const message = event.data;
    if (message?.type !== 'ask' || typeof message.id !== 'string') return;
    if (document.visibilityState !== 'visible') return;
    try {
      channel.postMessage({ type: 'visible', id: message.id });
    } catch {
      // A channel the browser closed (page being frozen) cannot answer; the asker then times out to "no".
    }
  };
  return () => channel.close();
}

/** Whether some other tab of the app is in front of the user right now. Unknown counts as no. */
export function anotherAgentTabIsVisible(waitMs = 250): Promise<boolean> {
  const channel = openChannel();
  if (!channel) return Promise.resolve(false);
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      channel.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), waitMs);
    channel.onmessage = (event: MessageEvent<PresenceMessage>) => {
      if (event.data?.type === 'visible' && event.data.id === id) finish(true);
    };
    try {
      channel.postMessage({ type: 'ask', id });
    } catch {
      finish(false);
    }
  });
}
