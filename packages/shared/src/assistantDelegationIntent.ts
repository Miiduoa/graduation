import { parseAssistantCalendarIntent } from './assistantCalendarIntent';

export type AssistantReminderLeadMinutes = 0 | 10 | 30 | 60;

export type AssistantCalendarReminderIntent =
  | { kind: 'draft'; calendarQuestion: string; leadMinutes: AssistantReminderLeadMinutes }
  | { kind: 'invalid'; message: string };

export type AssistantExecutionFollowup = 'status' | 'continue';

function commandText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string' || value.length > maxLength ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return null;
  const text = value.normalize('NFKC').trim().replace(/[。.!！?？]+$/u, '').trim();
  return text || null;
}

const reminderLead: Readonly<Record<string, AssistantReminderLeadMinutes>> = {
  '0分鐘': 0, '零分鐘': 0,
  '10分鐘': 10, '十分鐘': 10,
  '30分鐘': 30, '三十分鐘': 30, '半小時': 30,
  '60分鐘': 60, '六十分鐘': 60, '1小時': 60, '一小時': 60,
};

const unsupportedLeadMessage = '提醒時間可選行程開始時、提前 10 分鐘、30 分鐘或 1 小時，請指定其中一個時間。';

/**
 * A bounded two-step request. Only the first step is sent to the existing signed
 * calendar endpoint; the device reminder stays in an explicitly reviewed local
 * delegation. This parser grants no authority to either writer.
 */
export function parseAssistantCalendarReminderIntent(
  question: unknown,
  now = Date.now(),
): AssistantCalendarReminderIntent | null {
  const text = commandText(question, 360);
  if (!text || !Number.isFinite(now)) return null;
  // Split exactly one suffix. The calendar parser rejects a second instruction,
  // quoted content, extra appointments, negation, or punctuation in the title.
  const split = /^(.+?)(?:\s*[,，;；]\s*(?:(?:並且|並|然後|接著|同時)\s*)?|\s*(?:並且|並|然後|接著|同時)\s*|\s+)((?:提前|提早|在開始前|開始前|開始時|準時).+)$/u.exec(text);
  if (!split) return null;
  const calendar = parseAssistantCalendarIntent(split[1].trim(), now);
  if (!calendar) return null;
  const suffix = split[2].replace(/\s+/gu, '');
  // Never turn an additional command or an explicit refusal into a reminder.
  if (/[，,；;。!?？！「」『』"`]/u.test(suffix) ||
      /不用|不要|不需要|別|取消|刪除|改成|改為|然後|順便|另外|接著|同時|並且|以及|還要|也幫我|再幫我/u.test(suffix)) return null;
  const timed = /^(?:提前|提早|在開始前|開始前)(.+?)(?:提醒|通知)(?:我)?(?:一下)?$/u.exec(suffix);
  const atStart = /^(?:開始時|準時)(?:提醒|通知)(?:我)?(?:一下)?$/u.test(suffix);
  if (!timed && !atStart) return null;
  const leadText = timed?.[1].replace(/分$/u, '分鐘');
  const leadMinutes = atStart ? 0 : leadText !== undefined && Object.hasOwn(reminderLead, leadText)
    ? reminderLead[leadText] : undefined;
  if (leadMinutes === undefined) return { kind: 'invalid', message: unsupportedLeadMessage };
  if (calendar.kind === 'invalid') return calendar;
  const { event } = calendar;
  const triggerAt = Date.parse(`${event.date}T${event.startTime}:00+08:00`) - leadMinutes * 60_000;
  if (!Number.isFinite(triggerAt) || triggerAt <= now) {
    return { kind: 'invalid', message: '這個提醒時間已經過了，請調整行程時間或縮短提前提醒的時間。' };
  }
  return {
    kind: 'draft',
    // Freeze relative dates at interpretation time, including Taipei midnight.
    calendarQuestion: `幫我 ${event.date} ${event.startTime} 到 ${event.endTime} 安排${event.title}`,
    leadMinutes,
  };
}

/**
 * Deliberately narrow conversational continuations. Callers must resolve an
 * already issued, same-scope typed task; these words never authorize a new write
 * or replay a confirmation whose outcome is unknown.
 */
export function parseAssistantExecutionFollowup(question: unknown): AssistantExecutionFollowup | null {
  const text = commandText(question, 80)?.replace(/\s+/gu, '');
  if (!text) return null;
  const prefix = '(?:(?:請|麻煩)(?:你)?(?:幫我)?)?';
  const subject = '(?:(?:剛才|剛剛)(?:的)?(?:任務|操作|要求|事情|行程與提醒|行程和提醒)?|(?:這|那)(?:個|筆|項)?(?:任務|操作|要求|行程))?';
  const completed = '(?:完成|做好|處理好|做完|成功|好)';
  const questionEnd = `(?:(?:是否|有沒有)${completed}(?:了)?|(?:有|已經|都)?${completed}(?:了)?(?:嗎|了沒|沒有))`;
  if (new RegExp(`^${prefix}(?:(?:查一下|確認(?:一下)?|核對(?:一下)?))?${subject}${questionEnd}$`, 'u').test(text) ||
      new RegExp(`^${prefix}(?:查詢|查一下|確認|核對)${subject}(?:執行結果|完成狀態|處理進度)$`, 'u').test(text)) {
    return 'status';
  }
  if (new RegExp(`^(?:好[,，]?)?${prefix}(?:繼續|繼續處理|繼續完成|接著設定提醒|繼續設定提醒|繼續處理提醒|(?:只)?(?:繼續|接著|續做)(?:處理|完成)?(?:剩下|未完成)(?:的)?(?:步驟|部分|任務))$`, 'u').test(text)) {
    return 'continue';
  }
  return null;
}
