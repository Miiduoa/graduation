import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import SchoolInfoScreen from '../screens/SchoolInfoScreen';

let mockUser: { uid: string } | null = { uid: 'student-a' };
let mockSchool = { id: 'pu', name: '靜宜大學' };

jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: mockSchool }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { resolve, reject, promise };
}

function retainPress(view: ReturnType<typeof render>, label: string) {
  const labelNode = view.getByText(label);
  let current: { props?: { onPress?: () => void }; parent?: unknown } | null = labelNode;
  while (current && typeof current.props?.onPress !== 'function') {
    current = (current.parent as typeof current) ?? null;
  }
  if (!current?.props?.onPress) {
    throw new Error(`Could not retain onPress for ${label}`);
  }
  return current.props.onPress;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { uid: 'student-a' };
  mockSchool = { id: 'pu', name: '靜宜大學' };
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
});

afterEach(() => jest.restoreAllMocks());

test('shows the school header, identity card and service entries in the Figma order', async () => {
  const view = render(<SchoolInfoScreen />);
  expect(view.getByRole('header', { name: '學校資訊' })).toBeTruthy();
  expect(view.getByText('靜宜大學')).toBeTruthy();
  expect(view.getByText('Providence University')).toBeTruthy();
  expect(view.getByLabelText('學校帳號：已登入')).toBeTruthy();
  expect(view.getByRole('header', { name: '服務資訊' })).toBeTruthy();
  for (const name of ['學校課程', '校園服務', '學校連線與登入']) {
    expect(view.getByRole('button', { name })).toBeTruthy();
  }
  // Directory notes, address footnotes, source paragraphs and the housing/career block are gone.
  expect(view.queryByText(/臺中市沙鹿區臺灣大道七段200號/)).toBeNull();
  expect(view.queryByText(/學年度名錄/)).toBeNull();
  expect(view.queryByText(/這是名錄中的機構地址/)).toBeNull();
  expect(view.queryByText(/此頁提供公開聯絡方式/)).toBeNull();
  expect(view.queryByText(/請依校方網站的公告與流程辦理/)).toBeNull();
  expect(view.queryByText('資料來源')).toBeNull();
  expect(view.queryByText('住宿與職涯資訊')).toBeNull();
  expect(view.queryByText('用地圖搜尋校名與地址')).toBeNull();

  await act(async () => fireEvent.press(view.getByText('撥打學校總機')));
  expect(Linking.openURL).toHaveBeenCalledWith('tel:0426328001');

  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(Linking.openURL).toHaveBeenCalledWith('http://www.pu.edu.tw');
});

test('a guest sees the unlinked school account and a link entry instead of identity rows', () => {
  mockUser = null;
  const view = render(<SchoolInfoScreen />);
  expect(view.getByLabelText('學校帳號：尚未連結')).toBeTruthy();
  expect(view.getByRole('button', { name: '連結學校帳號' })).toBeTruthy();
  expect(view.queryByLabelText('學校帳號：已登入')).toBeNull();
  expect(view.queryByText('目前身分')).toBeNull();
});

test('offers copy instead of dial for range and extension switchboards', async () => {
  mockSchool = { id: 'chu', name: '中華大學' };
  const view = render(<SchoolInfoScreen />);
  expect(view.queryByText('撥打學校總機')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('複製學校總機')));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('(03)5374281~5');
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(view.getByText('已複製學校總機')).toBeTruthy();
  expect(view.queryByText('已複製學校總機號碼。')).toBeNull();
});

test('a failed website opening reports an error and can be retried', async () => {
  const view = render(<SchoolInfoScreen />);
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(view.getByTestId('school-info-open-failed')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(Linking.openURL).toHaveBeenLastCalledWith('http://www.pu.edu.tw');
  expect(view.queryByTestId('school-info-open-failed')).toBeNull();
});

test('keeps unknown and conflicting schools unavailable without a foreign fallback', () => {
  mockSchool = { id: 'unknown-campus', name: '未知學校' };
  const view = render(<SchoolInfoScreen />);
  expect(view.getByText('尚無這所學校的公開資料')).toBeTruthy();
  expect(view.queryByText('撥打學校總機')).toBeNull();
  expect(view.queryByText('開啟學校官方網站')).toBeNull();

  mockSchool = { id: 'pu', name: '國立清華大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.getByText('尚無這所學校的公開資料')).toBeTruthy();
  expect(view.queryByText('靜宜大學')).toBeNull();
  expect(view.queryByText('Providence University')).toBeNull();
});

test('switching schools replaces content and preserves a non-PU selection', async () => {
  const view = render(<SchoolInfoScreen />);
  expect(view.getByText('靜宜大學')).toBeTruthy();

  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.getByText('國立清華大學')).toBeTruthy();
  expect(view.queryByText('靜宜大學')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(Linking.openURL).toHaveBeenCalledWith('http://www.nthu.edu.tw');
});

test('stale open callbacks from a previous school do not open after a switch', async () => {
  const view = render(<SchoolInfoScreen />);
  fireEvent.press(view.getByText('開啟學校官方網站'));

  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.getByText('國立清華大學')).toBeTruthy();

  await act(async () => {});
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(view.queryByText('無法開啟學校連結')).toBeNull();
});

test('retained onPress after school switch does not open the previous website', async () => {
  const view = render(<SchoolInfoScreen />);
  const retained = retainPress(view, '開啟學校官方網站');

  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.getByText('國立清華大學')).toBeTruthy();

  await act(async () => {
    retained();
  });
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('retained onPress after same-ID name conflict does not open the previous contact', async () => {
  const view = render(<SchoolInfoScreen />);
  const retained = retainPress(view, '開啟學校官方網站');

  mockSchool = { id: 'pu', name: '國立清華大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.getByText('尚無這所學校的公開資料')).toBeTruthy();
  expect(view.queryByText('靜宜大學')).toBeNull();

  await act(async () => {
    retained();
  });
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('retained onPress after unmount does not open', async () => {
  const view = render(<SchoolInfoScreen />);
  const retained = retainPress(view, '開啟學校官方網站');
  view.unmount();

  await act(async () => {
    retained();
  });
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('retained callbacks ignore completion errors after account switch', async () => {
  const pending = deferred<void>();
  jest.mocked(Linking.openURL).mockImplementationOnce(() => pending.promise as Promise<void>);

  const view = render(<SchoolInfoScreen />);
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(Linking.openURL).toHaveBeenCalledWith('http://www.pu.edu.tw');

  mockUser = { uid: 'student-b' };
  view.rerender(<SchoolInfoScreen />);

  await act(async () => {
    pending.reject(new Error('offline'));
  });
  expect(view.queryByText('無法開啟學校連結')).toBeNull();

  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(view.getByText('無法開啟學校連結')).toBeTruthy();
  expect(view.getByText('請確認裝置設定後重試。')).toBeTruthy();
});

test('rejected pending open after school switch does not show error on the new screen', async () => {
  const pending = deferred<void>();
  jest.mocked(Linking.openURL).mockImplementationOnce(() => pending.promise as Promise<void>);

  const view = render(<SchoolInfoScreen />);
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));

  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.getByText('國立清華大學')).toBeTruthy();

  await act(async () => {
    pending.reject(new Error('offline'));
  });
  expect(view.queryByText('無法開啟學校連結')).toBeNull();
  expect(view.getByText('國立清華大學')).toBeTruthy();
});

test('a rejected copy falls back to a selectable number with retry (SV978)', async () => {
  mockSchool = { id: 'chu', name: '中華大學' };
  jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error('denied'));
  const view = render(<SchoolInfoScreen />);
  await act(async () => fireEvent.press(view.getByText('複製學校總機')));
  expect(view.getByText('請手動複製學校總機')).toBeTruthy();
  expect(view.getByLabelText('學校總機：(03)5374281~5')).toBeTruthy();
  expect(view.queryByText('已複製學校總機')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('重試複製')));
  expect(view.queryByText('請手動複製學校總機')).toBeNull();
  expect(view.getByText('已複製學校總機')).toBeTruthy();
});

test('a failed website opening offers a retry for the same link (SV980)', async () => {
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  const view = render(<SchoolInfoScreen />);
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(view.getByText('無法開啟學校連結')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('重試')));
  expect(Linking.openURL).toHaveBeenLastCalledWith('http://www.pu.edu.tw');
  expect(view.queryByText('無法開啟學校連結')).toBeNull();
});
