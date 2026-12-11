import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  readStudyWorkloadPreferences, saveStudyWorkloadPreferences, studyWorkloadPreferencesKey,
  subscribeStudyWorkloadPreferences,
} from './studyWorkloadPreferences';

const scope = { owner: 'platform:alice', schoolId: 'pu' };
const task = JSON.stringify(['course-a', 'assignment', 'report']);
const settings = { fromTime: '17:30', toTime: '21:30', dailyBudgetMinutes: 90, sessionMinutes: 25 };
beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: vi.fn(async (_key: string, action: () => unknown) => action()),
  } });
});
afterEach(() => vi.restoreAllMocks());

it('keeps source estimates and settings, without retaining selections, tokens or calendar data', async () => {
  const first = await saveStudyWorkloadPreferences(scope, null, { estimate: { key: task, minutes: 90 } }, () => true);
  await saveStudyWorkloadPreferences(scope, first.raw, { settings }, () => true);
  const saved = readStudyWorkloadPreferences(scope);
  expect(saved.value).toEqual({ ...settings, estimates: { [task]: 90 } });
  expect(Object.keys(JSON.parse(saved.raw!))).toEqual(['version', 'owner', 'schoolId', 'settings', 'estimates']);
});

it.each([{ owner: 'platform:bob', schoolId: 'pu' }, { owner: 'platform:alice', schoolId: 'nthu' }])(
  'isolates saved preferences from another account or school: %j', async other => {
    await saveStudyWorkloadPreferences(scope, null, { estimate: { key: task, minutes: 90 } }, () => true);
    expect(readStudyWorkloadPreferences(other).value.estimates).toEqual({});
    expect(studyWorkloadPreferencesKey(other)).not.toBe(studyWorkloadPreferencesKey(scope));
  },
);

it('does not replace a newer write from another tab with a stale snapshot', async () => {
  const original = readStudyWorkloadPreferences(scope);
  await saveStudyWorkloadPreferences(scope, original.raw, { settings }, () => true);
  await expect(saveStudyWorkloadPreferences(scope, original.raw,
    { estimate: { key: task, minutes: 120 } }, () => true)).rejects.toThrow('另一個分頁');
  expect(readStudyWorkloadPreferences(scope).value).toEqual({ ...settings, estimates: {} });
});

it('aborts a queued write after its account lifetime changes', async () => {
  let release!: () => void;
  let active = true;
  vi.spyOn(navigator.locks, 'request').mockImplementation((_key, action) => new Promise((resolve, reject) => {
    release = () => { try { resolve((action as () => unknown)()); } catch (error) { reject(error); } };
  }));
  const pending = saveStudyWorkloadPreferences(scope, null, { settings }, () => active);
  active = false;
  release();
  await expect(pending).rejects.toThrow('登入或校園');
  expect(window.localStorage.getItem(studyWorkloadPreferencesKey(scope))).toBeNull();
});

it('preserves malformed saved data rather than replacing it with defaults', async () => {
  const key = studyWorkloadPreferencesKey(scope), raw = '{broken';
  window.localStorage.setItem(key, raw);
  expect(() => readStudyWorkloadPreferences(scope)).toThrow('原有設定仍保留');
  await expect(saveStudyWorkloadPreferences(scope, raw, { settings }, () => true)).rejects.toThrow();
  expect(window.localStorage.getItem(key)).toBe(raw);
});

it('rejects a copied record from a different account despite the matching storage key', async () => {
  const other = { owner: 'platform:bob', schoolId: 'pu' };
  const saved = await saveStudyWorkloadPreferences(other, null, { settings }, () => true);
  window.localStorage.setItem(studyWorkloadPreferencesKey(scope), saved.raw!);
  expect(() => readStudyWorkloadPreferences(scope)).toThrow();
});

it.each([0, 481, 1.5, NaN])('never persists invalid estimated work: %s', async minutes => {
  await expect(saveStudyWorkloadPreferences(scope, null,
    { estimate: { key: task, minutes } }, () => true)).rejects.toThrow();
  expect(window.localStorage.getItem(studyWorkloadPreferencesKey(scope))).toBeNull();
});

it('requires browser locking and preserves the previous record on a storage failure', async () => {
  const previous = await saveStudyWorkloadPreferences(scope, null, { settings }, () => true);
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  await expect(saveStudyWorkloadPreferences(scope, previous.raw,
    { estimate: { key: task, minutes: 90 } }, () => true)).rejects.toThrow('尚未保存');
  setItem.mockRestore();
  expect(readStudyWorkloadPreferences(scope).raw).toBe(previous.raw);
  Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  await expect(saveStudyWorkloadPreferences(scope, previous.raw, { settings }, () => true))
    .rejects.toThrow('安全保存');
});

it('announces external updates without leaking preference or coursework content in events', async () => {
  const own = Symbol('own'), changed = vi.fn();
  const unsubscribe = subscribeStudyWorkloadPreferences(scope, changed, own);
  const first = await saveStudyWorkloadPreferences(scope, null, { settings }, () => true, own);
  expect(changed).not.toHaveBeenCalled();
  await saveStudyWorkloadPreferences(scope, first.raw, { estimate: { key: task, minutes: 90 } }, () => true, Symbol('another'));
  expect(changed).toHaveBeenCalledOnce();
  window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
  expect(changed).toHaveBeenCalledOnce();
  window.dispatchEvent(new StorageEvent('storage', { key: null }));
  expect(changed).toHaveBeenCalledTimes(2);
  unsubscribe();
});

it('separates matching IDs across native courses, school bindings and school accounts', async () => {
  const native = JSON.stringify(['7', 'assignment', '9']);
  const school = JSON.stringify(['tronclass', 'a'.repeat(32), 7, 'assignment', 9]);
  const rebound = JSON.stringify(['tronclass', 'b'.repeat(32), 7, 'assignment', 9]);
  const first = await saveStudyWorkloadPreferences(scope, null, { estimate: { key: native, minutes: 45 } }, () => true);
  await saveStudyWorkloadPreferences(scope, first.raw, { estimate: { key: school, minutes: 90 } }, () => true);
  const saved = readStudyWorkloadPreferences(scope).value.estimates;
  expect(saved[native]).toBe(45);
  expect(saved[school]).toBe(90);
  expect(saved[rebound]).toBeUndefined();
  expect(readStudyWorkloadPreferences({ ...scope, owner: 'platform:bob' }).value.estimates).toEqual({});
});

it.each([
  ['tronclass', 'a'.repeat(32), '7', 'assignment', 9],
  ['tronclass', 'a'.repeat(32), 7, 'quiz', 9],
  ['tronclass', 'old-binding', 7, 'assignment', 9],
  ['school:pu:7', 'assignment', 9],
].map(parts => ({ parts })))('rejects an ambiguous school preference key $parts', async ({ parts }) => {
  await expect(saveStudyWorkloadPreferences(scope, null,
    { estimate: { key: JSON.stringify(parts), minutes: 90 } }, () => true)).rejects.toThrow();
});
