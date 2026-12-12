import {
  createNativeTronClassTimetableEntry,
  readNativeTronClassTimetableEntry,
  consumeNativeTronClassTimetableEntry,
} from '../services/tronClassTimetableEntry';

let mockId = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `timetable-test-${++mockId}` }));
const now = Date.parse('2026-12-12T04:00:00.000Z');
const input = () => ({ accountId: 'account-a', context: 'context-a', revision: 'a'.repeat(32), courseId: 10, expiresAt: now + 86_400_000 });
beforeEach(() => { jest.spyOn(Date, 'now').mockReturnValue(now); });
afterEach(() => { jest.restoreAllMocks(); });

test('a URL selector cannot create an intent or read another account/context', () => {
  const id = createNativeTronClassTimetableEntry(input());
  expect(readNativeTronClassTimetableEntry('forged-id', 'account-a', 'context-a')).toBeNull();
  expect(readNativeTronClassTimetableEntry(id, 'account-b', 'context-a')).toBeNull();
  expect(readNativeTronClassTimetableEntry(id, 'account-a', 'context-b')).toBeNull();
  expect(readNativeTronClassTimetableEntry(id, 'account-a', 'context-a')).toMatchObject({ ...input(), expiresAt: now + 300_000 });
});

test('a scoped lookup is immutable and can be consumed only once as the exact object', () => {
  const id = createNativeTronClassTimetableEntry(input());
  const entry = readNativeTronClassTimetableEntry(id, 'account-a', 'context-a')!;
  expect(Object.isFrozen(entry)).toBe(true);
  expect(consumeNativeTronClassTimetableEntry({ ...entry })).toBe(false);
  expect(consumeNativeTronClassTimetableEntry(entry)).toBe(true);
  expect(consumeNativeTronClassTimetableEntry(entry)).toBe(false);
  expect(readNativeTronClassTimetableEntry(id, 'account-a', 'context-a')).toBeNull();
});

test.each([1_000, 86_400_000])('the intent expires at the earlier school expiry or five minutes (%s)', ttl => {
  const id = createNativeTronClassTimetableEntry({ ...input(), expiresAt: now + ttl });
  const entry = readNativeTronClassTimetableEntry(id, 'account-a', 'context-a')!;
  expect(entry.expiresAt).toBe(now + Math.min(ttl, 300_000));
  jest.mocked(Date.now).mockReturnValue(entry.expiresAt);
  expect(readNativeTronClassTimetableEntry(id, 'account-a', 'context-a')).toBeNull();
  expect(consumeNativeTronClassTimetableEntry(entry)).toBe(false);
});

test.each([{ courseId: 0 }, { courseId: 1.2 }, { revision: 'forged' }, { context: '' }, { expiresAt: now }])('invalid selectors do not create an intent: %j', invalid => {
  expect(createNativeTronClassTimetableEntry({ ...input(), ...invalid })).toBeNull();
});
