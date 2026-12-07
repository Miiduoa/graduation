/**
 * 語音輸入能力：只用執行環境已經有的能力，不加原生模組。
 *
 * - browser：Expo Web 在支援 Web Speech API 的瀏覽器上即時轉寫（與 Web 版聽寫同一套 API 與文案）。
 * - keyboard：iOS／Android 原生版目前沒有語音辨識模組與權限設定，改用系統鍵盤的聽寫鍵；
 *   文字會即時出現在輸入框，介面不假裝自己在聆聽。
 *
 * 不論哪一種，語音都只會轉成文字，不會自動送出。
 */
import { Platform } from 'react-native';

export type SpeechCapability = 'browser' | 'keyboard';

interface SpeechResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechResultEvent {
  resultIndex?: number;
  results: ArrayLike<SpeechResult>;
}
interface SpeechRecognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechConstructor = new () => SpeechRecognizer;

function browserSpeech(): SpeechConstructor | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const browser = window as unknown as {
    SpeechRecognition?: SpeechConstructor;
    webkitSpeechRecognition?: SpeechConstructor;
  };
  return browser.SpeechRecognition || browser.webkitSpeechRecognition || null;
}

export function speechCapability(): SpeechCapability {
  return browserSpeech() ? 'browser' : 'keyboard';
}

function microphonePolicyBlocked(): boolean {
  if (typeof document === 'undefined') return false;
  type Policy = { allowsFeature(feature: string): boolean };
  const doc = document as unknown as { permissionsPolicy?: Policy; featurePolicy?: Policy };
  try {
    return (doc.permissionsPolicy ?? doc.featurePolicy)?.allowsFeature('microphone') === false;
  } catch {
    return false;
  }
}

const MICROPHONE_POLICY_HELP = '這個頁面未開放麥克風。可以直接打字，或使用手機鍵盤的語音輸入。';

export function describeSpeechError(error: string): string {
  if (error === 'not-allowed' || error === 'service-not-allowed')
    return microphonePolicyBlocked()
      ? MICROPHONE_POLICY_HELP
      : '無法使用麥克風。請在瀏覽器允許權限，或改用文字輸入。';
  if (error === 'no-speech') return '沒有聽到聲音，請再試一次。';
  if (error === 'audio-capture') return '找不到可用的麥克風，請改用文字輸入。';
  if (error === 'network') return '語音辨識暫時無法連線，請改用文字輸入。';
  return '語音辨識未完成，請再試一次或改用文字輸入。';
}

export type SpeechSession = {
  /** 停止聆聽並保留已辨識的文字。 */
  stop: () => void;
  /** 立即放棄這次聆聽；之後不再回報任何結果。 */
  abort: () => void;
};

/**
 * 開始一次瀏覽器語音辨識。onText 收到的是「這次聆聽」目前的完整文字（含暫定結果）。
 * 不支援或被政策封鎖時回傳 null，並以 onError 說明原因。
 */
export function startBrowserSpeech(handlers: {
  onText: (text: string) => void;
  onEnd: () => void;
  onError: (message: string) => void;
}): SpeechSession | null {
  const Constructor = browserSpeech();
  if (!Constructor) return null;
  if (microphonePolicyBlocked()) {
    handlers.onError(MICROPHONE_POLICY_HELP);
    return null;
  }
  let active = true;
  const recognition = new Constructor();
  recognition.lang = 'zh-TW';
  recognition.interimResults = true;
  recognition.continuous = true;
  const release = () => {
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  };
  const finish = () => {
    if (!active) return;
    active = false;
    release();
    handlers.onEnd();
  };
  recognition.onresult = (event) => {
    if (!active) return;
    const parts: string[] = [];
    for (let index = 0; index < event.results.length; index += 1) {
      const transcript = event.results[index]?.[0]?.transcript?.trim();
      if (transcript) parts.push(transcript);
    }
    handlers.onText(parts.join(' ').slice(0, 1600));
  };
  recognition.onerror = (event) => {
    if (!active) return;
    const aborted = event.error === 'aborted';
    finish();
    if (!aborted) handlers.onError(describeSpeechError(event.error));
  };
  recognition.onend = finish;
  try {
    recognition.start();
  } catch {
    active = false;
    release();
    handlers.onError('無法啟動語音辨識，請再試一次或使用鍵盤麥克風。');
    return null;
  }
  return {
    stop: () => {
      if (!active) return;
      try {
        // stop() 會送出最後一段結果，再觸發 onend。
        recognition.stop();
      } catch {
        finish();
      }
    },
    abort: () => {
      if (!active) return;
      active = false;
      release();
      try {
        recognition.abort();
      } catch {
        // 這次聆聽已失效；瀏覽器無法中止也不再回報結果。
      }
    },
  };
}
