import 'server-only';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import type { TimetableCourse, TimetableSlot } from '@campus/shared/src/courseScheduleMatch';
import {
  ECAMPUS_COURSE_TIMES_MAX_COURSES, parseEcampusCourseTimes, type EcampusCourseTimes,
} from '@campus/shared/src/ecampusCourseTimes';
import { isPuEcampusLoginCourseReadEnabled } from '@campus/shared/src/puEcampusDataPolicy';
import { createPuCampusGateway, type PuCampusGateway } from './puCampusClient';
import { canonicalizePuStudentId } from './puIdentity';
import { logCampusLoginInfo } from './campusLoginLog';

/** 整段 E校園讀取的上限；讀不到就算了，不能拖住 TronClass 登入。 */
export const ECAMPUS_LOGIN_READ_TIMEOUT_MS = 15_000;
const ECAMPUS_LOGIN_HOP_TIMEOUT_MS = 8_000;

// 靜宜節次時間，與 backend/functions/lib/puCourseTime.js 相同。不認得的節次不給時間。
const PERIOD_TIMES: Record<number, readonly [string, string]> = {
  1: ['08:10', '09:00'], 2: ['09:10', '10:00'], 3: ['10:10', '11:00'], 4: ['11:10', '12:00'],
  5: ['13:10', '14:00'], 6: ['14:10', '15:00'], 7: ['15:10', '16:00'], 8: ['16:10', '17:00'],
  9: ['17:10', '18:00'], 10: ['18:05', '18:55'], 11: ['19:00', '19:50'], 12: ['19:55', '20:45'],
  13: ['20:50', '21:40'],
};
const WEEKDAYS = '日一二三四五六';
const ENGLISH = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MARKER = /[一二三四五六日]\s*[（(]\s*[A-Za-z]{3}\s*[)）]/g;
const MEETING = /^([一二三四五六日])\s*[（(]\s*([A-Za-z]{3})\s*[)）]\s*(\d{1,2}(?:\s*[,，、]\s*\d{1,2})*)\s*(?:[:：]\s*([\s\S]*))?$/;
const SKIPPED = new Set(['#comment', 'script', 'style', 'template', 'noscript']);

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

function children(node: Node): Node[] {
  return 'childNodes' in node ? node.childNodes as Node[] : [];
}

function isElement(node: Node, name: string): node is Element {
  return node.nodeName === name && 'tagName' in node;
}

/** 看得到的文字；`<br>` 當成空白。 */
function cellText(node: Node): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterMap['textNode']).value;
  if (SKIPPED.has(node.nodeName)) return '';
  if (node.nodeName === 'br') return ' ';
  return children(node).map(cellText).join('');
}

function clean(value: string): string {
  return value.replace(/\u00a0|\u3000/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 這張表自己的列（不含表中表的列）。 */
function tableRows(table: Element): string[][] {
  const rows: string[][] = [];
  const walk = (node: Node) => {
    for (const child of children(node)) {
      if (isElement(child, 'table')) continue;
      if (isElement(child, 'tr')) {
        rows.push(children(child).filter(cell => isElement(cell, 'td') || isElement(cell, 'th'))
          .map(cell => clean(cellText(cell))));
      } else walk(child);
    }
  };
  walk(table);
  return rows;
}

function tables(node: Node, found: Element[] = []): Element[] {
  for (const child of children(node)) {
    if (isElement(child, 'table')) found.push(child);
    tables(child, found);
  }
  return found;
}

function isHeader(cells: string[]): boolean {
  return cells.length >= 7 && /選課代號|課程代碼|course\s*code/i.test(cells[0]!) &&
    /科目|課程|course/i.test(cells[2]!) && /學分|credits?/i.test(cells[4]!);
}

/** 「五(Fri)3,4:主顧樓306」；一門課可有多個時段。任何一段看不懂就整門不給時間。 */
export function parseEcampusMeetings(raw: string): TimetableSlot[] | null {
  const source = clean(raw);
  const starts = [...source.matchAll(MARKER)].map(match => match.index!);
  if (!starts.length || starts[0] !== 0) return null;
  const slots: TimetableSlot[] = [];
  for (const [index, start] of starts.entries()) {
    const match = MEETING.exec(source.slice(start, starts[index + 1] ?? source.length).trim());
    if (!match) return null;
    const day = WEEKDAYS.indexOf(match[1]!);
    if (ENGLISH[day] !== match[2]!.toLowerCase()) return null;
    const periods = [...new Set(match[3]!.split(/[,，、]/).map(value => Number(value.trim())))]
      .sort((a, b) => a - b);
    if (!periods.length || periods.some(period => !PERIOD_TIMES[period])) return null;
    const location = clean(match[4] ?? '');
    if (location.length > 60 || /[;；]/.test(location)) return null;
    // 不連續的節次分成不同時段，不把中間的空堂算進去。
    let first = periods[0]!;
    for (const [position, period] of periods.entries()) {
      const next = periods[position + 1];
      if (next === period + 1) continue;
      slots.push({
        dayOfWeek: day, startTime: PERIOD_TIMES[first]![0], endTime: PERIOD_TIMES[period]![1],
        ...(location ? { location } : {}),
      });
      if (next !== undefined) first = next;
    }
  }
  return slots.length <= 8 ? slots : null;
}

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/g;

/**
 * 「資料結構Data Structures」：中文名後面直接接英文名。中文名裡也可能有英文字母
 * （「生成式AI應用」「進階Python程式設計」），所以英文名從最後一個中文字之後才開始找；
 * 緊接在後面的括號（「會計學(I)」）還算中文名。英文名從大寫開頭、後面接小寫的字開始，
 * 所以中文名結尾的「II」「SQL」「A」「C++」不會被當成英文名切掉。
 * 沒有中文字或後面沒有英文名就保留原樣。這個名字只用來在課程代號對不上時比對課名。
 */
export function ecampusCourseName(title: string): string {
  let last = -1;
  for (const match of title.matchAll(CJK)) last = match.index!;
  if (last < 0) return clean(title);
  const tail = title.slice(last + 1);
  const kept = /^(?:\s*[(（][^()（）]{0,8}[)）])*/.exec(tail)![0].length;
  const boundary = tail.slice(kept).search(/[A-Z][a-z]/);
  return clean(boundary >= 0 ? title.slice(0, last + 1 + kept + boundary) : title);
}

/**
 * 讀 E校園「選課查詢」課表頁：學年學期與每門課的時段。
 * 頁面看不懂（沒有學期、沒有課表）就回 null，不猜。
 */
export function parseEcampusCourseTable(html: string): EcampusCourseTimes | null {
  const document = parseFragment(html) as unknown as Node;
  const pageText = clean(cellText(document));
  const term = /(\d{2,3})\s*學年度?\s*第\s*([12一二])\s*學期/.exec(pageText);
  if (!term) return null;
  let rows: string[][] | null = null;
  for (const table of tables(document)) {
    const all = tableRows(table);
    const header = all.findIndex(isHeader);
    if (header >= 0) { rows = all.slice(header + 1); break; }
  }
  if (!rows) return null;
  const courses: TimetableCourse[] = [];
  for (const cells of rows) {
    if (cells.length < 7 || isHeader(cells)) continue;
    const code = cells[0]!;
    const name = ecampusCourseName(cells[2]!);
    if (!code || !name || !/^\d+(?:\.\d+)?$/.test(cells[4]!)) continue;
    const slots = parseEcampusMeetings(cells[5]!);
    if (!slots) continue;
    courses.push({ name, code, slots });
    if (courses.length >= ECAMPUS_COURSE_TIMES_MAX_COURSES) break;
  }
  return parseEcampusCourseTimes({
    academicYear: Number(term[1]),
    semester: term[2] === '1' || term[2] === '一' ? 1 : 2,
    courses,
  });
}

export type EcampusLoginCourseRead = (input: {
  account: string;
  password: string;
  /** TronClass 個人資料的 user_no；E校園課表頁的學號要和它相同才用。 */
  profileUserNo: string;
  signal: AbortSignal;
}) => Promise<EcampusCourseTimes | null>;

/**
 * 用使用者剛在 TronClass 登入輸入的帳密讀一次 E校園課表，讀完就丟掉 E校園的連線。
 * 不保存帳密、cookie 或學號；任何失敗都回 null，不影響 TronClass 登入。
 */
export function createEcampusLoginCourseRead(
  dependencies: { gateway?: Pick<PuCampusGateway, 'loginStudent'>; timeoutMs?: number } = {},
): EcampusLoginCourseRead {
  return async ({ account, password, profileUserNo, signal }) => {
    if (!isPuEcampusLoginCourseReadEnabled() || signal.aborted) return null;
    const expected = canonicalizePuStudentId(profileUserNo);
    if (!expected) return null;
    const timeoutMs = dependencies.timeoutMs ?? ECAMPUS_LOGIN_READ_TIMEOUT_MS;
    const stop = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    try {
      const gateway = dependencies.gateway ?? createPuCampusGateway({ ecampusLoginCourseRead: true });
      const login = await gateway.loginStudent(account, password, {
        timeoutMs, hopTimeoutMs: Math.min(ECAMPUS_LOGIN_HOP_TIMEOUT_MS, timeoutMs), signal: stop, coursePage: true,
      });
      if (stop.aborted || !login.coursePage) return null;
      // 只用 E校園課表頁自己顯示的學號比對 TronClass 的 user_no；不解析輸入的帳號。
      if (canonicalizePuStudentId(login.studentId) !== expected) {
        logCampusLoginInfo({ stage: 'ecampus-course-times', identityMatched: false });
        return null;
      }
      return parseEcampusCourseTable(login.coursePage);
    } catch {
      return null;
    }
  };
}

export const readEcampusCourseTimesAtLogin = createEcampusLoginCourseRead();
