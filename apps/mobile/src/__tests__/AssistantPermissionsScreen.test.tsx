import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AssistantPermissionsScreen } from '../screens/AssistantPermissionsScreen';
import {
  loadAssistantWritePermissionsState,
  saveAssistantWritePermissions,
} from '../services/assistantPermissions';
import {
  createDefaultAssistantWritePermissions,
  type AssistantWritePermissions,
} from '@campus/shared/src/assistantPermissions';

jest.mock('../state/auth', () => ({
  useAuth: () => mockAuth,
}));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => null }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/assistantPermissions', () => ({
  loadAssistantWritePermissionsState: jest.fn(),
  saveAssistantWritePermissions: jest.fn(),
}));

const load = loadAssistantWritePermissionsState as jest.Mock;
const save = saveAssistantWritePermissions as jest.Mock;

let mockAuth: {
  user: { uid: string } | null;
};

const navigation = { goBack: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = { user: { uid: 'student-a' } };
  load.mockResolvedValue({
    permissions: createDefaultAssistantWritePermissions(),
    source: 'server',
  });
  save.mockResolvedValue(undefined);
});

test('lists write permission toggles defaulting off and saves changes', async () => {
  const view = render(<AssistantPermissionsScreen navigation={navigation} />);
  await waitFor(() => expect(view.getByText('送出請假申請')).toBeTruthy());
  expect(view.queryByText(/預設全部關閉/)).toBeNull();
  expect(view.queryByText(/拆待辦／設提醒/)).toBeNull();
  expect(view.getByText('建立個人待辦與提醒')).toBeTruthy();
  expect(view.getByText('存成宿舍報修備忘')).toBeTruthy();
  expect(view.queryByText(/確認後只會存成個人備忘，不會送到學校/)).toBeNull();
  expect(view.getByLabelText('存成宿舍報修備忘').props.accessibilityHint).toMatch(/確認後只會存成個人備忘/);
  expect(view.getByLabelText('送出請假申請').props.accessibilityState.checked).toBe(false);

  await act(async () => {
    fireEvent.press(view.getByLabelText('預約座位'));
  });
  await act(async () => {
    fireEvent.press(view.getByText('儲存助理權限'));
  });

  await waitFor(() => expect(save).toHaveBeenCalled());
  const saved = save.mock.calls[0][1] as AssistantWritePermissions;
  expect(saved.reserveSeat).toBe(true);
  expect(saved.submitLeaveRequest).toBe(false);
});

test('shows login prompt when signed out', () => {
  mockAuth = { user: null };
  const view = render(<AssistantPermissionsScreen navigation={navigation} />);
  expect(view.getByText('請先登入')).toBeTruthy();
});

test('unavailable permissions stay locked until an explicit retry reads the server', async () => {
  load.mockResolvedValueOnce({ permissions: createDefaultAssistantWritePermissions(), source: 'unavailable' });
  const view = render(<AssistantPermissionsScreen navigation={navigation} />);
  await view.findByText('無法讀取助理權限，已視為全部關閉。請確認網路後重試。');
  expect(view.getByLabelText('預約座位').props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByLabelText('預約座位'));
  fireEvent.press(view.getByText('儲存助理權限'));
  expect(save).not.toHaveBeenCalled();
  load.mockResolvedValueOnce({ permissions: { ...createDefaultAssistantWritePermissions(), reserveSeat: true }, source: 'server' });
  await act(async () => fireEvent.press(view.getByText('重新讀取權限')));
  expect(view.getByLabelText('預約座位').props.accessibilityState.checked).toBe(true);
  expect(view.getByLabelText('預約座位').props.accessibilityState.disabled).toBe(false);
  expect(view.queryByText('助理權限已儲存。')).toBeNull();
});

test('an uncertain save requires readback and equal readback does not invent a save receipt', async () => {
  save.mockRejectedValueOnce(new Error('response lost'));
  const view = render(<AssistantPermissionsScreen navigation={navigation} />);
  await waitFor(() => expect(view.getByLabelText('預約座位').props.accessibilityState.disabled).toBe(false));
  fireEvent.press(view.getByLabelText('預約座位'));
  await act(async () => fireEvent.press(view.getByText('儲存助理權限')));
  expect(view.getByText('尚未確認設定已儲存。請重新讀取目前權限，再決定是否調整。')).toBeTruthy();
  expect(view.getByLabelText('預約座位').props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByText('儲存助理權限'));
  expect(save).toHaveBeenCalledTimes(1);
  load.mockResolvedValueOnce({ permissions: { ...createDefaultAssistantWritePermissions(), reserveSeat: true }, source: 'server' });
  await act(async () => fireEvent.press(view.getByText('重新讀取權限')));
  expect(view.getByLabelText('預約座位').props.accessibilityState.checked).toBe(true);
  expect(view.queryByText('助理權限已儲存。')).toBeNull();
  fireEvent.press(view.getByText('儲存助理權限'));
  expect(save).toHaveBeenCalledTimes(1);
});

test('returning a toggle to the loaded value clears the unsaved state without a redundant write', async () => {
  const view = render(<AssistantPermissionsScreen navigation={navigation} />);
  await waitFor(() => expect(view.getByLabelText('預約座位').props.accessibilityState.disabled).toBe(false));
  fireEvent.press(view.getByLabelText('預約座位'));
  expect(view.getByText('尚未儲存')).toBeTruthy();
  fireEvent.press(view.getByLabelText('預約座位'));
  expect(view.queryByText('尚未儲存')).toBeNull();
  fireEvent.press(view.getByText('儲存助理權限'));
  expect(save).not.toHaveBeenCalled();
});

test('a late read from the previous school account cannot populate the new account', async () => {
  let resolveFirst!: (value: unknown) => void;
  load.mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve; }));
  const view = render(<AssistantPermissionsScreen navigation={navigation} />);
  mockAuth = { user: { uid: 'student-b' } };
  view.rerender(<AssistantPermissionsScreen navigation={navigation} />);
  await waitFor(() => expect(view.getByLabelText('預約座位').props.accessibilityState.disabled).toBe(false));
  await act(async () => resolveFirst({ permissions: { ...createDefaultAssistantWritePermissions(), reserveSeat: true }, source: 'server' }));
  expect(view.getByLabelText('預約座位').props.accessibilityState.checked).toBe(false);
  fireEvent.press(view.getByLabelText('預約座位'));
  await act(async () => fireEvent.press(view.getByText('儲存助理權限')));
  expect(save).toHaveBeenCalledWith('student-b', expect.objectContaining({ reserveSeat: true }));
});
