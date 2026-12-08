import {
  LECTURE_WATCH_PERIODS,
  lectureWatchSchoolId,
  parseLectureWatchRequest,
  type LectureWatchWindow,
} from './lectureWatchWindow';

export type LectureWatchEdit = { weekday: number; fromWeekday?: number; fromStartMinute?: number };

export type AssignmentWatchRule = {
  version: 1;
  enabled: true;
  kind: 'unsubmitted-due-tomorrow';
  schoolId: string;
};

const ruleNonce = /^[A-Za-z0-9_-]{8,64}$/;

/** Existing installations used the canonical school ID for their first rule. */
export function lectureRuleSchool(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const [school, nonce, ...extra] = id.split('~');
  if (extra.length || (nonce !== undefined && !ruleNonce.test(nonce))) return null;
  return school && lectureWatchSchoolId(school) === school ? school : null;
}

export function lectureRuleId(school: string, nonce: string): string {
  const canonical = lectureWatchSchoolId(school);
  if (!canonical || typeof nonce !== 'string' || !ruleNonce.test(nonce)) throw new Error('無法建立這個校園的講座提醒識別碼。');
  return canonical + '~' + nonce;
}

export function readAssignmentWatch(value: unknown, schoolId: string): AssignmentWatchRule | null {
  const canonical = lectureWatchSchoolId(schoolId);
  if (!canonical || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (
    row.version !== 1 ||
    row.enabled !== true ||
    row.kind !== 'unsubmitted-due-tomorrow' ||
    row.schoolId !== canonical
  )
    return null;
  return { version: 1, enabled: true, kind: 'unsubmitted-due-tomorrow', schoolId: canonical };
}

function compactCommand(input: string) {
  return input.length <= 160 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input)
    ? input
        .normalize('NFKC')
        .trim()
        .replace(/[\s,、]/gu, '')
        .replace(/[.!?。]+$/u, '')
    : '';
}

const day = '(?:週|周|星期|禮拜)([一二三四五六日天])';
const sourceDay = day + '(早上|上午|下午|晚上|晚間)?';
const lecture = '(?:(?:空檔|關注)的?)?(?:校園)?(?:講座|演講)(?:的?(?:提醒|條件|規則))?';
const editPrefix = '^(?:請(?:你)?|麻煩(?:你)?)?(?:幫我)?(?:把|將)?';
const change = '(?:改到|改成|改為|改在|調到|調整到|移到|換到)';
const beforeSubject = new RegExp(
  editPrefix + '(?:每?' + sourceDay + '的?)?' + lecture + change + '每?' + day + '$',
  'u',
);
const afterSubject = new RegExp(
  editPrefix + lecture + '從每?' + sourceDay + change + '每?' + day + '$',
  'u',
);

export function parseLectureWatchEdit(input: string): LectureWatchEdit | null {
  const command = compactCommand(input);
  const match = beforeSubject.exec(command) ?? afterSubject.exec(command);
  if (!match) return null;
  const weekday = (word: string) => '一二三四五六日'.indexOf(word === '天' ? '日' : word) + 1;
  const period = match[2] === '早上' ? '上午' : match[2] === '晚間' ? '晚上' : match[2];
  return {
    weekday: weekday(match[3]),
    ...(match[1] && { fromWeekday: weekday(match[1]) }),
    ...(period && {
      fromStartMinute: LECTURE_WATCH_PERIODS[period as keyof typeof LECTURE_WATCH_PERIODS][0],
    }),
  };
}

export function matchesLectureWatchEdit(rule: LectureWatchWindow, edit: LectureWatchEdit): boolean {
  return (
    (edit.fromWeekday === undefined || rule.weekday === edit.fromWeekday) &&
    (edit.fromStartMinute === undefined || rule.startMinute === edit.fromStartMinute)
  );
}

const due =
  '(?:我的?)?(?:有)?(?:作業(?:在)?(?:明天|明日)(?:就)?(?:到期|截止)|(?:明天|明日)(?:到期|截止)的?作業)';
const pending =
  '(?:(?:但|而且|而|卻|且|又|也)?我?(?:還沒(?:有)?|尚未|仍未|未)(?:繳交|提交|交出|交|繳))';
const reminder = '(?:的話|的時候|時)?(?:也)?(?:就|要|請|記得)?(?:主動)?(?:提醒|通知)我';
const standingAssignment = new RegExp(
  '^(?:(?:幫我|請你)?記住(?:這個條件)?[:：]?)?(?:每天)?(?:如果|若|當|只要)?' +
    due +
    pending +
    reminder +
    '$',
  'u',
);
const remindAboutWork =
  /^(?:請)?(?:每天)?(?:提醒|通知)我(?:明天|明日)(?:到期|截止)(?:而且|但|且)?(?:我)?(?:還沒|尚未|未)(?:交|繳交|提交)的作業$/u;

export function isAssignmentWatchRequest(input: string): boolean {
  const command = compactCommand(input);
  return standingAssignment.test(command) || remindAboutWork.test(command);
}

export function isWatchListRequest(input: string): boolean {
  return /^(?:(?:請|幫我)?(?:列出|查看|顯示)(?:我(?:的)?)?(?:所有|全部|目前)?(?:的)?(?:提醒條件|提醒規則)|我(?:目前|現在)?有(?:哪些|什麼)(?:提醒條件|提醒規則)|你(?:目前|現在)?(?:幫我)?(?:記住|記得)(?:了)?哪些(?:提醒)?條件)$/u.test(
    compactCommand(input),
  );
}

function unquote(clause: string): string {
  const value = clause.trim();
  return /^(?:「[^「」]*」|『[^『』]*』|"[^"]*")$/u.test(value) ? value.slice(1, -1).trim() : value;
}

/** Two complete explicit requests draft two independent rules. Never consume a third action. */
export function parseLectureAndAssignmentPair(input: string): LectureWatchWindow | null {
  if (input.length > 160 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input)) return null;
  const text = input
    .normalize('NFKC')
    .trim()
    .replace(
      /^(?:請)?(?:你)?(?:同時)?(?:幫我)?(?:同時)?記住(?:以下)?(?:這)?(?:兩(?:條|個)?(?:提醒)?條件)?[:：]?\s*/u,
      '',
    );
  for (const boundary of text.matchAll(
    /[,;、]\s*(?:(?:另外|還有|以及|跟|和)\s*)?|以及|還有|另外|跟|和/gu,
  )) {
    const left = unquote(text.slice(0, boundary.index));
    const right = unquote(text.slice(boundary.index + boundary[0].length));
    if (isAssignmentWatchRequest(right)) {
      const lecture = parseLectureWatchRequest(left);
      if (lecture) return lecture;
    }
    if (isAssignmentWatchRequest(left)) {
      const lecture = parseLectureWatchRequest(right);
      if (lecture) return lecture;
    }
  }
  return null;
}
