import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SyncStatusScreen } from '../screens/SyncStatusScreen';
import { deriveSyncView, syncItemName } from '../services/syncStatusView';
import * as offline from '../services/offline';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../services/offline', () => ({
  checkConnectivity: jest.fn(),
  getFailedActions: jest.fn(),
  getNetworkStatus: jest.fn(),
  getOfflineQueue: jest.fn(),
  getPendingConflicts: jest.fn(),
  processOfflineQueue: jest.fn(),
  resolveConflict: jest.fn(),
  retryFailedAction: jest.fn(),
  subscribeToConflicts: jest.fn(() => () => {}),
  subscribeToNetworkStatus: jest.fn(() => () => {}),
  subscribeToSyncEvents: jest.fn(() => () => {}),
}));

const m = jest.mocked(offline);
const item = (id: string, collection: string) =>
  ({ id, collection, type: 'update', timestamp: 0, data: {}, retryCount: 0 }) as never;

beforeEach(() => {
  jest.clearAllMocks();
  m.getNetworkStatus.mockReturnValue({ isConnected: true, isInternetReachable: true, type: 'wifi' });
  m.getOfflineQueue.mockResolvedValue([]);
  m.getFailedActions.mockResolvedValue([]);
  m.getPendingConflicts.mockReturnValue([]);
});

test('deriveSyncView 把離線、待同步、同步中、完成、失敗與衝突分開', () => {
  const base = { online: true, syncing: false, queue: [], failed: [], conflicts: 0, lastRun: null };
  const q = [{ id: 'a', collection: 'notes', type: 'update' as const, timestamp: 0 }];
  expect(deriveSyncView({ ...base, online: false })).toBe('offline');
  expect(deriveSyncView({ ...base, online: false, queue: q })).toBe('queued');
  expect(deriveSyncView({ ...base, syncing: true, queue: q })).toBe('syncing');
  expect(deriveSyncView({ ...base, lastRun: { success: 1, failed: 0, conflicts: 0, at: 1 } })).toBe(
    'success',
  );
  expect(deriveSyncView({ ...base, queue: q, lastRun: { success: 1, failed: 0, conflicts: 0, at: 1 } })).toBe(
    'queued',
  );
  expect(deriveSyncView({ ...base, failed: q })).toBe('sync-error');
  expect(deriveSyncView({ ...base, conflicts: 1, failed: q })).toBe('conflict');
  expect(deriveSyncView(base)).toBe('idle');
  expect(syncItemName({ collection: 'users/u/studyPlans', type: 'update' })).toBe('讀書安排');
  expect(syncItemName({ collection: 'x', type: 'create' })).toBe('資料變更');
});

test('離線且有待同步項目時列出項目，不顯示同步完成', async () => {
  m.getNetworkStatus.mockReturnValue({ isConnected: false, isInternetReachable: false, type: 'none' });
  m.getOfflineQueue.mockResolvedValue([item('a', 'studyNotes')]);
  render(<SyncStatusScreen />);
  expect(await screen.findByText('等待同步')).toBeTruthy();
  expect(screen.getByText('讀書筆記')).toBeTruthy();
  expect(screen.getByText('重新連線')).toBeTruthy();
  expect(screen.queryByText('同步完成')).toBeNull();
});

test('同步後仍有失敗項目時顯示同步未完成，可重試', async () => {
  m.getOfflineQueue.mockResolvedValue([item('a', 'studyPlans')]);
  render(<SyncStatusScreen />);
  m.processOfflineQueue.mockResolvedValue({ success: 0, failed: 1, conflicts: 0 });
  m.getOfflineQueue.mockResolvedValue([]);
  m.getFailedActions.mockResolvedValue([item('a', 'studyPlans')] as never);
  fireEvent.press(await screen.findByText('立即同步'));
  expect(await screen.findByText('同步未完成')).toBeTruthy();
  expect(screen.getByText('待重試')).toBeTruthy();
  expect(screen.queryByText('同步完成')).toBeNull();
  m.processOfflineQueue.mockResolvedValue({ success: 1, failed: 0, conflicts: 0 });
  m.getFailedActions.mockResolvedValue([]);
  m.retryFailedAction.mockResolvedValue(true);
  await act(async () => {
    fireEvent.press(screen.getByText('重試未完成項目'));
  });
  expect(m.retryFailedAction).toHaveBeenCalledWith('a');
  expect(await screen.findByText('同步完成')).toBeTruthy();
});

test('版本衝突需選擇保留版本，失敗時不宣稱已保留', async () => {
  m.getPendingConflicts.mockReturnValue([
    { action: item('c', 'notes'), serverData: {}, clientData: {}, conflictFields: ['body'] },
  ] as never);
  render(<SyncStatusScreen />);
  expect(await screen.findByText('選擇要保留的版本')).toBeTruthy();
  m.resolveConflict.mockRejectedValueOnce(new Error('x'));
  fireEvent.press(screen.getByText('雲端版本'));
  await act(async () => {
    fireEvent.press(screen.getByText('確認保留版本'));
  });
  expect(m.resolveConflict).toHaveBeenCalledWith('c', 'keep_server');
  expect(screen.getByText('版本沒有保留成功，請稍後再試。')).toBeTruthy();
  expect(screen.getByText('選擇要保留的版本')).toBeTruthy();
});
