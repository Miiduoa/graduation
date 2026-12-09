import React from 'react';
import { View } from 'react-native';
import { act, cleanup, fireEvent, render } from '@testing-library/react-native';
import { SchoolSessionExpiredNotice } from '../components/SchoolSessionExpiredNotice';
import { hasReadySchoolSession } from '../app/SchoolSessionBoundary';

jest.mock('../state/auth', () => ({ useAuth: jest.fn() }));
jest.mock('../ui/AppActionIcon', () => ({ AppActionIcon: () => null }));

afterEach(cleanup);

const student = { uid: 'pu-student', isAnonymous: false } as never;

function schoolAuth(
  overrides: Partial<{ user: unknown; tokenExpired: boolean; signOutWithWarning: () => Promise<boolean> }> = {},
) {
  return {
    user: student,
    tokenExpired: true,
    signOutWithWarning: jest.fn(async () => true),
    ...overrides,
  } as never;
}

describe('學校連線過期提示', () => {
  test('過期的學校 session 不再就緒，提示仍會出現並說明哪些資料被鎖住', () => {
    const expired = {
      user: student,
      profile: { uid: 'pu-student', schoolId: 'pu' },
      loading: false,
      profileLoading: false,
      tokenExpired: true,
    } as never;
    // 學校分頁在過期時一定會被換成公開入口，所以提示不能依賴學校 session 就緒。
    expect(hasReadySchoolSession(expired, 'pu')).toBe(false);

    const view = render(<SchoolSessionExpiredNotice auth={schoolAuth()} />);
    expect(view.getByText('學校連線已過期')).toBeTruthy();
    expect(view.getByText(/課表、成績等學校資料已先鎖住/)).toBeTruthy();
    expect(view.getByText(/nuni 帳號與公開服務不受影響/)).toBeTruthy();
  });

  test.each([
    ['尚未過期', { tokenExpired: false }],
    ['沒有學校登入', { user: null }],
    ['匿名登入', { user: { uid: 'anon', isAnonymous: true } }],
  ])('%s時不顯示', (_label, overrides) => {
    const view = render(
      <View>
        <SchoolSessionExpiredNotice auth={schoolAuth(overrides)} />
      </View>,
    );
    expect(view.queryByTestId('school-session-expired')).toBeNull();
  });

  test('「稍後再說」只關閉提示，不清除過期狀態；重新過期時再提示', () => {
    const host = (auth: ReturnType<typeof schoolAuth>) => (
      <View>
        <SchoolSessionExpiredNotice auth={auth} />
      </View>
    );
    const view = render(host(schoolAuth()));
    fireEvent.press(view.getByRole('button', { name: '稍後再說' }));
    expect(view.queryByTestId('school-session-expired')).toBeNull();

    view.rerender(host(schoolAuth({ tokenExpired: false })));
    view.rerender(host(schoolAuth()));
    expect(view.getByTestId('school-session-expired')).toBeTruthy();
  });

  test('「重新登入」先經過未同步資料的確認；取消時留在提示', async () => {
    const signOutWithWarning = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const view = render(<SchoolSessionExpiredNotice auth={schoolAuth({ signOutWithWarning })} />);

    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '重新登入學校帳號' }));
    });
    expect(signOutWithWarning).toHaveBeenCalledTimes(1);
    expect(view.getByTestId('school-session-expired')).toBeTruthy();

    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '重新登入學校帳號' }));
    });
    expect(signOutWithWarning).toHaveBeenCalledTimes(2);
  });
});
