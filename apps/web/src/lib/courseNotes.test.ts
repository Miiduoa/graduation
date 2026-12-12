import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import {
  createCourseNoteId,
  courseNotesStorageKey,
  courseNotesShareText,
  listCourseNotes,
  saveCourseNote,
  deleteCourseNote,
  subscribeCourseNotes,
  CourseNoteConflictError,
  type CourseNotesScope,
} from './courseNotes';
const scope: CourseNotesScope = {
  source: 'school-group',
  ownerId: 'al.ice',
  schoolId: 'pu',
  courseId: 'c:01',
};
const draft = (id: string, text: string) => ({ id, text, expectedUpdatedAt: null });
let tail: Promise<unknown>;
beforeEach(() => {
  localStorage.clear();
  tail = Promise.resolve();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_key: string, _opts: unknown, work: () => Promise<unknown>) => {
        const next = tail.catch(() => null).then(work);
        tail = next;
        return next;
      },
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'locks');
});
it('re-reads under a cross-tab lock and cannot clobber another note, stale edit, or stale deletion', async () => {
  await Promise.all([
    saveCourseNote(scope, draft('a', '第一則 #學習 #學習')),
    saveCourseNote(scope, draft('b', '第二則')),
  ]);
  const rows = await listCourseNotes(scope);
  expect(rows).toHaveLength(2);
  const a = rows.find((n) => n.id === 'a')!;
  expect(a.tags).toEqual(['學習']);
  const input = { id: 'a', text: '新版 #計算', expectedUpdatedAt: a.updatedAt };
  const updated = await saveCourseNote(scope, input);
  expect(updated.find((n) => n.id === 'a')?.updatedAt).not.toBe(a.updatedAt);
  await expect(saveCourseNote(scope, { ...input, text: '舊分頁的文字' })).rejects.toBeInstanceOf(
    CourseNoteConflictError,
  );
  await expect(
    deleteCourseNote(scope, { id: a.id, expectedUpdatedAt: a.updatedAt }),
  ).rejects.toBeInstanceOf(CourseNoteConflictError);
  expect(await saveCourseNote(scope, input)).toEqual(updated);
});
it('rejects failures, corruption and a switched account while waiting without changing persisted records', async () => {
  let alive = true;
  const skip = saveCourseNote(scope, draft('late', '前一個帳號'), () => alive);
  alive = false;
  await expect(skip).rejects.toThrow();
  expect(await listCourseNotes(scope)).toEqual([]);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw Error('quota');
  });
  await expect(saveCourseNote(scope, draft('new', '草稿'))).rejects.toThrow('quota');
  const key = courseNotesStorageKey(scope);
  localStorage.setItem(key, '{broken');
  await expect(saveCourseNote(scope, draft('new', '草稿'))).rejects.toThrow();
  expect(localStorage.getItem(key)).toBe('{broken');
});
it('isolates arbitrary owner, course, campus, and source strings and publishes scoped changes', async () => {
  const changed = vi.fn();
  const stop = subscribeCourseNotes(scope, changed);
  await saveCourseNote(scope, draft('first', '文字\n#標籤'));
  for (const other of [
    { ...scope, source: 'tronclass' as const },
    { ...scope, schoolId: 'other' },
    { ...scope, courseId: 'c-01' },
    { ...scope, ownerId: 'al-ice' },
  ]) {
    expect(await listCourseNotes(other)).toEqual([]);
    window.dispatchEvent(new StorageEvent('storage', { key: courseNotesStorageKey(other) }));
  }
  expect(changed).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new StorageEvent('storage', { key: courseNotesStorageKey(scope) }));
  expect(changed).toHaveBeenCalledTimes(2);
  stop();
  window.dispatchEvent(new StorageEvent('storage', { key: null }));
  expect(changed).toHaveBeenCalledTimes(2);
  expect(courseNotesShareText('課名', await listCourseNotes(scope))).toBe('課名\n\n文字\n#標籤');
  expect(createCourseNoteId()).not.toEqual(createCourseNoteId());
});
