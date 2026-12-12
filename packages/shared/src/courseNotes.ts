export type CourseNotesSource = 'school-group' | 'tronclass' | 'nuni';
export type CourseNotesScope = {
  source: CourseNotesSource;
  ownerId: string;
  schoolId: string;
  courseId: string;
};
/** Dates and field names also match the original on-device native records. */
export type CourseNote = {
  id: string;
  text: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};
export type SaveCourseNote = { id: string; text: string; expectedUpdatedAt: string | null };
export type DeleteCourseNote = { id: string; expectedUpdatedAt: string };
export class CourseNoteConflictError extends Error {
  constructor() {
    super('這則筆記已有更新，請先核對目前內容。');
    this.name = 'CourseNoteConflictError';
  }
}
export function courseNotesStorageKey(scope: CourseNotesScope) {
  const parts = [scope.ownerId, scope.schoolId, scope.courseId];
  if (
    !['school-group', 'tronclass', 'nuni'].includes(scope.source) ||
    parts.some((p) => typeof p !== 'string' || !p.trim() || p.trim() !== p) ||
    ['all', 'personal'].includes(scope.schoolId)
  )
    throw new Error('無法確認筆記的帳號、學校或課程。');
  return `campus.scope.course-notes-v2.${JSON.stringify([scope.source, ...parts])}`;
}
export function courseNoteTags(text: string) {
  return [...new Set((text.match(/#[^\s#]+/gu) || []).map((tag) => tag.slice(1)))];
}
const timestamp = (v: unknown): v is string =>
  typeof v === 'string' && Number.isFinite(Date.parse(v));
export function readCourseNotes(raw: string | null): CourseNote[] {
  if (raw === null) return [];
  const rows: unknown = JSON.parse(raw);
  const ids = new Set<string>();
  if (!Array.isArray(rows)) throw new Error('筆記尚未完整讀取。');
  const checked = rows.map((n: unknown) => {
    if (
      typeof n !== 'object' ||
      n === null ||
      !('id' in n) ||
      typeof n.id !== 'string' ||
      !n.id ||
      ids.has(n.id) ||
      !('text' in n) ||
      typeof n.text !== 'string' ||
      !('createdAt' in n) ||
      !timestamp(n.createdAt) ||
      !('updatedAt' in n) ||
      !timestamp(n.updatedAt)
    )
      throw new Error('筆記尚未完整讀取。');
    ids.add(n.id);
    return {
      ...n,
      id: n.id,
      text: n.text,
      tags: courseNoteTags(n.text),
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    };
  });
  return checked.sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id),
  );
}
export function changeCourseNotes(
  current: CourseNote[],
  input: SaveCourseNote | DeleteCourseNote,
  now = Date.now(),
): CourseNote[] {
  const old = current.find((n) => n.id === input.id);
  const rest = current.filter((n) => n.id !== input.id);
  if (!input.id.trim()) throw new Error('無法確認筆記。');
  if (!('text' in input)) {
    if (!old) return current;
    if (old.updatedAt !== input.expectedUpdatedAt) throw new CourseNoteConflictError();
    return rest;
  }
  if (!input.text.trim()) throw new Error('請輸入筆記內容。');
  // A retry after a written but unacknowledged save succeeds without writing it again.
  if (old?.text === input.text) return current;
  if ((old?.updatedAt ?? null) !== input.expectedUpdatedAt) throw new CourseNoteConflictError();
  const updatedAt = new Date(
    old ? Math.max(now, Date.parse(old.updatedAt) + 1) : now,
  ).toISOString();
  return [
    {
      ...old,
      id: input.id,
      text: input.text,
      tags: courseNoteTags(input.text),
      createdAt: old?.createdAt ?? updatedAt,
      updatedAt,
    },
    ...rest,
  ].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
}
export function courseNotesShareText(
  courseName: string,
  notes: ReadonlyArray<Pick<CourseNote, 'text'>>,
) {
  return [courseName, ...notes.map((n) => n.text)].join('\n\n');
}
