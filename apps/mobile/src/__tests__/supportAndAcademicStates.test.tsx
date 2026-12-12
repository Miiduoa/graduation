import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { addDoc } from 'firebase/firestore';

jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'u1@example.test' } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'school-a' } }) }));
jest.mock('../firebase', () => ({ getDb: () => ({}) }));
jest.mock('../state/theme', () => ({
  useTheme: () => require('../ui/theme').theme,
  useThemeMode: () => ({ mode: 'light' }),
}));
jest.mock('firebase/firestore', () => ({
  addDoc: jest.fn(),
  collection: jest.fn(() => ({})),
  serverTimestamp: jest.fn(() => 'ts'),
}));
jest.mock('expo-device', () => ({ deviceName: 'test', modelName: 'test', brand: 'test', isDevice: false }));
jest.mock('../services/release', () => ({ getLegalUrl: () => null }));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassPuHostedUrl: () => false }));
jest.mock('../services/tronClassWebUiGate', () => ({
  linkingOpenWithPuTronClassGate: jest.fn(async () => true),
}));

import { BugReportScreen } from '../screens/BugReportScreen';
import { HelpScreen } from '../screens/HelpScreen';
import { AcademicAccessDenied } from '../screens/AcademicScreen';

function fillBugReport(view: ReturnType<typeof render>) {
  fireEvent.changeText(view.getByPlaceholderText('簡短描述問題'), '課表沒有更新');
  fireEvent.changeText(view.getByPlaceholderText('請詳細描述您遇到的問題'), '重新整理後仍是舊資料');
}

test('a bug report shows 已送出 only after the write resolves, and keeps the draft when it fails', async () => {
  jest.mocked(addDoc).mockRejectedValueOnce(new Error('unavailable'));
  const view = render(<BugReportScreen navigation={{ goBack: jest.fn() }} />);
  expect(view.getByText('回報操作問題')).toBeTruthy();
  fillBugReport(view);
  await act(async () => fireEvent.press(view.getByText('提交回報')));
  expect(view.getByText('問題回報未能提交')).toBeTruthy();
  expect(view.getByText('請稍後重試，內容仍保留。')).toBeTruthy();
  expect(view.queryByText('問題回報已送出')).toBeNull();
  expect(view.getByPlaceholderText('簡短描述問題').props.value).toBe('課表沒有更新');

  jest.mocked(addDoc).mockResolvedValueOnce({ id: 'r1' } as never);
  await act(async () => fireEvent.press(view.getByText('重試提交')));
  expect(view.getByText('問題回報已送出')).toBeTruthy();
  expect(view.queryByText(/感謝/)).toBeNull();
});

test('help has no intro blurbs and says plainly when no documentation link exists', () => {
  const view = render(<HelpScreen navigation={{ navigate: jest.fn() }} />);
  expect(view.queryByText(/遇到操作問題或有改善建議/)).toBeNull();
  fireEvent.press(view.getByText('使用文件'));
  expect(view.getByText('使用文件連結尚未提供')).toBeTruthy();
  fireEvent.changeText(view.getByPlaceholderText('輸入關鍵字，例如通知、帳號'), 'zzzz-no-match');
  expect(view.getByText('找不到相關說明')).toBeTruthy();
  expect(view.queryByText(/換個關鍵字試試/)).toBeNull();
});

test('an identity without academic permission sees the denied state, not an error', () => {
  const view = render(<AcademicAccessDenied />);
  expect(view.getByText('此身分無法開啟學業總覽')).toBeTruthy();
  expect(view.getByText('目前工作身分尚未獲授權使用學業總覽。')).toBeTruthy();
  // The guarded route has no stack header: the panel itself must offer a way out.
  expect(view.getByText('返回')).toBeTruthy();
});
