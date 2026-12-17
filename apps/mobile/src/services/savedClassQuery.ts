import { classDate } from '@campus/shared/src/timetable/classExceptions';
import type { OnDeviceSchoolContext, SavedClassOccurrence } from './onDeviceSchoolContext';

export type SavedClassRead = {
  uid: string;
  owner?: string;
  schoolId: string;
  classes: SavedClassOccurrence[];
  updatedAt: string | null;
  focus?: 'room' | 'time';
  currentAt?: string;
};

type ClassQuery = {
  window: 'current' | 'next' | 'today';
  focus?: SavedClassRead['focus'];
  followUp?: boolean;
};

export function savedClassQuery(question: string, previous?: SavedClassRead): ClassQuery | null {
  const text = question.trim().replace(/[？?！!。]+$/, '').replace(/\s+/g, '')
    .replace(/^(?:請問|幫我查一下|幫我查|想知道)/, '');
  const current = text.replace(/^(?:今天)?我?/, '');
  if (/^(?:現在|目前|這個時段|這一?節(?:課)?)(?:我)?(?:有(?:沒有)?(?:要上|在上|上)?課|(?:要|在|正在)?上課(?:了)?|(?:是|有|要上|在上|正在上|上)?(?:什麼課|哪(?:一)?(?:堂|門|節)課))(?:嗎|呢|啊)?$/.test(current) ||
      /^正在上(?:什麼課|哪(?:一)?(?:堂|門|節)課)(?:呢)?$/.test(current)) return { window: 'current' };
  const next = text.match(/^(今天)?(?:我的?)?(?:下(?:一)?[堂節](?:課)?|接下來的?課)(.*)$/);
  if (next && /^(?:是?(?:什麼課?|哪(?:一)?(?:堂|門)(?:課)?|什麼時候|在哪(?:裡|一?[間個]教室)?(?:上課)?|幾點(?:開始|上課)?)|要?上什麼(?:課)?|的?教室在哪(?:裡)?|在什麼地方|呢)?$/.test(next[2])) {
    return { window: next[1] ? 'today' : 'next' };
  }
  // A time word alone does not turn a question about the student's location into a timetable lookup.
  const explicitCurrent = /^我?(?:現在|目前)的?(?:這一?[堂節門](?:課)?|上的課|課程|課|(?=在哪(?:裡|邊|[間個]教室)?上課|幾點(?:下課|上課)))/;
  const detail = text.replace(explicitCurrent, '').replace(/^(?:所以|那麼)?(?:[這那]一?[堂節門](?:課)?|那)?的?/, '');
  const currentDetail = explicitCurrent.test(text) || (!previous?.classes.length && /^這一?[堂節](?:課)?/.test(text));
  if (!currentDetail && !previous?.classes.length) return null;
  const window = currentDetail || previous?.currentAt ? 'current' : 'next';
  if (/^(?:在哪(?:裡|邊|兒)?(?:上課)?|在哪(?:一)?[間個](?:教室)?(?:上課)?|哪(?:一)?[間個]教室|教室在哪(?:裡)?|上課地點)(?:呢|啊|呀)?$/.test(detail)) {
    return { window, focus: 'room', followUp: !currentDetail };
  }
  if (/^(?:幾點(?:開始|上課|下課|結束)?|什麼時候(?:開始|上課|下課|結束)|上課時間)(?:呢|啊|呀)?$/.test(detail)) {
    return { window, focus: 'time', followUp: !currentDetail };
  }
  return null;
}

type SavedClassAnswer = {
  tool: 'saved-timetable';
  content: string;
  route?: '/timetable' | '/timetable/import';
  savedClassRead?: SavedClassRead;
};

function sameOccurrence(a: SavedClassOccurrence, b: SavedClassOccurrence) {
  return a.term === b.term && a.courseId === b.courseId && a.date === b.date && a.startTime === b.startTime;
}

export function answerSavedClassQuery(
  query: ClassQuery, context: OnDeviceSchoolContext, uid: string, previous?: SavedClassRead, owner?: string,
): SavedClassAnswer {
  const { timetable, schoolId } = context;
  const fallback = (content: string): SavedClassAnswer => ({
    tool: 'saved-timetable', content, route: '/timetable',
  });
  if (!uid && !owner) return fallback('請先登入校園帳號，再從「我的課表」確認這台手機儲存的課程。');
  const current = query.window === 'current';
  const classes = current ? timetable.currentClasses : timetable.nextClasses;
  if (owner && timetable.source === 'not-available') {
    return { tool: 'saved-timetable', route: '/timetable/import', content: '這個 nuni 帳號在這台手機還沒有可核對的課表。匯入本學期的課表後，就能查時間和教室。' };
  }
  if (timetable.source === 'unreadable') return fallback('這台手機暫時讀不到已存的課表。請開啟「我的課表」重新讀取。');
  if (!classes) return fallback(timetable.source === 'not-available'
    ? '這台手機還沒有可核對的個人課表。請先開啟「我的課表」匯入或儲存課程。'
    : `手機課表的資料不足，無法確認${current ? '這個時段的課程' : '下一堂課'}。請開啟「我的課表」核對學期與上課時間。`);
  if (query.followUp && (!previous || previous.uid !== uid || previous.owner !== owner || previous.schoolId !== schoolId ||
      previous.classes.length !== classes.length ||
      !previous.classes.every((prior) => classes.some((item) => sameOccurrence(prior, item))))) {
    return fallback(`手機課表已無法核對剛才那堂課的原時段。可以再問一次「${current ? '我現在有課嗎？' : '下一堂課是什麼？'}」查看目前的安排。`);
  }
  const savedClassRead: SavedClassRead = {
    uid, ...(owner && { owner }), schoolId, classes, updatedAt: timetable.updatedAt,
    ...(classes.length && query.focus ? { focus: query.focus } : {}), ...(current ? { currentAt: context.checkedAt } : {}),
  };
  if (!classes.length) {
    if (current) return { ...fallback('依這份手機課表，這個時段沒有排課。'), savedClassRead };
    return fallback('這份手機課表在接下來七天沒有已排定、尚未開始的課程。');
  }
  if (query.window === 'today' && classes[0].date !== classDate(new Date(context.checkedAt))) {
    return fallback('依這份手機課表，今天剩下的時間沒有尚未開始的課程。');
  }
  const content = classes.map((item) =>
    `${item.name}｜${item.date} ${item.startTime}–${item.endTime <= item.startTime ? '隔日 ' : ''}${item.endTime}｜${item.room || '教室未填'}`,
  ).join('\n');
  return {
    tool: 'saved-timetable',
    content,
    savedClassRead,
  };
}

/** Recognize a read-only gap before the next class, not arbitrary compounds. */
export function isNextSavedClassGapQuestion(question: string): boolean {
  const text = question.normalize('NFKC').replace(/\s+/gu, '').replace(/[。.!！?？]+$/u, '');
  return /^(?:(?:請|幫我|請幫我)?(?:看|查|查看|查詢)(?:一下)?我的課表[,、:]?)?(?:找出|找|查|看看|算一下)?下一[堂節]課(?:開始|上課)?(?:以前|之前|前)(?:的)?(?:空檔|空堂)(?:[,、:]?(?:告訴我)?(?:有)?(?:多久|幾分鐘)(?:[,、:]?(?:可以|能)(?:拿來)?做什麼)?)?$/u.test(text);
}

export function answerNextSavedClassGap(context: OnDeviceSchoolContext): SavedClassAnswer {
  const { checkedAt, timetable } = context;
  const reply = (content: string, route: SavedClassAnswer['route'] = '/timetable'): SavedClassAnswer =>
    ({ tool: 'saved-timetable', content, route });
  if (timetable.source === 'not-available') return reply('這個帳號在這台手機尚無可核對的課表，不能判定是否有課或空檔。請先匯入或儲存這學期的課表。', '/timetable/import');
  const { nextClasses, currentClasses } = timetable;
  const now = Date.parse(checkedAt);
  if (timetable.source !== 'saved-device-copy' || !nextClasses || !currentClasses || !Number.isFinite(now))
    return reply('目前無法從手機課表核對下一節課與空檔，請到「我的課表」核對學期與時間。');
  if (!nextClasses.length)
    return reply('從這份手機課表未查到接下來七天的下一節課；沒有可用來計算空檔的上課時間，不代表校方沒有排課。');
  const time = (date: string, clock: string) => Date.parse(date + 'T' + clock + ':00+08:00');
  const next = [...nextClasses].sort((a, b) => time(a.date, a.startTime) - time(b.date, b.startTime))[0];
  const start = time(next.date, next.startTime);
  const currentEnds = currentClasses.map(item => time(item.date, item.endTime));
  if (!Number.isFinite(start) || start <= now || currentEnds.some(end => !Number.isFinite(end)))
    return reply('手機課表的上課時間不完整，不能可靠地計算空檔。請開啟「我的課表」核對。');
  const nextLine = '依這份手機課表，下一節是「' + next.name + '」，' + next.date + ' ' + next.startTime + ' 開始。';
  if (next.date !== classDate(new Date(now))) return reply(nextLine + ' 下一節不是今天，不能把跨日時間算成一段課間空檔。');
  const minutes = Math.floor((start - Math.max(now, ...currentEnds)) / 60_000);
  if (minutes <= 0) return reply(nextLine + ' 目前到下一節開始前沒可用的完整分鐘，建議先準備上課。');
  const basis = currentEnds.length ? '目前課程下課後' : '從現在到上課前';
  const tip = minutes >= 60 ? '可以安排一段作業或複習，記得留時間走到教室。'
    : minutes >= 20 ? '可以複習筆記或處理一件短待辦，記得預留走到教室的時間。'
      : '建議先移動到教室，再利用剩下時間快速看課前筆記。';
  return reply(nextLine + basis + '約有 ' + minutes + ' 分鐘。' + tip);
}
