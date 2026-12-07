/**
 * `/tronclass?course=<courseId>&homework=<homeworkId>` opens one homework, as
 * if the student had picked its course and then the homework. Anything other
 * than two positive safe integers is ignored.
 */
export type TronClassHomeworkLink = { courseId: number; homeworkId: number; key: string };

export const TRONCLASS_HOMEWORK_LINK_MISSING = '找不到這份作業，可能已移除或不在目前的課程中。';

function positiveId(value: string | null | undefined): number | null {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function parseTronClassHomeworkLink(
  course: string | null | undefined,
  homework: string | null | undefined,
): TronClassHomeworkLink | null {
  const courseId = positiveId(course);
  const homeworkId = positiveId(homework);
  return courseId && homeworkId ? { courseId, homeworkId, key: `${courseId}:${homeworkId}` } : null;
}
