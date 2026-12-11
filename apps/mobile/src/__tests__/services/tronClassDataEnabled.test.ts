/** @jest-environment node */

// hoisted: 須在 jest.mock 工廠執行前被宣告。
// eslint-disable-next-line no-var
var mockExpoConfig: { extra: Record<string, unknown> };

jest.mock('expo-constants', () => {
  mockExpoConfig = { extra: {} };
  return {
    __esModule: true,
    default: {
      get expoConfig() {
        return mockExpoConfig;
      },
    },
  };
});

import {
  isTronClassBackendMutation,
  isTronClassDataFetchEnabled,
  isTronClassPuHostedUrl,
  isTronClassWorkspaceServerEnabled,
  setTronClassWorkspaceServerEnabled,
  tronClassBackendReadWhenDisabled,
} from '../../services/tronClassDataEnabled';

describe('tronClassDataEnabled', () => {
  beforeEach(() => {
    mockExpoConfig.extra = {};
    setTronClassWorkspaceServerEnabled(null);
  });

  test('isTronClassDataFetchEnabled defaults to false when extra omits flag', () => {
    expect(isTronClassDataFetchEnabled()).toBe(false);
  });

  test('isTronClassDataFetchEnabled is false when extra.tronClassDataEnabled is false', () => {
    mockExpoConfig.extra = { tronClassDataEnabled: false };
    expect(isTronClassDataFetchEnabled()).toBe(false);
  });

  test('isTronClassDataFetchEnabled is true when extra.tronClassDataEnabled is true', () => {
    mockExpoConfig.extra = { tronClassDataEnabled: true };
    expect(isTronClassDataFetchEnabled()).toBe(true);
  });

  test('student-workspace stays off when only tronClassWorkspaceEnabled is true', () => {
    mockExpoConfig.extra = { tronClassDataEnabled: false, tronClassWorkspaceEnabled: true };
    expect(isTronClassDataFetchEnabled()).toBe(false);
    expect(isTronClassDataFetchEnabled('legacy')).toBe(false);
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(false);
  });

  test('student-workspace stays off when both extra flags are omitted or false', () => {
    mockExpoConfig.extra = { tronClassDataEnabled: false, tronClassWorkspaceEnabled: false };
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(false);
  });

  test('student-workspace requires both the build flag and the server sign-in-options flag', () => {
    mockExpoConfig.extra = { tronClassDataEnabled: false, tronClassWorkspaceEnabled: false };
    setTronClassWorkspaceServerEnabled(true);
    expect(isTronClassWorkspaceServerEnabled()).toBe(true);
    expect(isTronClassDataFetchEnabled()).toBe(false);
    expect(isTronClassDataFetchEnabled('legacy')).toBe(false);
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(false);
    mockExpoConfig.extra = { tronClassDataEnabled: false, tronClassWorkspaceEnabled: true };
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(true);
    setTronClassWorkspaceServerEnabled(false);
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(false);
    mockExpoConfig.extra = { tronClassDataEnabled: true, tronClassWorkspaceEnabled: false };
    setTronClassWorkspaceServerEnabled(true);
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(true);
    expect(isTronClassDataFetchEnabled('legacy')).toBe(true);
  });

  test('tronClassBackendReadWhenDisabled returns null for single-object reads', () => {
    expect(tronClassBackendReadWhenDisabled('profile')).toBeNull();
    expect(tronClassBackendReadWhenDisabled('selfScore')).toBeNull();
  });

  test('tronClassBackendReadWhenDisabled returns [] for list reads', () => {
    expect(tronClassBackendReadWhenDisabled('courses')).toEqual([]);
    expect(tronClassBackendReadWhenDisabled('discussions')).toEqual([]);
  });

  test('isTronClassBackendMutation recognizes write operations', () => {
    expect(isTronClassBackendMutation('postDiscussion')).toBe(true);
    expect(isTronClassBackendMutation('courses')).toBe(false);
  });

  test('isTronClassPuHostedUrl detects PU TronClass host', () => {
    expect(isTronClassPuHostedUrl('')).toBe(false);
    expect(isTronClassPuHostedUrl('https://example.com')).toBe(false);
    expect(isTronClassPuHostedUrl('https://tronclass.pu.edu.tw/course/1')).toBe(true);
    expect(isTronClassPuHostedUrl('HTTPS://TRONCLASS.PU.EDU.TW/x')).toBe(true);
    expect(isTronClassPuHostedUrl('file:///tronclass.pu.edu.tw')).toBe(true);
  });
});
