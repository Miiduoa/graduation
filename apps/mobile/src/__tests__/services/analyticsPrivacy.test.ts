import AsyncStorage from '@react-native-async-storage/async-storage';

const mockNativeFactory = jest.fn(() => ({ logEvent: jest.fn(), setUserId: jest.fn(), setUserProperties: jest.fn() }));
jest.mock('@react-native-firebase/analytics', () => ({ __esModule: true, default: mockNativeFactory }));

type Module = typeof import('../../services/analytics');
let moduleUnderTest: Module;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.isolateModules(() => { moduleUnderTest = require('../../services/analytics'); });
});
afterEach(() => { jest.useRealTimers(); });

test('startup removes the old queue without reading events, scheduling uploads or loading the SDK', async () => {
  expect(moduleUnderTest.ANALYTICS_COLLECTION_ENABLED).toBe(false);
  expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@analytics_queue');
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  jest.advanceTimersByTime(90_000);
  expect(jest.getTimerCount()).toBe(0);
  expect(mockNativeFactory).not.toHaveBeenCalled();
});

test('legacy configuration and all identity/event entry points cannot enable collection', async () => {
  const { analytics, trackEvent, useAnalytics } = moduleUnderTest;
  analytics.configure({ enabled: true, debugMode: false, batchSize: 1, userId: 'private-user' });
  analytics.setEnabled(true);
  analytics.setUserId('private-user');
  analytics.setFirebaseUserId('private-user');
  analytics.setUserProperty('schoolId', 'private-school');
  analytics.setUserProperties({ userId: 'private-user', schoolId: 'private-school' });
  analytics.setFirebaseUserProperties({ role: 'student' });
  analytics.logScreenView('Profile', 'Account');
  analytics.logSearch('private search');
  analytics.logError('private error', 'private detail');
  analytics.logPurchase('private-order', 100);
  analytics.logEvent('private-event', { data: 'private' });
  trackEvent('private-notification', { lookup: 'private' });
  expect(useAnalytics()).toBe(analytics);
  await analytics.flush();
  analytics.setEnabled(false);
  analytics.destroy();
  jest.advanceTimersByTime(90_000);
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(mockNativeFactory).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});

test('failure to remove a legacy queue never causes a read, retry upload or user-visible error', async () => {
  (AsyncStorage.removeItem as jest.Mock).mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(moduleUnderTest.analytics.flush()).resolves.toBeUndefined();
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(mockNativeFactory).not.toHaveBeenCalled();
});
