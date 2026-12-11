import type { NuniStudyTask } from './nuniStudyAgenda';
import { escapeIcsText, foldIcsLine, utcIcsStamp } from './imports/icalendarSerialization';
import { parseTaipeiInstant } from './taipeiTime';

export const studyCalendarNotice =
  '這是目前資料的快照；繳交後，外部事件不會自動刪除或更新。重複匯入可能產生重複事件。';
export const studyCalendarPartial =
  '部分課程讀取失敗或達到來源上限；只能匯出已載入項目，請更新待辦或進入課程確認。';
export const studyCalendarKey = (task: NuniStudyTask) =>
  [task.courseId, task.kind, task.id].map(encodeURIComponent).join(':');

/** Date-only and permissively parsed dates cannot establish an exact deadline. */
export function studyDeadline(task: Pick<NuniStudyTask, 'dueAt'>): number | null {
  const value = task.dueAt?.trim();
  if (!value) return null;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(
      value,
    );
  if (!match) return null;
  const [, year, month, day] = match;
  const check = new Date(Date.UTC(+year, +month - 1, +day));
  if (
    check.getUTCFullYear() !== +year ||
    check.getUTCMonth() !== +month - 1 ||
    check.getUTCDate() !== +day
  )
    return null;
  return parseTaipeiInstant(value);
}

export function studyCalendarCandidates(tasks: readonly NuniStudyTask[]) {
  return Array.from(
    new Map(
      tasks
        .filter(
          (task) =>
            task.submittedAt === null && task.state === 'open' && studyDeadline(task) !== null,
        )
        .map((task) => [studyCalendarKey(task), task]),
    ).values(),
  );
}

export function studyCalendarTaskUrl(task: NuniStudyTask): string {
  const view = task.kind === 'assignment' ? 'assignments' : 'quizzes';
  return `https://nuni.tw/classroom/course/${encodeURIComponent(task.courseId)}?view=${view}#${task.kind}-${encodeURIComponent(task.id)}`;
}

export function buildStudyCalendar(
  tasks: readonly NuniStudyTask[],
  selected: readonly string[],
  now = new Date(),
): string {
  const keys = new Set(selected);
  const chosen = studyCalendarCandidates(tasks).filter((task) => keys.has(studyCalendarKey(task)));
  return serializeStudyCalendar(chosen.map((task) => ({
    key: studyCalendarKey(task),
    kind: task.kind,
    title: task.title,
    courseTitle: task.courseTitle,
    dueAt: task.dueAt!,
    taskUrl: studyCalendarTaskUrl(task),
  })), now);
}

/** Read-only export data. An event key is never a writable course or assignment ID. */
export type StudyCalendarEvent = {
  key: string;
  kind: NuniStudyTask['kind'];
  title: string;
  courseTitle: string;
  dueAt: string;
  taskUrl: string;
  sourceLabel?: string;
};

function positiveSafeId(value: string | null): boolean {
  return !!value && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
}

function oneParam(url: URL, name: string): string | null {
  const values = url.searchParams.getAll(name);
  return values.length === 1 ? values[0] : null;
}

function supportedStudyCalendarUrl(url: URL): boolean {
  if (url.origin !== 'https://nuni.tw' || url.username || url.password) return false;
  if (url.pathname.startsWith('/classroom/course/')) return true;
  const school = /^\/classroom\/school\/([1-9]\d{0,15})$/.exec(url.pathname);
  if (school) {
    if (url.hash) return false;
    const allowed = ['campus', 'homework', 'revision', 'tab'];
    if ([...url.searchParams.keys()].some(key => !allowed.includes(key))) return false;
    if (oneParam(url, 'campus') !== 'pu' || !positiveSafeId(school[1]) ||
      !positiveSafeId(oneParam(url, 'homework'))) return false;
    const revision = oneParam(url, 'revision');
    if (revision !== null && !/^[a-f0-9]{32}$/.test(revision)) return false;
    const tab = oneParam(url, 'tab');
    return tab === null || tab === 'homework';
  }
  if (url.pathname !== '/tronclass' || url.hash) return false;
  const fields = ['campus', 'courseId', 'homeworkId', 'revision'];
  if ([...url.searchParams.keys()].some(key => !fields.includes(key)) ||
    fields.some(key => url.searchParams.getAll(key).length !== 1) ||
    url.searchParams.get('campus') !== 'pu' ||
    !/^[a-f0-9]{32}$/.test(url.searchParams.get('revision') ?? '')) return false;
  return ['courseId', 'homeworkId'].every(key => positiveSafeId(url.searchParams.get(key)));
}

/** Each source decides eligibility before passing its selected events to this serializer. */
export function serializeStudyCalendar(
  events: readonly StudyCalendarEvent[],
  now = new Date(),
): string {
  if (!events.length) throw new Error('請先勾選至少一項有明確期限的未繳項目。');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//nuni//Study deadlines//TW',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:未繳課業期限',
    'X-WR-TIMEZONE:Asia/Taipei',
  ];
  for (const event of new Map(events.map((event) => [event.key, event])).values()) {
    const deadline = studyDeadline(event);
    if (deadline === null) throw new Error('期限資料已變更，請重新選擇。');
    const url = new URL(event.taskUrl);
    if (!supportedStudyCalendarUrl(url)) {
      throw new Error('課程連結無法匯出。');
    }
    const stamp = utcIcsStamp(new Date(deadline));
    const description = [
      event.sourceLabel ? `來源：${event.sourceLabel}` : '',
      `課程：${event.courseTitle}`,
      '參考期限，以老師收件狀態為準。',
      studyCalendarNotice,
    ].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:study-${escapeIcsText(event.key)}@nuni.tw`,
      `DTSTAMP:${utcIcsStamp(now)}`,
      `DTSTART:${stamp}`,
      // Point-in-time deadline: DTEND matches DTSTART so clients that require an end stay stable.
      `DTEND:${stamp}`,
      `SUMMARY:${escapeIcsText(`[${event.kind === 'assignment' ? '作業' : '測驗'}] ${event.title}`)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      `URL:${url.href}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
