import { classDate, validClassDate } from './timetable/classExceptions';

type Occurrence = { startAt: number; endAt: number };

function occurrence(startAt: number, endAt: number): Occurrence | null {
  return Number.isFinite(startAt) &&
    Number.isFinite(endAt) &&
    endAt > startAt &&
    endAt - startAt <= 24 * 60 * 60 * 1000
    ? { startAt, endAt }
    : null;
}

function timestamp(value: unknown): number {
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof value.toMillis === 'function'
  ) {
    try {
      return value.toMillis();
    } catch {
      return NaN;
    }
  }
  if (value instanceof Date) return value.getTime();
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      value,
    ) ||
    !validClassDate(value.slice(0, 10))
  )
    return NaN;
  return Date.parse(value);
}

export function lectureInterval(startsAt: unknown, endsAt: unknown): Occurrence | null {
  return occurrence(timestamp(startsAt), timestamp(endsAt));
}

// Accept a single expressly labeled lecture interval. A publication date, signup deadline,
// weekday alone, or unlabeled clock elsewhere in the announcement cannot establish an occurrence.
const label =
  /(?:^|[\s。；;，,、｜|【】])(?:講座|演講|活動|舉辦)\s*(?:日期與時間|日期及時間|日期時間|時間)\s*[:：]/gu;
const interval =
  /^\s*(\d{4}|\d{3})[年/.-](\d{1,2})[月/.-](\d{1,2})日?\s*(?:\(\s*(?:(?:週|星期|禮拜)([一二三四五六日天])|([一二三四五六日天]))\s*\))?\s*(\d{1,2}):([0-5]\d)\s*(?:[-–—~～]|至|到)\s*(\d{1,2}):([0-5]\d)(?=$|[\s。；;，,、｜|)])/u;

export function lectureOccurrence(raw: Record<string, unknown>): Occurrence | null {
  const title = typeof raw.title === 'string' ? raw.title.normalize('NFKC').trim() : '';
  const body = typeof raw.body === 'string' ? raw.body.slice(0, 64_000).normalize('NFKC') : '';
  if (
    !title ||
    !(
      raw.eventKind === 'lecture' ||
      /講座|演講|\b(?:lecture|seminar)\b/iu.test(title) ||
      /(?:講座|演講)時間\s*:/u.test(body)
    ) ||
    raw.visible === false ||
    raw.cancelled === true ||
    raw.canceled === true ||
    /cancelled|canceled|postponed/iu.test(String(raw.status ?? '')) ||
    /取消|延期|暫停|停辦|停開|改期|異動|待定|徵稿|徵件|成果回顧|活動回顧|\b(?:cancelled|canceled|postponed)\b/iu.test(
      title,
    ) ||
    /(?:本(?:場|次)?(?:講座|演講|活動)|(?:講座|演講|活動)(?:時間)?)[^。;；\n]{0,8}(?:取消|延期|停辦|改期|待定)/u.test(
      body,
    )
  )
    return null;
  // When structured fields are present their validation is authoritative, including cleared pairs.
  if ('startsAt' in raw || 'endsAt' in raw) return lectureInterval(raw.startsAt, raw.endsAt);
  const text = title + '\n' + body;
  const labels = Array.from(text.matchAll(label));
  if (labels.length !== 1) return null;
  const rest = text.slice(labels[0].index! + labels[0][0].length);
  const match = interval.exec(rest);
  if (
    !match ||
    /^[^\r\n。;；]{0,80}(?:UTC|GMT|美東|美西|日本時間|香港時間|或\s*\d|(?:另|第二)一?場|[0-9]{1,2}:[0-5][0-9])/iu.test(
      rest.slice(match[0].length),
    )
  )
    return null;
  const [, year, month, day, longWeekday, shortWeekday, fromHour, fromMinute, toHour, toMinute] =
    match;
  const gregorian = year.length === 3 ? Number(year) + 1911 : Number(year);
  const date = [gregorian, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  if (!validClassDate(date) || Number(fromHour) > 23 || Number(toHour) > 23) return null;
  const startAt = Date.parse(
    date + 'T' + fromHour.padStart(2, '0') + ':' + fromMinute + ':00+08:00',
  );
  const endAt = Date.parse(date + 'T' + toHour.padStart(2, '0') + ':' + toMinute + ':00+08:00');
  const weekday = longWeekday || shortWeekday;
  if (
    weekday &&
    '日一二三四五六'[new Date(classDate(new Date(startAt)) + 'T12:00:00+08:00').getUTCDay()] !==
      weekday.replace('天', '日')
  )
    return null;
  return occurrence(startAt, endAt);
}
