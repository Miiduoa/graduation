'use client';

export type StudyWorkloadPreferencesScope = { owner: string; schoolId: string };
export type StudyWorkloadSettings = {
  fromTime: string;
  toTime: string;
  dailyBudgetMinutes: number;
  sessionMinutes: number;
};
export type StudyWorkloadPreferences = StudyWorkloadSettings & { estimates: Record<string, number> };
export type StudyWorkloadPreferencePatch =
  | { settings: StudyWorkloadSettings }
  | { estimate: { key: string; minutes: number } };
export type StudyWorkloadPreferenceSnapshot = { raw: string | null; value: StudyWorkloadPreferences };

const PREFIX = 'campus.study-workload-preferences.v1:';
const CHANGED = 'campus:study-workload-preferences-changed';
const MAX_ESTIMATES = 100;
const MAX_BYTES = 64 * 1024;

export const defaultStudyWorkloadPreferences = (): StudyWorkloadPreferences => ({
  fromTime: '18:00', toTime: '22:00', dailyBudgetMinutes: 120, sessionMinutes: 30, estimates: {},
});
const invalid = (): never => { throw new Error('已保存的安排設定無法讀取，請重新輸入；原有設定仍保留。'); };
const integer = (value: unknown, min: number, max: number): value is number =>
  Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;

function exact(raw: unknown, fields: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) return invalid();
  const keys = Reflect.ownKeys(raw);
  if (keys.length !== fields.length || keys.some(key => typeof key !== 'string' || !fields.includes(key))) return invalid();
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, field);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return invalid();
    result[field] = descriptor.value;
  }
  return result;
}

export function studyWorkloadPreferencesKey(scope: StudyWorkloadPreferencesScope): string {
  const value = exact(scope, ['owner', 'schoolId']);
  if (typeof value.owner !== 'string' || !/^platform:[A-Za-z0-9_-]{1,128}$/.test(value.owner) ||
      typeof value.schoolId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value.schoolId) ||
      value.schoolId === 'personal') return invalid();
  return PREFIX + [value.owner, value.schoolId].map(encodeURIComponent).join(':');
}

export function parseStudyWorkloadSettings(raw: unknown): StudyWorkloadSettings {
  const value = exact(raw, ['fromTime', 'toTime', 'dailyBudgetMinutes', 'sessionMinutes']);
  if (typeof value.fromTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.fromTime) ||
      typeof value.toTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.toTime) ||
      value.fromTime >= value.toTime || !integer(value.dailyBudgetMinutes, 1, 480) ||
      !integer(value.sessionMinutes, 5, 120)) return invalid();
  return { fromTime: value.fromTime, toTime: value.toTime,
    dailyBudgetMinutes: value.dailyBudgetMinutes, sessionMinutes: value.sessionMinutes };
}

function estimateKey(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 250) return invalid();
  try {
    const parts: unknown = JSON.parse(raw);
    if (!Array.isArray(parts) || JSON.stringify(parts) !== raw) return invalid();
    const nuni = parts.length === 3 &&
      typeof parts[0] === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(parts[0]) &&
      ['assignment', 'quiz'].includes(String(parts[1])) &&
      typeof parts[2] === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(parts[2]);
    const school = parts.length === 5 && parts[0] === 'tronclass' &&
      typeof parts[1] === 'string' && /^[a-f0-9]{32}$/.test(parts[1]) &&
      integer(parts[2], 1, Number.MAX_SAFE_INTEGER) && parts[3] === 'assignment' &&
      integer(parts[4], 1, Number.MAX_SAFE_INTEGER);
    if (!nuni && !school) return invalid();
    return raw;
  } catch { return invalid(); }
}

function store(): Storage {
  try { return window.localStorage; }
  catch { throw new Error('目前無法保存安排設定，仍可手動輸入並預覽。'); }
}
function readRaw(storage: Storage, key: string): string | null {
  try { return storage.getItem(key); }
  catch { throw new Error('目前無法讀取安排設定，仍可手動輸入並預覽。'); }
}
function parse(raw: string | null, scope: StudyWorkloadPreferencesScope): StudyWorkloadPreferences {
  if (raw === null) return defaultStudyWorkloadPreferences();
  try {
    if (new TextEncoder().encode(raw).length > MAX_BYTES) return invalid();
    const value = exact(JSON.parse(raw), ['version', 'owner', 'schoolId', 'settings', 'estimates']);
    if (value.version !== 1 || value.owner !== scope.owner || value.schoolId !== scope.schoolId ||
        !value.estimates || typeof value.estimates !== 'object' || Array.isArray(value.estimates)) return invalid();
    const entries = Object.entries(value.estimates);
    if (entries.length > MAX_ESTIMATES) return invalid();
    const estimates: Record<string, number> = {};
    for (const [key, minutes] of entries) {
      if (!integer(minutes, 1, 480)) return invalid();
      estimates[estimateKey(key)] = minutes;
    }
    return { ...parseStudyWorkloadSettings(value.settings), estimates };
  } catch { return invalid(); }
}

export function readStudyWorkloadPreferences(scope: StudyWorkloadPreferencesScope): StudyWorkloadPreferenceSnapshot {
  const key = studyWorkloadPreferencesKey(scope), raw = readRaw(store(), key);
  return { raw, value: parse(raw, scope) };
}

export class StudyWorkloadPreferencesChanged extends Error {
  constructor() { super('另一個分頁已更新安排設定，請載入最新設定後重新預覽。'); }
}
function requireActive(active: () => boolean) {
  if (!active()) throw new Error('登入或校園範圍已變更，設定更新已停止。');
}

/** Settings contain user-entered estimates only, never selections, credentials or action proofs. */
export async function saveStudyWorkloadPreferences(
  scope: StudyWorkloadPreferencesScope,
  expected: string | null,
  patch: StudyWorkloadPreferencePatch,
  active: () => boolean,
  writer?: symbol,
): Promise<StudyWorkloadPreferenceSnapshot> {
  const key = studyWorkloadPreferencesKey(scope);
  requireActive(active);
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('目前瀏覽器無法安全保存安排設定，仍可手動輸入並預覽。');
  return navigator.locks.request(key, () => {
    requireActive(active);
    const storage = store(), previous = readRaw(storage, key);
    if (previous !== expected) throw new StudyWorkloadPreferencesChanged();
    const value = parse(previous, scope);
    if ('settings' in patch) Object.assign(value, parseStudyWorkloadSettings(patch.settings));
    else {
      const target = estimateKey(patch.estimate.key);
      if (!integer(patch.estimate.minutes, 1, 480)) return invalid();
      delete value.estimates[target];
      value.estimates[target] = patch.estimate.minutes;
      while (Object.keys(value.estimates).length > MAX_ESTIMATES)
        delete value.estimates[Object.keys(value.estimates)[0]];
    }
    const { estimates, ...settings } = value;
    const raw = JSON.stringify({ version: 1, ...scope, settings, estimates });
    if (new TextEncoder().encode(raw).length > MAX_BYTES) return invalid();
    if (raw !== previous) {
      try { storage.setItem(key, raw); }
      catch { throw new Error('這次安排設定尚未保存，仍可使用目前輸入預覽。'); }
      requireActive(active);
      if (readRaw(storage, key) !== raw) throw new StudyWorkloadPreferencesChanged();
      window.dispatchEvent(new CustomEvent(CHANGED, { detail: { key, writer } }));
    }
    return { raw, value };
  });
}

export function subscribeStudyWorkloadPreferences(
  scope: StudyWorkloadPreferencesScope, changed: () => void, writer?: symbol,
): () => void {
  const key = studyWorkloadPreferencesKey(scope);
  const receive = (event: StorageEvent) => { if (event.key === null || event.key === key) changed(); };
  const local = (event: Event) => {
    const detail = (event as CustomEvent<{ key?: unknown; writer?: unknown }>).detail;
    if (detail?.key === key && detail.writer !== writer) changed();
  };
  window.addEventListener('storage', receive);
  window.addEventListener(CHANGED, local);
  return () => { window.removeEventListener('storage', receive); window.removeEventListener(CHANGED, local); };
}
