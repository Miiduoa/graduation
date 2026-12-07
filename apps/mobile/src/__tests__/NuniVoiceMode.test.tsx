import React from 'react';
import { Animated } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { NuniVoiceMode } from '../components/NuniVoiceMode';
import { startBrowserSpeech } from '../services/speechInput';

type Handlers = Parameters<typeof startBrowserSpeech>[0];
const mockSession = { stop: jest.fn(), abort: jest.fn() };
let mockHandlers: Handlers | null = null;
let mockReduced = false;
jest.mock('../services/speechInput', () => ({
  speechCapability: () => 'browser',
  startBrowserSpeech: jest.fn((handlers: Handlers) => {
    mockHandlers = handlers;
    return mockSession;
  }),
}));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReduced }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockHandlers = null;
  mockReduced = false;
});

function renderVoice(overrides: Partial<React.ComponentProps<typeof NuniVoiceMode>> = {}) {
  const onSubmit = jest.fn();
  const onClose = jest.fn();
  const view = render(
    <NuniVoiceMode visible submitLabel="送出" onSubmit={onSubmit} onClose={onClose} {...overrides} />,
  );
  return { view, onSubmit, onClose };
}

test('關閉時不渲染，也不會啟動麥克風', () => {
  const view = render(
    <NuniVoiceMode visible={false} submitLabel="送出" onSubmit={jest.fn()} onClose={jest.fn()} />,
  );
  expect(view.queryByTestId('nuni-voice-mode')).toBeNull();
  expect(startBrowserSpeech).not.toHaveBeenCalled();
});

test('開啟後開始聆聽，文字即時出現，按停止後才可送出，送出只發生在使用者按下時', () => {
  const { view, onSubmit } = renderVoice();
  expect(startBrowserSpeech).toHaveBeenCalledTimes(1);
  expect(view.getByText('正在聆聽…')).toBeTruthy();
  expect(view.getByRole('button', { name: '停止聆聽' })).toBeTruthy();

  act(() => mockHandlers!.onText('圖書館幾點'));
  act(() => mockHandlers!.onText('圖書館幾點關'));
  expect(view.getByLabelText('語音轉寫內容').props.value).toBe('圖書館幾點關');
  expect(view.queryByRole('button', { name: '送出' })).toBeNull();

  fireEvent.press(view.getByRole('button', { name: '停止聆聽' }));
  expect(mockSession.stop).toHaveBeenCalledTimes(1);
  act(() => mockHandlers!.onEnd());
  // 停止聆聽不會自動送出
  expect(onSubmit).not.toHaveBeenCalled();
  expect(view.getByText('已停止聆聽，可以修改後送出')).toBeTruthy();
  expect(view.getByRole('button', { name: '繼續說' })).toBeTruthy();

  fireEvent.press(view.getByRole('button', { name: '送出' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith('圖書館幾點關');
});

test('既有草稿保留，新的語音接在後面；手動修改後再說也接在修改後的文字', () => {
  const { view } = renderVoice({ initialText: '幫我' });
  act(() => mockHandlers!.onText('查公車'));
  expect(view.getByLabelText('語音轉寫內容').props.value).toBe('幫我 查公車');
  act(() => mockHandlers!.onEnd());
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '幫我查 33 路公車');
  fireEvent.press(view.getByRole('button', { name: '繼續說' }));
  expect(startBrowserSpeech).toHaveBeenCalledTimes(2);
  act(() => mockHandlers!.onText('幾點到'));
  expect(view.getByLabelText('語音轉寫內容').props.value).toBe('幫我查 33 路公車 幾點到');
});

test('關閉語音模式會中止聆聽且不送出', () => {
  const { view, onSubmit, onClose } = renderVoice();
  act(() => mockHandlers!.onText('不要送出'));
  fireEvent.press(view.getByRole('button', { name: '關閉語音模式' }));
  expect(mockSession.abort).toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onSubmit).not.toHaveBeenCalled();
});

test('卸載時中止聆聽，之後的結果不再更新畫面', () => {
  const { view } = renderVoice();
  view.unmount();
  expect(mockSession.abort).toHaveBeenCalledTimes(1);
});

test('麥克風錯誤以提示呈現，且可以改用文字', () => {
  const { view } = renderVoice();
  act(() => mockHandlers!.onError('無法使用麥克風。請在瀏覽器允許權限，或改用文字輸入。'));
  expect(view.getByRole('alert')).toHaveTextContent('無法使用麥克風。請在瀏覽器允許權限，或改用文字輸入。');
  expect(view.getByRole('button', { name: '開始聆聽' })).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '改用打字');
  expect(view.getByRole('button', { name: '送出' })).toBeTruthy();
});

test('原生版沒有語音辨識模組時改用鍵盤聽寫，不假裝在聆聽', () => {
  const { view, onSubmit } = renderVoice({ capability: 'keyboard', submitLabel: '帶入對話' });
  expect(startBrowserSpeech).not.toHaveBeenCalled();
  expect(view.getByText('按鍵盤上的麥克風開始說話')).toBeTruthy();
  expect(view.queryByText('正在聆聽…')).toBeNull();
  expect(view.getByLabelText('語音轉寫內容').props.autoFocus).toBe(true);
  expect(view.getByRole('button', { name: '開啟鍵盤聽寫' })).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('語音轉寫內容'), '下一堂課在哪裡');
  fireEvent.press(view.getByRole('button', { name: '帶入對話' }));
  expect(onSubmit).toHaveBeenCalledWith('下一堂課在哪裡');
});

test('光點隨聆聽呼吸；減少動態時完全靜止', () => {
  const loop = jest.spyOn(Animated, 'loop');
  const moving = renderVoice();
  expect(loop).toHaveBeenCalled();
  moving.view.unmount();
  loop.mockClear();
  mockReduced = true;
  const still = renderVoice();
  expect(still.view.getByText('正在聆聽…')).toBeTruthy();
  expect(loop).not.toHaveBeenCalled();
  loop.mockRestore();
});

test('主要控制都有讀屏名稱與按鈕角色', () => {
  const { view } = renderVoice();
  expect(view.getByRole('header', { name: '語音' })).toBeTruthy();
  for (const name of ['關閉語音模式', '停止聆聽']) expect(view.getByRole('button', { name })).toBeTruthy();
  expect(view.getByTestId('nuni-voice-status').props.accessibilityLiveRegion).toBe('polite');
});
