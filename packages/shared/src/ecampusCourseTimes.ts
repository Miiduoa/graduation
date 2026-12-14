import type { TimetableCourse, TimetableSlot } from './courseScheduleMatch';

/**
 * 靜宜 E校園課表的上課時間，只在使用者用 TronClass 登入的那一次讀取。
 * 只有課名、選課代號、星期、時間、地點；沒有帳號、密碼、學號或 E校園的連線。
 */
export type EcampusCourseTimes = {
  /** E校園課表頁標示的學年與學期，例如 114 學年第 1 學期。 */
  academicYear: number;
  semester: 1 | 2;
  courses: TimetableCourse[];
};

export const ECAMPUS_COURSE_TIMES_MAX_COURSES = 40;
const MAX_SLOTS = 8;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function plain(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  // 控制字元換成空白。
  const cleaned = [...value].map(character => {
    const code = character.charCodeAt(0);
    return code < 0x20 || code === 0x7f ? ' ' : character;
  }).join('').replace(/\s+/g, ' ').trim();
  return cleaned && cleaned.length <= max ? cleaned : null;
}

function slot(value: unknown): TimetableSlot | null {
  const item = plain(value);
  if (!item) return null;
  const { dayOfWeek, startTime, endTime } = item;
  if (!Number.isInteger(dayOfWeek) || (dayOfWeek as number) < 0 || (dayOfWeek as number) > 6 ||
      typeof startTime !== 'string' || !TIME.test(startTime) ||
      typeof endTime !== 'string' || !TIME.test(endTime) || endTime <= startTime) return null;
  const location = item.location === undefined || item.location === '' ? null : text(item.location, 60);
  if (item.location !== undefined && item.location !== '' && !location) return null;
  return { dayOfWeek: dayOfWeek as number, startTime, endTime, ...(location ? { location } : {}) };
}

function course(value: unknown): TimetableCourse | null {
  const item = plain(value);
  const name = item ? text(item.name, 120) : null;
  if (!item || !name || !Array.isArray(item.slots) || !item.slots.length || item.slots.length > MAX_SLOTS) return null;
  const code = item.code === undefined || item.code === '' ? null : text(item.code, 40);
  if (item.code !== undefined && item.code !== '' && !code) return null;
  const slots = item.slots.map(slot);
  if (slots.some(entry => !entry)) return null;
  return { name, ...(code ? { code } : {}), slots: slots as TimetableSlot[] };
}

/** 檢查一份 E校園上課時間；任何一處不合格就整份不用，不猜、不補。 */
export function parseEcampusCourseTimes(value: unknown): EcampusCourseTimes | null {
  const item = plain(value);
  if (!item || !Number.isInteger(item.academicYear) || (item.academicYear as number) < 80 ||
      (item.academicYear as number) > 200 || (item.semester !== 1 && item.semester !== 2) ||
      !Array.isArray(item.courses) || !item.courses.length ||
      item.courses.length > ECAMPUS_COURSE_TIMES_MAX_COURSES) return null;
  const courses = item.courses.map(course);
  if (courses.some(entry => !entry)) return null;
  return {
    academicYear: item.academicYear as number,
    semester: item.semester,
    courses: courses as TimetableCourse[],
  };
}
