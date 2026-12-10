import { act, renderHook, waitFor } from '@testing-library/react-native';

const mockRootNavigateNested = jest.fn(() => true);
const mockRootNavigateNested2 = jest.fn(() => true);
const mockApply = jest.fn(() => true);
const mockResolve = jest.fn();
const mockClear = jest.fn(async () => undefined);
const listeners: Array<(response: unknown) => void> = [];

jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: (...args: unknown[]) => mockRootNavigateNested(...args),
  rootNavigateNested2: (...args: unknown[]) => mockRootNavigateNested2(...args),
  rootNavigationRef: { isReady: () => true },
  isSchoolNavigationReady: () => true,
  subscribeSchoolNavigationReady: (listener: () => void) => {
    listener();
    return () => undefined;
  },
}));
jest.mock('../utils/applyNotificationDestination', () => ({
  applyNotificationDestination: (...args: unknown[]) => mockApply(...args),
}));
jest.mock('../utils/notificationDestination', () => ({
  resolveNotificationDestination: (...args: unknown[]) => mockResolve(...args),
}));
jest.mock('../services/notifications', () => ({
  addNotificationResponseReceivedListener: (cb: (response: unknown) => void) => {
    listeners.push(cb);
    return { remove: jest.fn() };
  },
  clearLastNotificationResponseAsync: () => mockClear(),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  syncPushTokenForUser: jest.fn(async () => null),
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
}));

import * as notices from '../services/notifications';
import { navigateFromNotificationData, usePushNotifications } from '../app/usePushNotifications';

const agentData = {
  category: 'agent_perception_v1',
  scope: JSON.stringify({ owner: 'firebase:alice', schoolId: 'pu' }),
  insightId: 'class:class:calc',
  href: '/timetable',
  fireAt: 1,
  level: 'now',
};
const agentResponse = {
  notification: { request: { identifier: 'nuni-agent.abc', content: { data: agentData } } },
  actionIdentifier: 'default',
};

beforeEach(() => {
  jest.clearAllMocks();
  listeners.length = 0;
  jest.mocked(notices.getLastNotificationResponseAsync).mockReset().mockResolvedValue(null);
  mockResolve.mockReturnValue({ ok: false, code: 'unknown', reason: '' });
});

test('an agent payload never reaches the 訊息 fallback through navigateFromNotificationData', () => {
  expect(navigateFromNotificationData(agentData, 'student', 'pu', 'alice')).toBe(false);
  expect(mockResolve).not.toHaveBeenCalled();
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(mockRootNavigateNested2).not.toHaveBeenCalled();
});

test('a live tap on an agent alarm is left to its own bridge: not routed, not cleared', async () => {
  renderHook(() => usePushNotifications({ current: null }, 'alice', 'student', 'pu'));
  await waitFor(() => expect(listeners.length).toBeGreaterThan(0));
  jest.mocked(notices.getLastNotificationResponseAsync).mockResolvedValue(agentResponse as never);
  await act(async () => {
    listeners[listeners.length - 1]!(agentResponse);
  });
  expect(mockResolve).not.toHaveBeenCalled();
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(mockRootNavigateNested2).not.toHaveBeenCalled();
  expect(mockApply).not.toHaveBeenCalled();
  expect(mockClear).not.toHaveBeenCalled();
});

test('a cold-start agent tap is left alone too, while a school push still lands on 訊息', async () => {
  jest.mocked(notices.getLastNotificationResponseAsync).mockResolvedValue(agentResponse as never);
  renderHook(() => usePushNotifications({ current: null }, 'alice', 'student', 'pu'));
  await waitFor(() => expect(notices.getLastNotificationResponseAsync).toHaveBeenCalled());
  await act(async () => {
    await Promise.resolve();
  });
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
  expect(mockRootNavigateNested2).not.toHaveBeenCalled();
  expect(mockClear).not.toHaveBeenCalled();

  await act(async () => {
    listeners[listeners.length - 1]!({
      notification: { request: { identifier: 'push-1', content: { data: { type: 'unknown' } } } },
    });
  });
  expect(mockRootNavigateNested2).toHaveBeenCalledWith('我的', '訊息', 'Notifications');
  expect(mockRootNavigateNested).not.toHaveBeenCalled();
});
