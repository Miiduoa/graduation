import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render } from '@testing-library/react-native';
import { CampusAssistantScreen } from '../screens/CampusAssistantScreen';
import { askCampusAssistant } from '../features/campusAssistant';

jest.mock('expo-crypto', () => ({ randomUUID: () => require('crypto').randomUUID() }));
jest.mock('../services/nuniPlanAssignmentTarget', () => ({ readNuniPlanAssignmentTarget: jest.fn() }));
jest.mock('../app/useAIOverlay', () => ({
  useAIOverlay: () => ({ visible: true, mode: 'chat', initialPrompt: '' }),
  aiOverlay: { close: jest.fn() },
}));
jest.mock('../state/nuniSession', () => ({
  ...jest.requireActual('../state/nuniSession'),
  useOptionalNuniSession: () => null,
}));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'A' } }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ selectionReady: true, selection: { schoolId: 'pu' }, school: { id: 'pu', name: '靜宜大學' } }),
}));
jest.mock('../features/campusAssistant', () => ({
  askCampusAssistant: jest.fn(),
  OnDeviceAssistantError: class OnDeviceAssistantError extends Error {},
  getOnDeviceAssistantReadiness: jest.fn(async () => ({
    available: true,
    ready: false,
    modelId: 'qwen2.5-0.5b',
    reason: '尚未下載免費模型',
  })),
}));
jest.mock('../services/campusSenseSnapshot', () => ({
  ...jest.requireActual('../services/campusSenseSnapshot'),
  refreshCampusSenseSnapshot: jest.fn(),
}));
jest.mock('../screens/AssistantClassNowHint', () => ({
  AssistantClassNowHint: ({ children }: { children: (upcoming: boolean) => React.ReactNode }) => children(false),
}));
jest.mock('../screens/LegacyAssignmentReminders', () => ({ LegacyAssignmentReminders: () => null }));
jest.mock('../services/campusAssignmentReminders', () => ({
  scheduleCampusAssignmentReminder: jest.fn(),
  cancelCampusAssignmentReminder: jest.fn(),
  getCampusAssignmentReminderStatus: jest.fn(async () => []),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const request = askCampusAssistant as jest.Mock;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  jest.clearAllMocks();
  request.mockReset();
  await AsyncStorage.clear();
});

test('語音模式的文字要按下送出才會問 nuni，且只問一次', async () => {
  request.mockResolvedValue({ content: '圖書館今天到晚上十點。', hasActions: false });
  const view = render(<CampusAssistantScreen />);
  fireEvent.press(view.getByRole('button', { name: '開啟語音模式' }));
  expect(view.getByTestId('nuni-voice-mode')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '圖書館幾點關');
  expect(request).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '送出' })));
  expect(view.queryByTestId('nuni-voice-mode')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0].messages).toEqual([{ role: 'user', content: '圖書館幾點關' }]);
  expect(view.getByText('圖書館今天到晚上十點。')).toBeTruthy();
});

test('關閉語音模式不送出，也不改動原本的草稿', () => {
  const view = render(<CampusAssistantScreen />);
  fireEvent.changeText(view.getByLabelText('詢問校園助理'), '原本的草稿');
  fireEvent.press(view.getByRole('button', { name: '開啟語音模式' }));
  expect(view.getByLabelText('語音轉寫內容').props.value).toBe('原本的草稿');
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '原本的草稿 再加一句');
  fireEvent.press(view.getByRole('button', { name: '關閉語音模式' }));
  expect(request).not.toHaveBeenCalled();
  expect(view.getByLabelText('詢問校園助理').props.value).toBe('原本的草稿');
});

test('nuni 思考時顯示存在感指示；此時語音內容只放進輸入框，不另外送出', async () => {
  const pending = deferred<{ content: string; hasActions: boolean }>();
  request.mockReturnValueOnce(pending.promise);
  const view = render(<CampusAssistantScreen />);
  fireEvent.changeText(view.getByLabelText('詢問校園助理'), '第一題');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '送出問題' })));
  expect(view.getByTestId('nuni-thinking')).toBeTruthy();

  fireEvent.press(view.getByRole('button', { name: '開啟語音模式' }));
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '第二題');
  fireEvent.press(view.getByRole('button', { name: '放進輸入框' }));
  expect(view.queryByTestId('nuni-voice-mode')).toBeNull();
  expect(view.getByLabelText('詢問校園助理').props.value).toBe('第二題');
  expect(request).toHaveBeenCalledTimes(1);

  await act(async () => pending.resolve({ content: '第一題的答案', hasActions: false }));
  expect(view.queryByTestId('nuni-thinking')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
