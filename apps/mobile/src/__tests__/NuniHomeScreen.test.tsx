import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import NuniHomeScreen, { nuniGreeting } from '../screens/NuniHomeScreen';
import { mobileWorkspaceSuggestions } from '../services/workspaceEntry';

let mockRole = 'student';
let mockUid: string | null = 'A';
jest.mock('../state/auth', () => ({
  useAuth: () => ({
    user: mockUid ? { uid: mockUid } : null,
    profile: mockUid ? { uid: mockUid, role: mockRole, roleGroup: mockRole } : null,
  }),
}));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu', name: '靜宜大學' } }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

function navigation() {
  return {
    navigate: jest.fn(),
    getState: () => ({ routeNames: ['NuniHome', 'AIChat'] }),
  };
}

beforeEach(() => {
  mockRole = 'student';
  mockUid = 'A';
});

test.each([
  ['2026-12-06T21:00:00Z', '早安'],
  ['2026-12-07T02:59:00Z', '早安'],
  ['2026-12-07T03:00:00Z', '午安'],
  ['2026-12-07T09:59:00Z', '午安'],
  ['2026-12-07T10:00:00Z', '晚安'],
  ['2026-12-07T20:59:00Z', '晚安'],
])('依台北時間問候：%s → %s', (iso, greeting) => {
  expect(nuniGreeting(new Date(iso))).toBe(greeting);
});

test('第一個畫面就是問候、輸入框、語音與三個建議', () => {
  const view = render(<NuniHomeScreen navigation={navigation()} />);
  expect(view.getByRole('header')).toHaveTextContent(/^(早安|午安|晚安)，想先處理什麼？$/);
  expect(view.getByLabelText('想交給 nuni 的事')).toBeTruthy();
  expect(view.getByRole('button', { name: '開啟語音模式' })).toBeTruthy();
  const suggestions = mobileWorkspaceSuggestions('student', false);
  for (const prompt of suggestions) expect(view.getByRole('button', { name: `填入問題：${prompt}` })).toBeTruthy();
  expect(view.getByRole('button', { name: '開啟助理' })).toHaveAccessibilityState({ disabled: true });
});

test('建議只填入可編輯的草稿，不會開啟或送出', () => {
  const nav = navigation();
  const view = render(<NuniHomeScreen navigation={nav} />);
  fireEvent.press(view.getByRole('button', { name: '填入問題：下一堂課在哪裡' }));
  expect(view.getByLabelText('想交給 nuni 的事').props.value).toBe('下一堂課在哪裡');
  expect(nav.navigate).not.toHaveBeenCalled();
});

test('按送出只把草稿帶進對話，由使用者在對話中送出', () => {
  const nav = navigation();
  const view = render(<NuniHomeScreen navigation={nav} />);
  fireEvent.changeText(view.getByLabelText('想交給 nuni 的事'), '  圖書館幾點關？  ');
  fireEvent.press(view.getByRole('button', { name: '開啟助理' }));
  expect(nav.navigate).toHaveBeenCalledTimes(1);
  expect(nav.navigate).toHaveBeenCalledWith('AIChat', expect.objectContaining({
    prompt: '圖書館幾點關？',
    taskProfile: 'student',
    draftEntryId: expect.stringMatching(/^workspace-/),
  }));
  expect(view.getByLabelText('想交給 nuni 的事').props.value).toBe('');
});

test('語音模式的文字一樣只帶進對話', () => {
  const nav = navigation();
  const view = render(<NuniHomeScreen navigation={nav} />);
  fireEvent.press(view.getByRole('button', { name: '開啟語音模式' }));
  expect(view.getByTestId('nuni-voice-mode')).toBeTruthy();
  // 測試環境是原生平台：沒有語音辨識模組，改用鍵盤聽寫。
  expect(view.getByText('按鍵盤上的麥克風開始說話')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '這禮拜有哪些待交作業');
  fireEvent.press(view.getByRole('button', { name: '帶入對話' }));
  expect(view.queryByTestId('nuni-voice-mode')).toBeNull();
  expect(nav.navigate).toHaveBeenCalledWith('AIChat', expect.objectContaining({ prompt: '這禮拜有哪些待交作業' }));
});

test('關閉語音模式不會開啟對話', () => {
  const nav = navigation();
  const view = render(<NuniHomeScreen navigation={nav} />);
  fireEvent.press(view.getByRole('button', { name: '開啟語音模式' }));
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '先不要');
  fireEvent.press(view.getByRole('button', { name: '關閉語音模式' }));
  expect(view.queryByTestId('nuni-voice-mode')).toBeNull();
  expect(nav.navigate).not.toHaveBeenCalled();
});

test('教師帳號使用教師工作範例與工作身分', () => {
  mockRole = 'teacher';
  const nav = navigation();
  const view = render(<NuniHomeScreen navigation={nav} />);
  const [first] = mobileWorkspaceSuggestions('teacher', false);
  fireEvent.press(view.getByRole('button', { name: `填入問題：${first}` }));
  fireEvent.press(view.getByRole('button', { name: '開啟助理' }));
  expect(nav.navigate).toHaveBeenCalledWith('AIChat', expect.objectContaining({ prompt: first }));
  expect(nav.navigate.mock.calls[0][1].taskProfile).not.toBe('student');
});

test('換帳號時清掉上一個身分的草稿', () => {
  const nav = navigation();
  const view = render(<NuniHomeScreen navigation={nav} />);
  fireEvent.changeText(view.getByLabelText('想交給 nuni 的事'), 'A 的草稿');
  mockUid = 'B';
  view.rerender(<NuniHomeScreen navigation={nav} />);
  expect(view.getByLabelText('想交給 nuni 的事').props.value).toBe('');
});

test('今天的課表與待辦從 nuni 首頁一步可達', () => {
  const nav = navigation();
  const view = render(<NuniHomeScreen navigation={nav} />);
  fireEvent.press(view.getByRole('button', { name: '今天的課表、作業與通知' }));
  expect(nav.navigate).toHaveBeenCalledWith('Today');
});
