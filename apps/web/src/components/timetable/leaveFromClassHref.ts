const MAX_NAME = 120;
const MAX_CODE = 40;
const MAX_ID = 120;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function clip(value: string | null | undefined, max: number): string {
  return (value ?? '').trim().slice(0, max);
}

function validDate(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!DATE_PATTERN.test(text)) return '';
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : '';
}

export function leaveFromClassHref(input: {
  courseId?: string | null;
  courseName: string;
  courseCode?: string | null;
  date?: string | null;
}): string {
  const course = clip(input.courseId, MAX_ID);
  const name = clip(input.courseName, MAX_NAME);
  const code = clip(input.courseCode, MAX_CODE);
  if (!course && !name && !code) return '/leave';
  const params = new URLSearchParams();
  params.set('course', course);
  params.set('name', name);
  params.set('code', code);
  const date = validDate(input.date);
  if (date) params.set('date', date);
  return `/leave?${params.toString()}`;
}
