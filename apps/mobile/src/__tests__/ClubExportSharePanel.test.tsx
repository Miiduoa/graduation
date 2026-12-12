import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ClubExportSharePanel } from '../components/clubs/ClubExportSharePanel';

const mockShare = jest.fn();
jest.mock('../services/clubExport', () => ({ shareClubCsv: (...a: unknown[]) => mockShare(...a) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const view = {
  members: [{ id: 'a', name: '甲', role: 'member' }],
  events: [],
} as never;

beforeEach(() => mockShare.mockReset());

test('summarises loaded content before opening the share sheet (R944)', async () => {
  mockShare.mockResolvedValue(undefined);
  const onBack = jest.fn();
  const ui = render(<ClubExportSharePanel view={view} onBack={onBack} />);
  expect(ui.getByText('分享社團名冊與活動')).toBeTruthy();
  expect(ui.getByText('社員 1 人・活動 0 場')).toBeTruthy();
  expect(mockShare).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(ui.getByText('開啟分享選單')));
  await waitFor(() => expect(ui.getByText('分享選單已關閉')).toBeTruthy());
  // Closing the sheet is never reported as saved.
  expect(ui.queryByText(/已儲存/)).toBeNull();
  fireEvent.press(ui.getByText('返回社團管理'));
  expect(onBack).toHaveBeenCalled();
});

test('a share sheet that fails to open reads as an error with retry', async () => {
  mockShare.mockRejectedValue(new Error('no sheet'));
  const ui = render(<ClubExportSharePanel view={view} onBack={() => undefined} />);
  await act(async () => fireEvent.press(ui.getByText('開啟分享選單')));
  await waitFor(() => expect(ui.getByText('無法開啟分享選單，請重試')).toBeTruthy());
  expect(ui.getByText('重新開啟分享選單')).toBeTruthy();
});
