import { Platform } from 'react-native';
import { describeSpeechError, speechCapability, startBrowserSpeech } from '../../services/speechInput';

type Result = { isFinal: boolean; 0: { transcript: string } };
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  lang = '';
  interimResults = false;
  continuous = false;
  onresult: ((event: { results: Result[] }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = jest.fn();
  stop = jest.fn(() => this.onend?.());
  abort = jest.fn();
  constructor() {
    FakeRecognition.instances.push(this);
  }
}

const browser = window as unknown as { webkitSpeechRecognition?: unknown };

afterEach(() => {
  delete browser.webkitSpeechRecognition;
  FakeRecognition.instances = [];
  jest.restoreAllMocks();
});

function onWeb() {
  jest.replaceProperty(Platform, 'OS', 'web');
  browser.webkitSpeechRecognition = FakeRecognition;
}

test('原生版沒有語音辨識模組：改用鍵盤聽寫，不嘗試啟動', () => {
  browser.webkitSpeechRecognition = FakeRecognition;
  expect(Platform.OS).not.toBe('web');
  expect(speechCapability()).toBe('keyboard');
  expect(startBrowserSpeech({ onText: jest.fn(), onEnd: jest.fn(), onError: jest.fn() })).toBeNull();
  expect(FakeRecognition.instances).toHaveLength(0);
});

test('Web 以繁體中文即時轉寫，回報這次聆聽的完整文字', () => {
  onWeb();
  expect(speechCapability()).toBe('browser');
  const onText = jest.fn();
  const onEnd = jest.fn();
  const session = startBrowserSpeech({ onText, onEnd, onError: jest.fn() });
  const recognition = FakeRecognition.instances[0];
  expect(recognition.lang).toBe('zh-TW');
  expect(recognition.interimResults).toBe(true);
  expect(recognition.start).toHaveBeenCalled();
  recognition.onresult?.({ results: [{ isFinal: true, 0: { transcript: '圖書館' } }, { isFinal: false, 0: { transcript: '幾點關' } }] });
  expect(onText).toHaveBeenLastCalledWith('圖書館 幾點關');
  session?.stop();
  expect(onEnd).toHaveBeenCalledTimes(1);
});

test('中止後不再回報任何結果或錯誤', () => {
  onWeb();
  const onText = jest.fn();
  const onError = jest.fn();
  const session = startBrowserSpeech({ onText, onEnd: jest.fn(), onError });
  const recognition = FakeRecognition.instances[0];
  session?.abort();
  expect(recognition.abort).toHaveBeenCalled();
  recognition.onresult?.({ results: [{ isFinal: true, 0: { transcript: '太晚的結果' } }] });
  recognition.onerror?.({ error: 'network' });
  expect(onText).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

test('權限與網路錯誤轉成可行動的說明；使用者中止不算錯誤', () => {
  onWeb();
  const onError = jest.fn();
  const onEnd = jest.fn();
  startBrowserSpeech({ onText: jest.fn(), onEnd, onError });
  FakeRecognition.instances[0].onerror?.({ error: 'aborted' });
  expect(onError).not.toHaveBeenCalled();
  expect(onEnd).toHaveBeenCalledTimes(1);
  expect(describeSpeechError('not-allowed')).toBe('無法使用麥克風。請在瀏覽器允許權限，或改用文字輸入。');
  expect(describeSpeechError('no-speech')).toBe('沒有聽到聲音，請再試一次。');
  expect(describeSpeechError('network')).toBe('語音辨識暫時無法連線，請改用文字輸入。');
});

test('無法啟動時回報錯誤並回傳 null', () => {
  onWeb();
  const onError = jest.fn();
  browser.webkitSpeechRecognition = class extends FakeRecognition {
    start = jest.fn(() => {
      throw new Error('busy');
    });
  };
  expect(startBrowserSpeech({ onText: jest.fn(), onEnd: jest.fn(), onError })).toBeNull();
  expect(onError).toHaveBeenCalledWith('無法啟動語音辨識，請再試一次或使用鍵盤麥克風。');
});
