// @vitest-environment node
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeEach, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
let handlers: Record<string, (event: Record<string, unknown>) => void>;
let fetchMock: ReturnType<typeof vi.fn>;
let skipWaiting: ReturnType<typeof vi.fn>;
let cache: { match: ReturnType<typeof vi.fn>; addAll: ReturnType<typeof vi.fn> };
let cachesMock: {
  open: ReturnType<typeof vi.fn>;
  keys: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
};
beforeEach(() => {
  handlers = {};
  fetchMock = vi.fn();
  skipWaiting = vi.fn().mockResolvedValue(undefined);
  cache = { match: vi.fn(), addAll: vi.fn().mockResolvedValue(undefined) };
  cachesMock = {
    open: vi.fn().mockResolvedValue(cache),
    keys: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue(true),
  };
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: fetchMock,
    caches: cachesMock,
    self: {
      location: { origin: 'https://campus.test' },
      addEventListener: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
      skipWaiting,
      clients: { claim: vi.fn() },
    },
  });
});
it('never intercepts API, account data fetches, or uploaded file downloads', () => {
  for (const path of ['/api/me', '/course/private?_rsc=1', '/uploads/private.pdf']) {
    const respondWith = vi.fn();
    handlers.fetch({
      request: { method: 'GET', url: `https://campus.test${path}`, mode: 'cors' },
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
  }
  expect(cachesMock.open).not.toHaveBeenCalled();
});
it('does not serve previous account pages from cache', async () => {
  const response = new Response('Current account');
  fetchMock.mockResolvedValue(response);
  const respondWith = vi.fn();
  handlers.fetch({
    request: { method: 'GET', url: 'https://campus.test/course/private', mode: 'navigate' },
    respondWith,
  });
  expect(await respondWith.mock.calls[0][0]).toBe(response);
  expect(cachesMock.open).not.toHaveBeenCalled();
});
it('returns an offline page on a failed navigation, even when cache is empty', async () => {
  fetchMock.mockRejectedValue(new Error('offline'));
  const respondWith = vi.fn();
  handlers.fetch({
    request: { method: 'GET', url: 'https://campus.test/', mode: 'navigate' },
    respondWith,
  });
  const response = await respondWith.mock.calls[0][0];
  expect(response.status).toBe(503);
  expect(await response.text()).toContain('沒有網路');
  expect(cache.match).toHaveBeenCalledWith('/offline.html');
});
it('purges legacy account and API caches when activating', async () => {
  cachesMock.keys.mockResolvedValue([
    'campus-static-v5',
    'campus-static-v4',
    'campus-static-v3',
    'campus-static-v2',
    'campus-dynamic-v1.0.0',
    'campus-api-v1.0.0',
    'other-app',
  ]);
  const waitUntil = vi.fn();
  handlers.activate({ waitUntil });
  await waitUntil.mock.calls[0][0];
  expect(cachesMock.delete.mock.calls.map(([key]) => key)).toEqual([
    'campus-static-v4',
    'campus-static-v3',
    'campus-static-v2',
    'campus-dynamic-v1.0.0',
    'campus-api-v1.0.0',
  ]);
});
it('preloads only existing public files and ignores arbitrary cache requests', async () => {
  const waitUntil = vi.fn();
  handlers.install({ waitUntil });
  await waitUntil.mock.calls[0][0];
  expect(skipWaiting).not.toHaveBeenCalled();
  const paths: string[] = cache.addAll.mock.calls[0][0];
  for (const path of paths)
    expect(readFileSync(new URL(`../../public${path}`, import.meta.url)).length).toBeGreaterThan(0);
  cache.addAll.mockClear();
  handlers.message({ data: { type: 'CACHE_URLS', urls: ['/api/me'] }, waitUntil });
  expect(cache.addAll).not.toHaveBeenCalled();
});
it('activates a waiting update only after an explicit update message', async () => {
  const waitUntil = vi.fn();
  handlers.message({ data: { type: 'SKIP_WAITING' }, waitUntil });
  await waitUntil.mock.calls[0][0];
  expect(skipWaiting).toHaveBeenCalledOnce();
});
it('opens a published grade push on the assignment instead of the transcript page', async () => {
  const openWindow = vi.fn();
  const waitUntil = vi.fn();
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: fetchMock,
    caches: cachesMock,
    self: {
      location: { origin: 'https://campus.test' },
      addEventListener: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
      skipWaiting,
      clients: {
        claim: vi.fn(),
        matchAll: vi.fn().mockResolvedValue([]),
        openWindow,
      },
    },
  });
  handlers.notificationclick({
    notification: {
      close: vi.fn(),
      data: {
        type: 'grade',
        courseId: 'cs101',
        assignmentId: 'hw-1',
        url: 'https://evil.test/phish',
      },
    },
    waitUntil,
  });
  await waitUntil.mock.calls[0][0];
  expect(openWindow).toHaveBeenCalledWith('https://campus.test/course/cs101#assignment-hw-1');
});

it('opens the assignment from a push tap instead of the course list', async () => {
  const openWindow = vi.fn();
  const waitUntil = vi.fn();
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: fetchMock,
    caches: cachesMock,
    self: {
      location: { origin: 'https://campus.test' },
      addEventListener: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
      skipWaiting,
      clients: {
        claim: vi.fn(),
        matchAll: vi.fn().mockResolvedValue([]),
        openWindow,
      },
    },
  });
  handlers.notificationclick({
    notification: {
      close: vi.fn(),
      data: {
        type: 'assignment_due',
        courseId: 'cs101',
        assignmentId: 'hw-1',
        url: 'https://evil.test/phish',
      },
    },
    waitUntil,
  });
  await waitUntil.mock.calls[0][0];
  expect(openWindow).toHaveBeenCalledWith('https://campus.test/course/cs101#assignment-hw-1');
});
it('opens the course page when an old assignment push only has a course id', async () => {
  const openWindow = vi.fn();
  const waitUntil = vi.fn();
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: fetchMock,
    caches: cachesMock,
    self: {
      location: { origin: 'https://campus.test' },
      addEventListener: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
      skipWaiting,
      clients: {
        claim: vi.fn(),
        matchAll: vi.fn().mockResolvedValue([]),
        openWindow,
      },
    },
  });
  handlers.notificationclick({
    notification: {
      close: vi.fn(),
      data: { type: 'assignment', courseId: 'cs101' },
    },
    waitUntil,
  });
  await waitUntil.mock.calls[0][0];
  expect(openWindow).toHaveBeenCalledWith('https://campus.test/course/cs101');
});
it('opens the material cabinet from a new-material push', async () => {
  const openWindow = vi.fn();
  const waitUntil = vi.fn();
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: fetchMock,
    caches: cachesMock,
    self: {
      location: { origin: 'https://campus.test' },
      addEventListener: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
      skipWaiting,
      clients: {
        claim: vi.fn(),
        matchAll: vi.fn().mockResolvedValue([]),
        openWindow,
      },
    },
  });
  handlers.notificationclick({
    notification: {
      close: vi.fn(),
      data: {
        type: 'material',
        workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
        materialId: 'cwm_33333333-3333-4333-8333-333333333333',
        url: 'https://evil.test/phish',
      },
    },
    waitUntil,
  });
  await waitUntil.mock.calls[0][0];
  expect(openWindow).toHaveBeenCalledWith(
    'https://campus.test/classroom/course/cw_11111111-1111-4111-8111-111111111111#material-cwm_33333333-3333-4333-8333-333333333333',
  );
});
it('ignores a path-like course id from a push tap', async () => {
  const openWindow = vi.fn();
  const waitUntil = vi.fn();
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: fetchMock,
    caches: cachesMock,
    self: {
      location: { origin: 'https://campus.test' },
      addEventListener: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
      skipWaiting,
      clients: {
        claim: vi.fn(),
        matchAll: vi.fn().mockResolvedValue([]),
        openWindow,
      },
    },
  });
  handlers.notificationclick({
    notification: {
      close: vi.fn(),
      data: { type: 'assignment', courseId: '..', assignmentId: 'hw-1' },
    },
    waitUntil,
  });
  await waitUntil.mock.calls[0][0];
  expect(openWindow).toHaveBeenCalledWith('https://campus.test/');
});
it('opens the gradebook when a feedback push has no assignment id', async () => {
  const openWindow = vi.fn();
  const waitUntil = vi.fn();
  vm.runInNewContext(source, {
    URL,
    Response,
    fetch: fetchMock,
    caches: cachesMock,
    self: {
      location: { origin: 'https://campus.test' },
      addEventListener: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
      skipWaiting,
      clients: {
        claim: vi.fn(),
        matchAll: vi.fn().mockResolvedValue([]),
        openWindow,
      },
    },
  });
  handlers.notificationclick({
    notification: {
      close: vi.fn(),
      data: { type: 'feedback', url: 'https://evil.test/phish' },
    },
    waitUntil,
  });
  await waitUntil.mock.calls[0][0];
  expect(openWindow).toHaveBeenCalledWith('https://campus.test/grades?tab=feedback');
});
