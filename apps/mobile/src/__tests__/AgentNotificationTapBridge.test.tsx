import React from 'react';
import { act, render } from '@testing-library/react-native';

type Response = { notification: { request: { identifier: string; content: { data: unknown } } }; actionIdentifier?: string };

const mockLive: Array<(response: Response) => void> = [];
const mockLast: { value: Response | null } = { value: null };
const mockClear = jest.fn(async () => undefined);
const mockRootNavigateNested = jest.fn();
const mockRootNavigateNested2 = jest.fn();
const mockPublicNavigate = jest.fn();
const mockReady = { school: true, public: false };
const mockSchoolListeners = new Set<() => void>();
const mockPublicListeners = new Set<() => void>();

jest.mock('../services/notifications', () => ({
  addNotificationResponseReceivedListener: (listener: (response: Response) => void) => {
    mockLive.push(listener);
    return { remove: () => mockLive.splice(mockLive.indexOf(listener), 1) };
  },
  getLastNotificationResponseAsync: jest.fn(async () => mockLast.value),
  clearLastNotificationResponseAsync: () => mockClear(),
}));
jest.mock('../app/rootNavigation', () => ({
  isSchoolNavigationReady: () => mockReady.school,
  rootNavigateNested: (...args: unknown[]) => mockRootNavigateNested(...args),
  rootNavigateNested2: (...args: unknown[]) => mockRootNavigateNested2(...args),
  subscribeSchoolNavigationReady: (listener: () => void) => {
    mockSchoolListeners.add(listener);
    return () => mockSchoolListeners.delete(listener);
  },
}));
jest.mock('../app/publicNavigation', () => ({
  isPublicNavigationReady: () => mockReady.public,
  publicNavigationRef: { navigate: (...args: unknown[]) => mockPublicNavigate(...args) },
  subscribePublicNavigationReady: (listener: () => void) => {
    mockPublicListeners.add(listener);
    return () => mockPublicListeners.delete(listener);
  },
}));

import { AgentNotificationTapBridge } from '../components/agentPerception/AgentNotificationTapBridge';
import { agentMindIdentityFromScope, agentMindScopeKey, type AgentMindIdentity } from '../services/agentPerception/identity';
import { AgentPerceptionContext, type AgentPerceptionValue } from '../state/agentPerceptionContext';

const me = agentMindIdentityFromScope({ owner: 'firebase:U1', schoolId: 'pu' }) as AgentMindIdentity;
const someoneElse = agentMindIdentityFromScope({ owner: 'nuni:A9', schoolId: 'pu' }) as AgentMindIdentity;

function agentTap(identifier: string, scope = agentMindScopeKey(me), href: string | null = '/timetable', insightId = 'class:class:calc'): Response {
  return {
    notification: {
      request: {
        identifier,
        content: { data: { category: 'agent_perception_v1', scope, insightId, href, fireAt: 1, level: 'now' } },
      },
    },
  };
}

function foreignTap(identifier: string, data: unknown): Response {
  return { notification: { request: { identifier, content: { data } } } };
}

function value(patch: Partial<AgentPerceptionValue> = {}): AgentPerceptionValue {
  return { ready: true, identity: me, open: jest.fn(), ...patch } as unknown as AgentPerceptionValue;
}

function mount(context: AgentPerceptionValue | null) {
  const tree = (ctx: AgentPerceptionValue | null) => (
    <AgentPerceptionContext.Provider value={ctx}>
      <AgentNotificationTapBridge />
    </AgentPerceptionContext.Provider>
  );
  const view = render(tree(context));
  return { ...view, update: (ctx: AgentPerceptionValue | null) => view.rerender(tree(ctx)) };
}

const settle = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
});

beforeEach(() => {
  mockLive.length = 0;
  mockLast.value = null;
  mockReady.school = true;
  mockReady.public = false;
  mockSchoolListeners.clear();
  mockPublicListeners.clear();
  jest.clearAllMocks();
});

test('a cold-start tap waits until the mind is ready, then opens the page and the insight and clears the tap', async () => {
  mockLast.value = agentTap('nuni-agent.1');
  const loading = value({ ready: false });
  const view = mount(loading);
  await settle();
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(loading.open).not.toHaveBeenCalled();

  const ready = value();
  view.update(ready);
  await settle();
  expect(mockRootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalTimetable', undefined);
  expect(mockRootNavigateNested2).not.toHaveBeenCalled();
  expect(ready.open).toHaveBeenCalledWith('class:class:calc');
  expect(mockClear).toHaveBeenCalledTimes(1);
});

test('a campus tap opens through 助理 then 校園', async () => {
  mockLast.value = agentTap('nuni-agent.campus', agentMindScopeKey(me), '/dormitory', 'dorm:1');
  const ctx = value();
  mount(ctx);
  await settle();
  expect(mockRootNavigateNested2).toHaveBeenCalledWith('助理', '校園', 'Dormitory', undefined);
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(ctx.open).toHaveBeenCalledWith('dorm:1');
});

test('a messages tap opens through 我的 then 訊息', async () => {
  mockLast.value = agentTap('nuni-agent.inbox', agentMindScopeKey(me), '/messages', 'inbox:1');
  const ctx = value();
  mount(ctx);
  await settle();
  expect(mockRootNavigateNested2).toHaveBeenCalledWith('我的', '訊息', 'Notifications', undefined);
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(ctx.open).toHaveBeenCalledWith('inbox:1');
});

test('a tap waits for a navigation to be mounted, and uses the public one when that is the one there', async () => {
  mockReady.school = false;
  const ctx = value();
  mount(ctx);
  await settle();
  act(() => mockLive[0](agentTap('nuni-agent.2', agentMindScopeKey(me), '/announcements/a1', 'announcement:a1')));
  expect(ctx.open).not.toHaveBeenCalled();
  mockReady.public = true;
  act(() => mockPublicListeners.forEach((listener) => listener()));
  expect(mockPublicNavigate).toHaveBeenCalledWith('公告詳情', { id: 'a1', schoolId: 'pu' });
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(ctx.open).toHaveBeenCalledWith('announcement:a1');
});

test("a tap planned for another owner is dropped: nothing of theirs is opened", async () => {
  mockLast.value = agentTap('nuni-agent.3', agentMindScopeKey(someoneElse));
  const ctx = value();
  mount(ctx);
  await settle();
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(ctx.open).not.toHaveBeenCalled();
  // It is ours to clear: it would otherwise come back on every start.
  expect(mockClear).toHaveBeenCalledTimes(1);
});

test('the stored tap is cleared only when it is still the one handled', async () => {
  const ctx = value();
  mount(ctx);
  await settle();
  // By the time we look, the stored response is a newer tap of another feature.
  mockLast.value = foreignTap('class-reminder-9', { category: 'personal_class_occurrence', scope: 'x' });
  act(() => mockLive[0](agentTap('nuni-agent.4')));
  await settle();
  expect(ctx.open).toHaveBeenCalledTimes(1);
  expect(mockClear).not.toHaveBeenCalled();
});

test("other features' taps are never consumed, routed or cleared here", async () => {
  mockLast.value = foreignTap('class-reminder-1', { category: 'personal_class_occurrence', scope: 'x' });
  const ctx = value();
  mount(ctx);
  await settle();
  act(() => mockLive[0](foreignTap('push-1', { type: 'grade', gradeId: 'g1' })));
  await settle();
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(mockPublicNavigate).not.toHaveBeenCalled();
  expect(ctx.open).not.toHaveBeenCalled();
  expect(mockClear).not.toHaveBeenCalled();
});

test('a newer tap on something else supersedes one of ours still waiting', async () => {
  const ctx = value({ ready: false });
  const view = mount(ctx);
  await settle();
  act(() => mockLive[0](agentTap('nuni-agent.5')));
  act(() => mockLive[0](foreignTap('push-2', { type: 'grade' })));
  view.update(value());
  await settle();
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
});

test('the same tap seen live and as the stored response is handled once; a reminder with no link lands where the card is', async () => {
  const tap = agentTap('nuni-agent.6', agentMindScopeKey(me), null, 'reminder:rem_0123456789abcdef:1');
  mockLast.value = tap;
  const ctx = value();
  mount(ctx);
  act(() => mockLive[0](tap));
  await settle();
  expect(ctx.open).toHaveBeenCalledTimes(1);
  expect(mockRootNavigateNested).toHaveBeenCalledTimes(1);
  expect(mockRootNavigateNested).toHaveBeenCalledWith('我的', 'AgentPerceptionSettings', undefined);
});

test('without the provider nothing happens, and the tap is kept for when it arrives', async () => {
  mockLast.value = agentTap('nuni-agent.7');
  const view = mount(null);
  await settle();
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(mockClear).not.toHaveBeenCalled();
  const ctx = value();
  view.update(ctx);
  await settle();
  expect(ctx.open).toHaveBeenCalledWith('class:class:calc');
});
