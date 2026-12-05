import React from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import {
  TronClassSchoolAccount,
  TronClassSchoolForm,
} from '../screens/tronclass/TronClassSchoolForm';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';

jest.mock('../services/tronClassWebUiGate', () => ({
  webBrowserOpenWithPuTronClassGate: jest.fn(),
}));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: jest.fn() }));
jest.mock('../ui/aiFirst', () => ({
  aiTokens: { text: '#111', border: '#aaa', surface: '#fff', muted: '#555', ai: '#36c' },
}));
const lms = 'https://tronclass.pu.edu.tw';
const idp = 'https://identity.pu.edu.tw';
const url = lms + '/course/10/content#/homework/20';
const platform = Platform.OS;
beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'ios';
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  jest.mocked(webBrowserOpenWithPuTronClassGate).mockResolvedValue(true);
});
afterEach(() => {
  Platform.OS = platform;
});

function screen(isCurrent = () => true, itemUrl = url) {
  const onClose = jest.fn();
  let reviewed = false;
  const context = {
    account: 'A101',
    reviewed: () => reviewed,
    confirm: () => {
      reviewed = true;
    },
    clear: () => {
      reviewed = false;
    },
  };
  const view = render(
    <TronClassSchoolAccount.Provider value={context}>
      <TronClassSchoolForm
        url={itemUrl}
        title="程式設計作業"
        kind="homework"
        onClose={onClose}
        isCurrent={isCurrent}
      />
    </TronClassSchoolAccount.Provider>,
  );
  const web = () => view.getByTestId('tronclass-school-webview');
  const navigate = (target: string) => {
    let allowed: boolean | undefined;
    act(() => {
      allowed = web().props.onShouldStartLoadWithRequest({ url: target });
    });
    return allowed;
  };
  const loaded = (target: string) =>
    fireEvent(web(), 'navigationStateChange', { url: target, loading: false });
  const press = (name: string) => fireEvent.press(view.getByRole('button', { name }));
  return { ...view, web, navigate, loaded, press, context, onClose };
}

it('opens only an official top-level form, filters redirects and leaves external fallback to an explicit tap', async () => {
  const v = screen();
  expect(v.web().props.source).toEqual({ uri: url });
  expect(v.web().props.incognito).toBe(true);
  expect(v.web().props.userAgent).toBeUndefined();
  expect(v.web().props.injectedJavaScript).toBeUndefined();
  expect(v.navigate(idp + '/auth/login')).toBe(true);
  for (const target of [
    lms + '.invalid/',
    'https://bad.test@tronclass.pu.edu.tw/',
    'http://tronclass.pu.edu.tw/',
    'blob:' + lms + '/abc',
    'intent://external/',
    'file:///tmp/a',
  ]) {
    expect(v.navigate(target)).toBe(false);
  }
  fireEvent(v.web(), 'openWindow', { nativeEvent: { targetUrl: 'https://other.test/' } });
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
  await act(async () => v.press('用瀏覽器開啟原校方頁面'));
  expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledWith(url, 'student-workspace');
  expect(v.onClose).not.toHaveBeenCalled();
});

it('offers a direct return after CAS lands at the course home without refreshing an active form', () => {
  const v = screen();
  const original = v.web();
  v.loaded(idp + '/auth/login');
  expect(v.queryByRole('button', { name: '前往原作業' })).toBeNull();
  v.loaded(lms + '/course/10/content#/');
  expect(v.web()).toBe(original);
  v.press('前往原作業');
  expect(v.web()).toBe(original);
  expect(v.web().props.source.uri).toBe(url);
  v.loaded(url);
  expect(v.queryByRole('button', { name: '前往原作業' })).toBeNull();
});

it('on Android requires a visual school account check before the form and clears it on later CAS login', () => {
  Platform.OS = 'android';
  const v = screen();
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  v.press('前往校方登入以核對帳號');
  expect(v.web().props.source.uri).toBe(lms + '/login?next=/user/index');
  expect(v.web().props.incognito).toBe(false);
  expect(v.navigate(url)).toBe(false);
  expect(v.navigate(lms + '/user/index#/homework/20')).toBe(false);
  expect(v.queryByRole('button', { name: '我已在校方頁面確認為 A101，前往原項目' })).toBeNull();
  v.loaded(lms + '/user/index');
  v.press('前往校方登入或切換帳號');
  expect(v.web().props.source.uri).toBe(lms + '/login?next=/user/index');
  v.loaded(lms + '/user/index');
  v.press('我已在校方頁面確認為 A101，前往原項目');
  expect(v.context.reviewed()).toBe(true);
  expect(v.web().props.source.uri).toBe(url);
  expect(v.navigate(idp + '/auth/login')).toBe(true);
  expect(v.context.reviewed()).toBe(false);
  expect(v.navigate(url)).toBe(false);
  expect(v.web().props.source.uri).toBe(lms + '/user/index');
});

it('blocks initial targets outside the school, and drops the native page on binding expiry', () => {
  const wrong = screen(() => true, 'https://other.test/');
  expect(wrong.queryByTestId('tronclass-school-webview')).toBeNull();
  wrong.unmount();
  let live = true;
  const v = screen(() => live);
  live = false;
  expect(v.navigate(url)).toBe(false);
  expect(v.queryByTestId('tronclass-school-webview')).toBeNull();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
});
