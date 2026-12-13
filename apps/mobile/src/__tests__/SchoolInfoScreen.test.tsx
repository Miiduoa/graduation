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
  // Directory notes, address footnotes and source paragraphs are gone; the address and the
  // switchboard number are announced with their entries instead of printed as captions.
  expect(view.queryByText(/臺中市沙鹿區臺灣大道七段200號/)).toBeNull();
  expect(view.queryByText(/學年度名錄/)).toBeNull();
  expect(view.queryByText(/這是名錄中的機構地址/)).toBeNull();
  expect(view.queryByText(/此頁提供公開聯絡方式/)).toBeNull();
  expect(view.queryByText(/請依校方網站的公告與流程辦理/)).toBeNull();
  expect(view.queryByText('資料來源')).toBeNull();
  expect(view.queryByText('住宿與職涯資訊')).toBeNull();
  expect(view.getByRole('button', { name: '撥打學校總機' }).props.accessibilityHint).toBe(
    '(04)26328001',
  );

  await act(async () => fireEvent.press(view.getByText('撥打學校總機')));
  expect(Linking.openURL).toHaveBeenCalledWith('tel:0426328001');

  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(Linking.openURL).toHaveBeenCalledWith('http://www.pu.edu.tw');

  const mapsRow = view.getByRole('button', { name: '用地圖搜尋校名與地址' });
  expect(mapsRow.props.accessibilityHint).toMatch(/臺中市沙鹿區臺灣大道七段200號/);
  await act(async () => fireEvent.press(view.getByText('用地圖搜尋校名與地址')));
  const maps = new URL(String(jest.mocked(Linking.openURL).mock.calls.at(-1)?.[0]));
  expect(maps.origin + maps.pathname).toBe('https://www.google.com/maps/search/');
  expect(maps.searchParams.get('query')).toContain('靜宜大學');
  expect(maps.searchParams.get('query')).not.toMatch(/-?\d+\.\d+,-?\d+\.\d+/);
});

test('current school information retains official housing and career links with retry', async () => {
  mockSchool = { id: 'ncku', name: '國立成功大學' };
  const view = render(<SchoolInfoScreen />);
  // The source is announced, not printed as a caption under the row.
  expect(view.queryByText(/來源：/)).toBeNull();
  expect(view.getByRole('button', { name: '前往成大住宿服務組' }).props.accessibilityHint).toMatch(
    /來源：國立成功大學住宿服務組公開網站/,
  );
  await act(async () => fireEvent.press(view.getByText('前往成大住宿服務組')));
  expect(Linking.openURL).toHaveBeenLastCalledWith('https://housing-osa.ncku.edu.tw/');

  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  await act(async () => fireEvent.press(view.getByText('前往成大生涯發展與就業輔導組')));
  expect(view.getByRole('alert')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('前往成大生涯發展與就業輔導組')));
  expect(Linking.openURL).toHaveBeenLastCalledWith('https://grad-osa.ncku.edu.tw/');
  expect(view.queryByRole('alert')).toBeNull();
});

test('schools without verified service links keep their own website and no foreign fallback', () => {
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  const view = render(<SchoolInfoScreen />);
  expect(view.getByText('開啟學校官方網站')).toBeTruthy();
  expect(view.queryByText(/前往.*住宿/)).toBeNull();
  expect(view.queryByText(/前往.*職涯/)).toBeNull();
});

test('official service callbacks are invalidated when the selected school changes', async () => {
  const view = render(<SchoolInfoScreen />);
  const retained = retainPress(view, '前往靜宜住宿服務組');
  mockSchool = { id: 'ntu', name: '國立臺灣大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.queryByText('前往靜宜住宿服務組')).toBeNull();
  expect(
    view.getByRole('button', { name: '前往臺大學生專區（住宿資訊入口）' }).props.accessibilityHint,
  ).toMatch(/請在臺大學生專區查找住宿相關資訊。/);
  await act(async () => retained());
  expect(Linking.openURL).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('前往臺大學生專區（住宿資訊入口）')));
  expect(Linking.openURL).toHaveBeenCalledWith('https://www.ntu.edu.tw/student.html');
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
  expect(view.getByRole('button', { name: '複製學校總機' }).props.accessibilityHint).toBe(
    '(03)5374281~5',
  );
  await act(async () => fireEvent.press(view.getByText('複製學校總機')));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('(03)5374281~5');
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(view.getByText('已複製學校總機號碼。')).toBeTruthy();
});

test('a failed website opening reports an error and can be retried', async () => {
  const view = render(<SchoolInfoScreen />);
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(view.getByRole('alert')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(Linking.openURL).toHaveBeenLastCalledWith('http://www.pu.edu.tw');
  expect(view.queryByRole('alert')).toBeNull();
});

test('keeps unknown and conflicting schools unavailable without a foreign fallback', () => {
  mockSchool = { id: 'unknown-campus', name: '未知學校' };
  const view = render(<SchoolInfoScreen />);
  expect(view.getByText('學校資料尚未提供')).toBeTruthy();
  expect(view.queryByText('撥打學校總機')).toBeNull();
  expect(view.queryByText('開啟學校官方網站')).toBeNull();
  expect(view.queryByText('用地圖搜尋校名與地址')).toBeNull();

  mockSchool = { id: 'pu', name: '國立清華大學' };
  view.rerender(<SchoolInfoScreen />);
  expect(view.getByText('學校資料尚未提供')).toBeTruthy();
  expect(view.queryByText('靜宜大學')).toBeNull();
  expect(view.queryByText('Providence University')).toBeNull();
  expect(view.queryByText('前往靜宜住宿服務組')).toBeNull();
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
  expect(view.queryByText('無法開啟連結')).toBeNull();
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
  expect(view.getByText('學校資料尚未提供')).toBeTruthy();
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
  expect(view.queryByText('無法開啟連結')).toBeNull();

  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(view.getByText('無法開啟連結，請確認裝置設定後重試。')).toBeTruthy();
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
  expect(view.queryByText('無法開啟連結')).toBeNull();
  expect(view.getByText('國立清華大學')).toBeTruthy();
});

test('a rejected copy falls back to a selectable number with retry (SV978)', async () => {
  mockSchool = { id: 'chu', name: '中華大學' };
  jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error('denied'));
  const view = render(<SchoolInfoScreen />);
  await act(async () => fireEvent.press(view.getByText('複製學校總機')));
  expect(view.getByText('請手動複製學校總機')).toBeTruthy();
  expect(view.getByLabelText('學校總機：(03)5374281~5')).toBeTruthy();
  expect(view.queryByText('已複製學校總機號碼。')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('重試複製')));
  expect(view.queryByText('請手動複製學校總機')).toBeNull();
  expect(view.getByText('已複製學校總機號碼。')).toBeTruthy();
});

test('a failed website opening offers a retry for the same link (SV980)', async () => {
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('offline'));
  const view = render(<SchoolInfoScreen />);
  await act(async () => fireEvent.press(view.getByText('開啟學校官方網站')));
  expect(view.getByText('無法開啟連結，請確認裝置設定後重試。')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('重試')));
  expect(Linking.openURL).toHaveBeenLastCalledWith('http://www.pu.edu.tw');
  expect(view.queryByText('無法開啟連結，請確認裝置設定後重試。')).toBeNull();
});
