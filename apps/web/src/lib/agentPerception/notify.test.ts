import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agentNotificationPermission,
  anotherAgentTabIsVisible,
  answerAgentPresence,
  requestAgentNotificationPermission,
  showAgentNotification,
  type AgentNotice,
} from './notify';

const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const notice: AgentNotice = { id: 'deadline:coursework:hw-1', title: '資料結構作業三後天截止', body: '12/9 23:59 前要交。', href: '/classroom' };

/** jsdom has no Notification API: a small stand-in that records what the page asked for. */
class FakeNotification {
  static permission: NotificationPermission = 'default';
  static requestPermission: (callback?: (value: NotificationPermission) => void) => unknown = vi.fn();
  static created: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    public title: string,
    public options: NotificationOptions,
  ) {
    FakeNotification.created.push(this);
  }
}

/** jsdom has no BroadcastChannel: messages go to every other open channel of the same name, as a later task. */
class FakeChannel {
  static open = new Set<FakeChannel>();
  static created: FakeChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  closed = false;
  posted: unknown[] = [];
  constructor(public name: string) {
    FakeChannel.open.add(this);
    FakeChannel.created.push(this);
  }
  postMessage(data: unknown) {
    if (this.closed) throw new DOMException('closed', 'InvalidStateError');
    this.posted.push(data);
    for (const other of FakeChannel.open) {
      if (other !== this && other.name === this.name) setTimeout(() => other.onmessage?.({ data }), 0);
    }
  }
  close() {
    this.closed = true;
    FakeChannel.open.delete(this);
  }
}

let visibility: DocumentVisibilityState = 'visible';

function installServiceWorker(getRegistration: () => Promise<unknown>) {
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration } });
}

function activeRegistration(
  showNotification = vi.fn<(title: string, options?: NotificationOptions) => Promise<void>>(async () => undefined),
) {
  return { registration: { active: {}, showNotification }, showNotification };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  FakeNotification.permission = 'default';
  FakeNotification.requestPermission = vi.fn();
  FakeNotification.created = [];
  FakeChannel.open.clear();
  FakeChannel.created = [];
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
  if (window.location.hash) window.location.hash = '';
});

describe('agentNotificationPermission', () => {
  it("is 'unsupported' when the browser has no Notification API", () => {
    vi.stubGlobal('Notification', undefined);
    expect(agentNotificationPermission()).toBe('unsupported');
  });

  it("is 'unsupported' when reading the permission throws", () => {
    const Broken = function Broken() {};
    Object.defineProperty(Broken, 'permission', {
      get() {
        throw new Error('denied by policy');
      },
    });
    vi.stubGlobal('Notification', Broken);
    expect(agentNotificationPermission()).toBe('unsupported');
  });

  it('reports what the browser says', () => {
    FakeNotification.permission = 'denied';
    expect(agentNotificationPermission()).toBe('denied');
  });
});

describe('requestAgentNotificationPermission', () => {
  it("resolves 'unsupported' without asking when the API is missing", async () => {
    vi.stubGlobal('Notification', undefined);
    await expect(requestAgentNotificationPermission()).resolves.toBe('unsupported');
  });

  it('does not ask again once the user has answered', async () => {
    FakeNotification.permission = 'denied';
    await expect(requestAgentNotificationPermission()).resolves.toBe('denied');
    FakeNotification.permission = 'granted';
    await expect(requestAgentNotificationPermission()).resolves.toBe('granted');
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });

  it("resolves to the browser's answer", async () => {
    FakeNotification.requestPermission = vi.fn(async () => {
      FakeNotification.permission = 'granted';
      return 'granted' as const;
    });
    await expect(requestAgentNotificationPermission()).resolves.toBe('granted');
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
  });

  it('resolves to the current permission when the request is rejected', async () => {
    FakeNotification.requestPermission = vi.fn(async () => {
      throw new DOMException('not allowed outside a gesture', 'NotAllowedError');
    });
    await expect(requestAgentNotificationPermission()).resolves.toBe('default');
  });

  it('resolves to the current permission when the request throws synchronously', async () => {
    FakeNotification.requestPermission = vi.fn(() => {
      throw new TypeError('not a function in this context');
    });
    await expect(requestAgentNotificationPermission()).resolves.toBe('default');
  });

  it("resolves to the browser's answer in the legacy callback form, which returns nothing", async () => {
    // Older Safari only reports the answer through the callback.
    FakeNotification.requestPermission = vi.fn((callback?: (value: NotificationPermission) => void) => {
      setTimeout(() => {
        FakeNotification.permission = 'denied';
        callback?.('denied');
      }, 0);
      return undefined;
    });
    const answer = requestAgentNotificationPermission();
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe('denied');
  });
});

describe('showAgentNotification', () => {
  it('does nothing and returns false without permission', async () => {
    const getRegistration = vi.fn(async () => activeRegistration().registration);
    installServiceWorker(getRegistration);
    for (const permission of ['default', 'denied'] as const) {
      FakeNotification.permission = permission;
      await expect(showAgentNotification(notice)).resolves.toBe(false);
    }
    expect(getRegistration).not.toHaveBeenCalled();
    expect(FakeNotification.created).toHaveLength(0);
  });

  it('returns false when the API is missing', async () => {
    vi.stubGlobal('Notification', undefined);
    await expect(showAgentNotification(notice)).resolves.toBe(false);
  });

  it('prefers the service worker, tagged by insight id and carrying the page to open', async () => {
    FakeNotification.permission = 'granted';
    const { registration, showNotification } = activeRegistration();
    installServiceWorker(async () => registration);

    await expect(showAgentNotification(notice)).resolves.toBe(true);

    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith(notice.title, {
      body: notice.body,
      tag: 'nuni-agent:deadline:coursework:hw-1',
      icon: '/icons/icon-192x192.png',
      data: { url: '/classroom' },
    });
    expect(FakeNotification.created).toHaveLength(0);
  });

  it('drops the notice when the caller no longer wants it after the service worker lookup', async () => {
    FakeNotification.permission = 'granted';
    let wanted = true;
    const { registration, showNotification } = activeRegistration();
    installServiceWorker(async () => {
      wanted = false;
      return registration;
    });

    await expect(showAgentNotification(notice, () => wanted)).resolves.toBe(false);
    expect(showNotification).not.toHaveBeenCalled();

    installServiceWorker(async () => {
      wanted = false;
      return null;
    });
    wanted = true;
    await expect(showAgentNotification(notice, () => wanted)).resolves.toBe(false);
    expect(FakeNotification.created).toHaveLength(0);
  });

  it('opens the home page when the notice has nowhere to go, and keeps the tag within 120 characters', async () => {
    FakeNotification.permission = 'granted';
    const { registration, showNotification } = activeRegistration();
    installServiceWorker(async () => registration);
    await showAgentNotification({ ...notice, id: 'x'.repeat(300), href: null });
    const options = showNotification.mock.calls[0]?.[1] as NotificationOptions | undefined;
    expect(options?.data).toEqual({ url: '/' });
    expect(options?.tag).toHaveLength(120);
    expect(options?.tag?.startsWith('nuni-agent:x')).toBe(true);
  });

  it.each<[string, () => void]>([
    ['there is no service worker API', () => undefined],
    ['no worker is registered', () => installServiceWorker(async () => undefined)],
    ['the worker is not active yet', () => installServiceWorker(async () => ({ active: null, showNotification: vi.fn() }))],
    ['looking up the worker rejects', () => installServiceWorker(async () => Promise.reject(new Error('sw gone')))],
    ['looking up the worker throws', () => installServiceWorker(() => {
      throw new Error('sw blocked');
    })],
    ['the worker refuses to show it', () => installServiceWorker(async () => activeRegistration(vi.fn(async () => {
      throw new TypeError('No notification permission has been granted for this origin.');
    })).registration)],
  ])('falls back to a page notification when %s', async (_label, setup) => {
    FakeNotification.permission = 'granted';
    setup();
    await expect(showAgentNotification(notice)).resolves.toBe(true);
    expect(FakeNotification.created).toHaveLength(1);
    expect(FakeNotification.created[0].title).toBe(notice.title);
    expect(FakeNotification.created[0].options).toMatchObject({ body: notice.body, tag: 'nuni-agent:deadline:coursework:hw-1', data: { url: '/classroom' } });
  });

  it('returns false and never throws when only a service worker may show notifications', async () => {
    FakeNotification.permission = 'granted';
    const Throwing = Object.assign(
      function Throwing() {
        throw new TypeError("Failed to construct 'Notification': Illegal constructor.");
      },
      { permission: 'granted' as NotificationPermission },
    );
    vi.stubGlobal('Notification', Throwing);
    installServiceWorker(async () => Promise.reject(new Error('sw gone')));
    await expect(showAgentNotification(notice)).resolves.toBe(false);
  });

  it('focuses the app, opens the page and closes the notice when a page notification is clicked', async () => {
    FakeNotification.permission = 'granted';
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    await showAgentNotification({ ...notice, href: '/#agent-note' });
    const shown = FakeNotification.created[0];

    shown.onclick?.();

    expect(focus).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe('#agent-note');
    expect(shown.close).toHaveBeenCalledTimes(1);
  });

  it('only focuses the app when the notice has no page', async () => {
    FakeNotification.permission = 'granted';
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    const before = window.location.href;
    await showAgentNotification({ ...notice, href: null });
    FakeNotification.created[0].onclick?.();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(before);
    expect(FakeNotification.created[0].close).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a protocol-relative link', `//${window.location.host}/#evil`],
    ['a backslash link browsers read as protocol-relative', `/\\${window.location.host}/#evil`],
    ['a relative fragment', '#evil'],
    ['an absolute link', `${window.location.origin}/#evil`],
  ])('never navigates to %s when clicked', async (_label, href) => {
    FakeNotification.permission = 'granted';
    vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    await showAgentNotification({ ...notice, href });
    FakeNotification.created[0].onclick?.();
    expect(window.location.hash).toBe('');
    expect(FakeNotification.created[0].close).toHaveBeenCalledTimes(1);
  });

  it('still closes the notice when focusing the window throws', async () => {
    FakeNotification.permission = 'granted';
    vi.spyOn(window, 'focus').mockImplementation(() => {
      throw new Error('focus blocked');
    });
    await showAgentNotification(notice);
    const shown = FakeNotification.created[0];
    expect(() => shown.onclick?.()).toThrow('focus blocked');
    expect(shown.close).toHaveBeenCalledTimes(1);
  });
});

describe('presence between tabs', () => {
  /** Lets an ask reach the other tab and its answer come back (two channel hops). */
  const deliver = () => vi.advanceTimersByTimeAsync(1);
  function otherTab() {
    const channel = new FakeChannel('campus-agent-presence');
    const received: unknown[] = [];
    channel.onmessage = (event) => received.push(event.data);
    return { channel, received };
  }

  it('a visible tab answers a ping with the same id', async () => {
    const stop = answerAgentPresence();
    const asker = otherTab();
    asker.channel.postMessage({ type: 'ask', id: 'ping-1' });
    await deliver();
    expect(asker.received).toEqual([{ type: 'visible', id: 'ping-1' }]);
    stop();
  });

  it('a hidden tab does not answer', async () => {
    visibility = 'hidden';
    const stop = answerAgentPresence();
    const asker = otherTab();
    asker.channel.postMessage({ type: 'ask', id: 'ping-1' });
    await deliver();
    expect(asker.received).toEqual([]);
    stop();
  });

  it('ignores messages that are not a well-formed ask', async () => {
    const stop = answerAgentPresence();
    const asker = otherTab();
    for (const data of [null, 'ask', { type: 'visible', id: 'x' }, { type: 'ask' }, { type: 'ask', id: 7 }]) asker.channel.postMessage(data);
    await deliver();
    expect(asker.received).toEqual([]);
    stop();
  });

  it('stops answering and closes its channel once stopped', async () => {
    const stop = answerAgentPresence();
    const answerer = FakeChannel.created[0];
    stop();
    expect(answerer.closed).toBe(true);
    const asker = otherTab();
    asker.channel.postMessage({ type: 'ask', id: 'ping-1' });
    await deliver();
    expect(asker.received).toEqual([]);
  });

  it('answering is a no-op when BroadcastChannel does not exist', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const stop = answerAgentPresence();
    expect(() => stop()).not.toThrow();
  });

  it('anotherAgentTabIsVisible resolves true when a visible tab answers, and closes its channel', async () => {
    const stop = answerAgentPresence();
    const seen = anotherAgentTabIsVisible();
    const asker = FakeChannel.created[1];
    await deliver();
    await expect(seen).resolves.toBe(true);
    expect(asker.closed).toBe(true);
    stop();
  });

  it('anotherAgentTabIsVisible resolves false after the wait when every other tab is hidden, and closes its channel', async () => {
    visibility = 'hidden';
    const stop = answerAgentPresence();
    let result: boolean | null = null;
    void anotherAgentTabIsVisible(400).then((value) => {
      result = value;
    });
    const asker = FakeChannel.created[1];
    await vi.advanceTimersByTimeAsync(399);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(false);
    expect(asker.closed).toBe(true);
    stop();
  });

  it('ignores an answer meant for another ask', async () => {
    const seen = anotherAgentTabIsVisible();
    const other = otherTab();
    other.channel.postMessage({ type: 'visible', id: 'someone-elses-ask' });
    await vi.advanceTimersByTimeAsync(250);
    await expect(seen).resolves.toBe(false);
  });

  it('resolves false at once when BroadcastChannel does not exist', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    await expect(anotherAgentTabIsVisible()).resolves.toBe(false);
  });

  it('resolves false when opening the channel throws', async () => {
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new DOMException('blocked', 'SecurityError');
        }
      },
    );
    await expect(anotherAgentTabIsVisible()).resolves.toBe(false);
  });

  it('resolves false and closes its channel when posting the ask throws', async () => {
    vi.spyOn(FakeChannel.prototype, 'postMessage').mockImplementation(() => {
      throw new DOMException('closed', 'InvalidStateError');
    });
    await expect(anotherAgentTabIsVisible()).resolves.toBe(false);
    expect(FakeChannel.created[0].closed).toBe(true);
    // No timer is left behind to fire later.
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('adversarial: notifications and presence', () => {
  it('returns false and shows no page notification when the permission was revoked while the worker was looked up', async () => {
    FakeNotification.permission = 'granted';
    installServiceWorker(async () => {
      // The user turns notifications off in the browser between the check and the show.
      FakeNotification.permission = 'denied';
      return activeRegistration(vi.fn(async () => {
        throw new TypeError('No notification permission has been granted for this origin.');
      })).registration;
    });
    await expect(showAgentNotification(notice)).resolves.toBe(false);
    expect(FakeNotification.created).toHaveLength(0);
  });

  it('returns false when the permission was revoked and no worker is registered', async () => {
    FakeNotification.permission = 'granted';
    installServiceWorker(async () => {
      FakeNotification.permission = 'denied';
      return undefined;
    });
    await expect(showAgentNotification(notice)).resolves.toBe(false);
    expect(FakeNotification.created).toHaveLength(0);
  });

  it('a visible tab whose channel can no longer post does not throw out of the message handler', () => {
    const stop = answerAgentPresence();
    const answerer = FakeChannel.created[0];
    answerer.close();
    expect(() => answerer.onmessage?.({ data: { type: 'ask', id: 'ping-1' } })).not.toThrow();
    stop();
  });

  it('two hidden tabs asking at once both hear "no one is looking" and leave no channel open', async () => {
    visibility = 'hidden';
    const stopA = answerAgentPresence();
    const stopB = answerAgentPresence();
    const results = Promise.all([anotherAgentTabIsVisible(), anotherAgentTabIsVisible()]);
    await vi.advanceTimersByTimeAsync(250);
    await expect(results).resolves.toEqual([false, false]);
    stopA();
    stopB();
    expect(FakeChannel.open.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
