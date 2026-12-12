import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  changeCourseNotes,
  courseNotesStorageKey,
  readCourseNotes,
  type CourseNotesScope,
  type SaveCourseNote,
  type DeleteCourseNote,
} from '@campus/shared/src/courseNotes';
import { getScopedStorageKey } from './scopedStorage';
const pending = new Map<string, Promise<unknown>>();
export async function listNativeCourseNotes(scope: CourseNotesScope) {
  const key = courseNotesStorageKey(scope);
  let raw = await AsyncStorage.getItem(key);
  // Only the original Firebase course route may inherit the old unqualified-source key.
  // The older key sanitizer replaced punctuation. Never guess the owner of an ambiguous key.
  if (
    raw === null &&
    scope.source === 'school-group' &&
    scope.ownerId !== 'anonymous' &&
    scope.schoolId !== 'default' &&
    scope.courseId !== 'default' &&
    [scope.ownerId, scope.schoolId, scope.courseId].every((part) => /^[A-Za-z0-9_]+$/.test(part))
  ) {
    raw = await AsyncStorage.getItem(
      getScopedStorageKey('course-notes-' + scope.courseId, {
        uid: scope.ownerId,
        schoolId: scope.schoolId,
      }),
    );
  }
  return readCourseNotes(raw);
}
export function writeNativeCourseNote(
  scope: CourseNotesScope,
  input: SaveCourseNote | DeleteCourseNote,
  active: () => boolean,
) {
  const key = courseNotesStorageKey(scope);
  const previous = pending.get(key) ?? Promise.resolve();
  const update = previous
    .catch(() => undefined)
    .then(async () => {
      if (!active()) throw new Error('帳號、學校或課程已變更。');
      const current = await listNativeCourseNotes(scope);
      if (!active()) throw new Error('帳號、學校或課程已變更。');
      const next = changeCourseNotes(current, input);
      if (next !== current) await AsyncStorage.setItem(key, JSON.stringify(next));
      return next;
    });
  pending.set(key, update);
  const finish = () => {
    if (pending.get(key) === update) pending.delete(key);
  };
  void update.then(finish, finish);
  return update;
}
