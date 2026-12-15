import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindPuTimetableLogin, consumePuTimetableLogin, pendingPuTimetableLogin,
  puTimetableLoginForScope, stashPuTimetableLogin } from './ecampusCourseTimes';

const NOW = Date.parse('2026-12-14T00:00:00Z');
const A = 'pa_11111111-1111-4111-8111-111111111111', B = 'pa_22222222-2222-4222-8222-222222222222';
const receipt = { kind: 'pu-timetable-login' as const, token: 't'.repeat(43), accountId: A,
  bindingRevision: 'a'.repeat(32), expiresAt: new Date(NOW + 600_000).toISOString() };
const login = JSON.stringify(['platform', A, 'context-a']);
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });
it('persists only the opaque receipt in this tab and ignores the old owner-only data cache', () => {
  localStorage.setItem('campus.ecampus-course-times.v1:platform%3A' + A, JSON.stringify({ courses: [{ name: '舊課程' }] }));
  expect(pendingPuTimetableLogin()).toBeNull();
  stashPuTimetableLogin(receipt, NOW);
  expect(puTimetableLoginForScope(login)).toEqual(receipt);
  expect(sessionStorage.getItem('nuni-pu-timetable-login:v1')).not.toMatch(/courses|cookies|password/);
});
it('never consumes another account or another platform login context', () => {
  stashPuTimetableLogin(receipt, NOW);
  const other = JSON.stringify(['platform', B, 'context-b']);
  expect(puTimetableLoginForScope(other)).toBeNull(); consumePuTimetableLogin(receipt, other);
  expect(puTimetableLoginForScope(login)).toEqual(receipt);
  bindPuTimetableLogin(receipt, login);
  expect(puTimetableLoginForScope(JSON.stringify(['platform', A, 'new-context']))).toBeNull();
  expect(puTimetableLoginForScope(login)).toEqual(receipt);
});
it('does not clear a newer receipt when an old claim completes late', () => {
  stashPuTimetableLogin(receipt, NOW); bindPuTimetableLogin(receipt, login);
  const next = { ...receipt, token: 'n'.repeat(43), bindingRevision: 'b'.repeat(32) };
  stashPuTimetableLogin(next, NOW); consumePuTimetableLogin(receipt, login);
  expect(puTimetableLoginForScope(login)).toEqual(next);
});
it('retains an already expired login attempt so navigation cannot start a second school read', () => {
  const expired = { ...receipt, expiresAt: new Date(NOW - 1).toISOString() };
  stashPuTimetableLogin(expired, NOW);
  expect(puTimetableLoginForScope(login)).toEqual(expired);
});
it('retains only the opaque attempt across navigation when tab storage is unavailable', async () => {
  const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
    if (this === sessionStorage) throw new DOMException('unavailable', 'SecurityError');
    return get.call(this, key);
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (this === sessionStorage) throw new DOMException('unavailable', 'SecurityError');
    return set.call(this, key, value);
  });
  stashPuTimetableLogin(receipt, NOW);
  vi.resetModules();
  const nextPage = await import('./ecampusCourseTimes');
  expect(nextPage.puTimetableLoginForScope(login)).toEqual(receipt);
  nextPage.bindPuTimetableLogin(receipt, login);
  nextPage.consumePuTimetableLogin(receipt, login);
  expect(nextPage.pendingPuTimetableLogin()).toBeNull();
});
it.each([{ token: 'invalid' }, { cookies: 'private' }, { accountId: 'typed-student' },
  { expiresAt: new Date(NOW + 86400_000).toISOString() }])(
  'drops malformed or overlong receipts: %j', patch => {
    stashPuTimetableLogin({ ...receipt, ...patch }, NOW); expect(pendingPuTimetableLogin()).toBeNull();
  });
