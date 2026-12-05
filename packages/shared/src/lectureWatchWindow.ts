import { announcementTopicsDocId } from './announcementWatch';
import { toPublicSchoolId } from './schoolIds';

export const LECTURE_WATCH_PERIODS = {
  上午: [480, 720],
  下午: [720, 1080],
  晚上: [1080, 1320],
} as const;
export type LectureWatchWindow = { weekday: number; startMinute: number; endMinute: number };
const weekdayNames = '一二三四五六日';

export function lectureWatchSchoolId(value: unknown): string | null {
  return typeof value === 'string' && announcementTopicsDocId(value)
    ? toPublicSchoolId(value)
    : null;
}

export function validLectureWindow(window: LectureWatchWindow): boolean {
  return (
    Number.isInteger(window.weekday) &&
    window.weekday >= 1 &&
    window.weekday <= 7 &&
    Object.values(LECTURE_WATCH_PERIODS).some(
      ([from, to]) => window.startMinute === from && window.endMinute === to,
    )
  );
}

// Keep both conditions and the requested notification mandatory in either clause order.
const when =
  '(?:每(?:個)?)?(?:週|周|星期|禮拜)([一二三四五六日天])(?:的)?(早上|上午|下午|晚上|晚間)';
const conditional = '(?:只要|如果|若|當)?';
const free =
  '(?:我)?(?:剛好)?(?:有空(?:檔)?|沒(?:有)?(?:課也沒(?:有)?行程|排其他行程)|(?:課表|課程)(?:和|跟|與)(?:行事曆|行程)都(?:有空|沒(?:有)?安排))';
const talks = '(?:剛好)?有(?:一場)?我(?:所)?(?:關注|追蹤|留意|感興趣)的(?:校園)?(?:講座|演講)';
const notify = '(?:的時候|的話|時)?(?:就|再)?(?:請|記得)?(?:主動)?(?:提醒|通知)我';
const prefix = '^(?:(?:請(?:你)?|幫我)?記住(?:這個條件)?[:：]?)?' + conditional + '(?:我在|我)?';
const join = '(?:(?:而且|並且|同時|剛好)?(?:又|也|且)?|並)';
const forward = new RegExp(prefix + when + conditional + free + join + talks + notify + '$', 'u');
const reversed = new RegExp(prefix + when + conditional + talks + join + free + notify + '$', 'u');

const freeThenNotify = new RegExp(
  prefix +
    when +
    conditional +
    free +
    '(?:時|的話)?(?:就|請|記得)?(?:主動)?(?:提醒|通知)我(?:有)?(?:我)?(?:所)?(?:關注|追蹤|留意|感興趣)的(?:校園)?(?:講座|演講)$',
  'u',
);

export function parseLectureWatchRequest(input: string): LectureWatchWindow | null {
  if (typeof input !== 'string' || input.length > 160 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input))
    return null;
  const text = input
    .normalize('NFKC')
    .replace(/[\s,，、]/gu, '')
    .replace(/[!?.。]+$/u, '');
  const match = forward.exec(text) ?? reversed.exec(text) ?? freeThenNotify.exec(text);
  if (!match) return null;
  const weekday = weekdayNames.indexOf(match[1] === '天' ? '日' : match[1]) + 1;
  const period = match[2] === '早上' ? '上午' : match[2] === '晚間' ? '晚上' : match[2];
  const [startMinute, endMinute] =
    LECTURE_WATCH_PERIODS[period as keyof typeof LECTURE_WATCH_PERIODS];
  return { weekday, startMinute, endMinute };
}

export function formatLectureWatchWindow(window: LectureWatchWindow): string {
  if (!validLectureWindow(window)) return '未辨識的時段';
  const period = Object.entries(LECTURE_WATCH_PERIODS).find(
    ([, [from]]) => from === window.startMinute,
  )![0];
  const hour = (minute: number) => String(minute / 60).padStart(2, '0') + ':00';
  return (
    '每週' +
    weekdayNames[window.weekday - 1] +
    period +
    ' ' +
    hour(window.startMinute) +
    '–' +
    hour(window.endMinute) +
    '（台灣時間）'
  );
}
