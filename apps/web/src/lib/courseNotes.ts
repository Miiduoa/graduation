'use client';
import {
  changeCourseNotes,
  courseNotesStorageKey,
  readCourseNotes,
  type CourseNotesScope,
  type SaveCourseNote,
  type DeleteCourseNote,
} from '@campus/shared/src/courseNotes';
import { withCampusEventShortlistLock as withDeviceStorageLock } from './campusEventShortlistLock';
export {
  courseNotesShareText,
  courseNotesStorageKey,
  CourseNoteConflictError,
  courseNoteTags,
} from '@campus/shared/src/courseNotes';
export type {
  CourseNote,
  CourseNotesScope,
  CourseNotesSource,
  SaveCourseNote,
  DeleteCourseNote,
} from '@campus/shared/src/courseNotes';
const eventName = 'campus-course-notes-changed';
export function createCourseNoteId() {
  return crypto.randomUUID();
}
export async function listCourseNotes(scope: CourseNotesScope) {
  return readCourseNotes(window.localStorage.getItem(courseNotesStorageKey(scope)));
}
export function subscribeCourseNotes(scope: CourseNotesScope, onChange: () => void) {
  const key = courseNotesStorageKey(scope);
  const other = (event: StorageEvent) => {
    if (event.key === key || event.key === null) onChange();
  };
  const same = (event: Event) => {
    if ((event as CustomEvent<string>).detail === key) onChange();
  };
  window.addEventListener('storage', other);
  window.addEventListener(eventName, same);
  return () => {
    window.removeEventListener('storage', other);
    window.removeEventListener(eventName, same);
  };
}
async function write(
  scope: CourseNotesScope,
  input: SaveCourseNote | DeleteCourseNote,
  isCurrent: () => boolean,
) {
  const key = courseNotesStorageKey(scope);
  return withDeviceStorageLock(key, async () => {
    if (!isCurrent()) throw new Error('帳號、學校或課程已變更。');
    const current = readCourseNotes(window.localStorage.getItem(key));
    const next = changeCourseNotes(current, input);
    if (next !== current) {
      window.localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(eventName, { detail: key }));
    }
    return next;
  });
}
export function saveCourseNote(
  scope: CourseNotesScope,
  input: SaveCourseNote,
  isCurrent = () => true,
) {
  return write(scope, input, isCurrent);
}
export function deleteCourseNote(
  scope: CourseNotesScope,
  input: DeleteCourseNote,
  isCurrent = () => true,
) {
  return write(scope, input, isCurrent);
}
