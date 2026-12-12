import AsyncStorage from '@react-native-async-storage/async-storage';

export type AppearanceMode = 'light' | 'dark' | 'system';
export const PREFERENCES_STORAGE_KEY = '@user_preferences';
const THEME_STORAGE_KEY = 'campus.themeMode.v2';

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

export async function readAppearanceMode(): Promise<AppearanceMode> {
  await pendingWrite;
  const saved = await AsyncStorage.getItem(THEME_STORAGE_KEY);
  if (isAppearanceMode(saved)) return saved;

  const raw = await AsyncStorage.getItem(PREFERENCES_STORAGE_KEY);
  if (raw) {
    const mode: unknown = JSON.parse(raw)?.appearanceMode;
    if (isAppearanceMode(mode)) return mode;
  }
  return 'system';
}

// A rapid switch back to system must be the last value on disk, even across a remount.
let pendingWrite = Promise.resolve();
export function writeAppearanceMode(mode: AppearanceMode): Promise<void> {
  const write = pendingWrite.then(() => AsyncStorage.setItem(THEME_STORAGE_KEY, mode));
  pendingWrite = write.catch(() => undefined);
  return write;
}

export const accentOptions = {
  campus: { label: '校園色', en: 'Campus', light: null, dark: null },
  lake: { label: '湖水藍', en: 'Lake', light: '#41646A', dark: '#93C8CC' },
  plum: { label: '暮紫色', en: 'Plum', light: '#665770', dark: '#D0B7DF' },
  brick: { label: '磚紅色', en: 'Brick', light: '#983F32', dark: '#EFB2A9' },
} as const;
export type Accent = keyof typeof accentOptions;
export async function readAccent(): Promise<Accent> {
  await pendingWrite;
  const saved = await AsyncStorage.getItem('campus.accent.v1');
  return saved && Object.hasOwn(accentOptions, saved) ? saved as Accent : 'campus';
}
export function writeAccent(value: Accent) {
  const write = pendingWrite.then(() => AsyncStorage.setItem('campus.accent.v1', value));
  pendingWrite = write.catch(() => undefined);
  return write;
}
