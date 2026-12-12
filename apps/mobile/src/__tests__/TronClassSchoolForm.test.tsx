import React from 'react';
import { AppState, Platform } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { TronClassSchoolForm } from '../screens/tronclass/TronClassSchoolForm';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';

jest.mock('../services/tronClassWebUiGate', () => ({ webBrowserOpenWithPuTronClassGate: jest.fn() }));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: jest.fn() }));
jest.mock('../ui/aiFirst', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return { aiTokens: { text: '#111', border: '#aaa', surface: '#fff', bg: '#f7f8f4' },
    AIButton: ({ label, onPress, disabled, style }: { label: string; onPress(): void; disabled?: boolean; style?: object }) =>
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={style}><Text>{label}</Text></Pressable>,
    AICard: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});
const school = 'https://tronclass.pu.edu.tw';
const idp = 'https://identity.pu.edu.tw';
const url = school + '/course/10/content#/exam/20';
const platform = Platform.OS;
const now = Date.parse('2026-12-12T01:00:00Z');
let foreground: (state: string) => void;
describe('school form account review and lifetime', () => {
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(now);
  Platform.OS = 'ios';
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  jest.mocked(webBrowserOpenWithPuTronClassGate).mockResolvedValue(true);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    foreground = listener;
    return { remove: jest.fn() };
  });
});
afterEach(() => { Platform.OS = platform; jest.restoreAllMocks(); jest.useRealTimers(); });

function screen(isCurrent = () => true, itemUrl = url, account: string | null = 'A101') {
  const props = { url: itemUrl, title: '期末測驗', courseName: '資料庫管理', account,
    expiresAt: new Date(now + 60_000).toISOString(), isCurrent, onClose: jest.fn() };
  const view = render(<TronClassSchoolForm {...props} />);
  const web = () => view.getByTestId('tronclass-school-webview', { includeHiddenElements: true });
  const press = (name: string) => fireEvent.press(view.getByRole('button', { name }));
  const navigate = (target: string) => {
    let allowed: boolean | undefined;
    act(() => { allowed = web().props.onShouldStartLoadWithRequest({ url: target }); });
    return allowed;
  };
  const loaded = (target: string) => fireEvent(web(), 'navigationStateChange', { url: target, loading: false });
  const verify = () => { press('前往校方登入核對帳號'); loaded(school + '/user/index'); press('我已確認，前往原項目'); };
  return { ...view, props, web, press, navigate, loaded, verify };
}

it.each(['ios', 'android'] as const)('requires a deliberate school-account review on %s without copying session cookies', os => {
  Platform.OS = os;
  const v = screen();
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(v.getByText('目前連線帳號：帳號末三碼 101')).toBeTruthy();
  v.press('前往校方登入核對帳號');
  expect(v.web().props.source.uri).toBe(school + '/login?next=/user/index');
  expect(v.web().props.incognito).toBe(os === 'ios');
  expect(v.web().props.sharedCookiesEnabled).toBe(false);
  expect(v.web().props.thirdPartyCookiesEnabled).toBe(false);
  expect(v.web().props.userAgent).toBeUndefined();
  expect(v.web().props.injectedJavaScript).toBeUndefined();
  expect(v.getByRole('button', { name: '我已確認，前往原項目' })).toBeDisabled();
  expect(v.navigate(url)).toBe(false);
  expect(v.navigate(school + '/user/index#/exam/20')).toBe(false);
  v.loaded(school + '/user/index');
  expect(v.getByRole('button', { name: '我已確認，前往原項目' })).not.toBeDisabled();
  v.press('我已確認，前往原項目');
  expect(v.web().props.source).toEqual({ uri: url });
  expect(v.navigate(idp + '/auth/login')).toBe(true);
  expect(v.getByRole('button', { name: '我已確認，前往原項目' })).toBeDisabled();
  expect(v.navigate(url)).toBe(false);
});

it.each([
  'https://tronclass.pu.edu.tw.invalid/', 'https://bad.test@tronclass.pu.edu.tw/',
  'http://tronclass.pu.edu.tw/', 'https://tronclass.pu.edu.tw:8443/',
  'blob:https://tronclass.pu.edu.tw/a', 'intent://external/', 'file:///tmp/a', 'javascript:alert(1)',
])('blocks an untrusted navigation %s without opening an external app', target => {
  const v = screen(); v.verify();
  expect(v.navigate(target)).toBe(false);
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});

it('opens only the original clean item on an explicit browser fallback, never a CAS URL', async () => {
  const v = screen(); v.verify();
  expect(v.navigate(idp + '/auth/login?ticket=one-time-private')).toBe(true);
  fireEvent(v.web(), 'openWindow', { nativeEvent: { targetUrl: 'https://other.test/' } });
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
  await act(async () => v.press('用瀏覽器開啟原校方頁面'));
  expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledWith(url, 'student-workspace');
  expect(v.props.onClose).not.toHaveBeenCalled();
});

it.each(['https://other.test/', school + '/course/10/content#/homework/20', url + '?unexpected', school + '/user/index'])('rejects an initial target without a pinned exam %s', target => {
  const v = screen(() => true, target);
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(v.queryByRole('button', { name: '前往校方登入核對帳號' })).toBeNull();
});

it('keeps a loaded form mounted while confirming a departure and reads back only after leaving', () => {
  const v = screen(); v.verify();
  const original = v.web();
  v.press('返回課程');
  expect(v.web()).toBe(original);
  expect(v.props.onClose).not.toHaveBeenCalled();
  v.press('繼續留在校方頁面');
  expect(v.web()).toBe(original);
  expect(v.props.onClose).not.toHaveBeenCalled();
  v.press('返回課程');
  v.press('離開並查詢校方紀錄');
  expect(v.props.onClose).toHaveBeenCalledTimes(1);
});

it('returns from a clean school landing to the exact exam without remounting the form', () => {
  const v = screen(); v.verify(); const original = v.web();
  v.loaded(school + '/course/10/content#/');
  v.press('前往原測驗');
  expect(v.web()).toBe(original);
  expect(v.web().props.source.uri).toBe(url);
});

it.each(['background', 'expired', 'owner', 'flag'] as const)('retires the form on %s and refuses queued navigation or fallback', async reason => {
  let current = true;
  const v = screen(() => current); v.verify();
  const callback = v.web().props.onShouldStartLoadWithRequest;
  if (reason === 'background') act(() => foreground('background'));
  if (reason === 'expired') act(() => jest.advanceTimersByTime(60_000));
  if (reason === 'owner') { current = false; act(() => jest.advanceTimersByTime(1000)); }
  if (reason === 'flag') { jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false); act(() => jest.advanceTimersByTime(1000)); }
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  act(() => { expect(callback({ url })).toBe(false); foreground('active'); });
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});

it('masks an account change immediately and does not resurrect after A to B to A', () => {
  const v = screen(); v.verify();
  v.rerender(<TronClassSchoolForm {...v.props} account="B202" />);
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  v.rerender(<TronClassSchoolForm {...v.props} />);
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
});

it('retires a render-observed owner loss before the timer and does not resurrect the same props', () => {
  let current = true;
  const v = screen(() => current); v.verify();
  current = false;
  v.rerender(<TronClassSchoolForm {...v.props} />);
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  current = true;
  v.rerender(<TronClassSchoolForm {...v.props} />);
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
});

it('remounts a deliberate account recheck and ignores every retired native callback', () => {
  const v = screen(); v.press('前往校方登入核對帳號');
  const old = v.web().props;
  v.loaded(school + '/user/index');
  v.press('重新核對或切換帳號');
  expect(v.web().props.source.uri).toBe(school + '/login?next=/user/index');
  act(() => {
    old.onNavigationStateChange({ url: school + '/user/index', loading: false });
    old.onLoadStart({ nativeEvent: { url: school + '/user/index' } });
    old.onError();
    expect(old.onShouldStartLoadWithRequest({ url })).toBe(false);
  });
  expect(v.getByRole('button', { name: '我已確認，前往原項目' })).toBeDisabled();
  expect(v.queryByText('校方頁面載入失敗。請確認網路或改用校方支援的方式。')).toBeNull();
  v.loaded(school + '/user/index');
  expect(v.getByRole('button', { name: '我已確認，前往原項目' })).not.toBeDisabled();
});

it('retires immediately on route blur and does not reuse the form on focus', () => {
  let blur!: () => void;
  const navigation = { isFocused: () => true, addListener: (_event: string, handler: () => void) => { blur = handler; return jest.fn(); } };
  const v = render(<NavigationContext.Provider value={navigation as never}><TronClassSchoolForm
    url={url} title="期末測驗" courseName="資料庫管理" account="A101"
    expiresAt={new Date(now + 60_000).toISOString()} isCurrent={() => true} onClose={jest.fn()} /></NavigationContext.Provider>);
  fireEvent.press(v.getByRole('button', { name: '前往校方登入核對帳號' }));
  fireEvent(v.getByTestId('tronclass-school-webview'), 'navigationStateChange', { url: school + '/user/index', loading: false });
  fireEvent.press(v.getByRole('button', { name: '我已確認，前往原項目' }));
  const old = v.getByTestId('tronclass-school-webview').props;
  act(() => blur());
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  act(() => { expect(old.onShouldStartLoadWithRequest({ url })).toBe(false); });
});

it('rejects an initially background page before rendering a school login', () => {
  const prior = AppState.currentState;
  AppState.currentState = 'background';
  try {
    const v = screen();
    expect(v.queryByRole('button', { name: '前往校方登入核對帳號' })).toBeNull();
    expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  } finally { AppState.currentState = prior; }
});

it('keeps the current account-review interaction usable under Strict Effects', () => {
  const v = render(<React.StrictMode><TronClassSchoolForm
    url={url} title="期末測驗" courseName="資料庫管理" account="A101"
    expiresAt={new Date(now + 60_000).toISOString()} isCurrent={() => true} onClose={jest.fn()} /></React.StrictMode>);
  fireEvent.press(v.getByRole('button', { name: '前往校方登入核對帳號' }));
  expect(v.getByTestId('tronclass-school-webview').props.source.uri).toBe(school + '/login?next=/user/index');
  fireEvent(v.getByTestId('tronclass-school-webview'), 'navigationStateChange', { url: school + '/user/index', loading: false });
  fireEvent.press(v.getByRole('button', { name: '我已確認，前往原項目' }));
  expect(v.getByTestId('tronclass-school-webview').props.source.uri).toBe(url);
});

it('requires a real account and never substitutes a design sample', () => {
  const v = screen(() => true, url, null);
  expect(v.getByText('目前連線帳號：尚未取得校方帳號')).toBeTruthy();
  expect(v.getByRole('button', { name: '前往校方登入核對帳號' })).toBeDisabled();
});

it('removes a native load that bypasses the top-level URL callback and allows an explicit account recheck', () => {
  const v = screen(); v.press('前往校方登入核對帳號');
  fireEvent(v.web(), 'loadStart', { nativeEvent: { url: 'https://other.test/' } });
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  v.press('返回校方登入頁');
  expect(v.web().props.source.uri).toBe(school + '/login?next=/user/index');
  expect(v.getByRole('button', { name: '我已確認，前往原項目' })).toBeDisabled();
});
});
