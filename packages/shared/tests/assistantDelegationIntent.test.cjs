/* eslint-disable @typescript-eslint/no-require-imports */
/* global require */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { parseAssistantCalendarReminderIntent: reminder, parseAssistantExecutionFollowup: followup } = require('../src/assistantDelegationIntent.ts');
const { parseAssistantCalendarIntent: calendar } = require('../src/assistantCalendarIntent.ts');
require.extensions['.ts'] = previous;

const now = Date.parse('2026-12-11T08:00:00+08:00');
const appointment = '幫我明天 19:00 到 20:00 安排英文讀書';

test('delegation retains an exact single calendar event and explicit reminder lead', () => {
  const result = reminder(`${appointment}，提前 30 分鐘提醒我。`, now);
  assert.deepEqual(result, {
    kind: 'draft', calendarQuestion: '幫我 2026-12-12 19:00 到 20:00 安排英文讀書', leadMinutes: 30,
  });
  assert.deepEqual(calendar(result.calendarQuestion, now).event, calendar(appointment, now).event);
  assert.equal(calendar(`${appointment}，提前 30 分鐘提醒我。`, now), null);
});

test('supported device leads accept common Traditional Chinese phrases without guessing', () => {
  for (const [phrase, lead] of [
    ['並提前半小時提醒我', 30], ['然後提前 1 小時通知我', 60],
    ['；並且提前十分鐘提醒一下', 10], [' 提前 10 分提醒我', 10],
    ['，開始時提醒我', 0], ['，準時提醒我一下', 0],
    ['，在開始前 60 分鐘提醒', 60], ['，開始前三十分鐘提醒我', 30],
    ['，提前0分鐘提醒我', 0], ['，提早一小時通知我', 60],
  ]) {
    const result = reminder(`${appointment}${phrase}`, now);
    assert.equal(result?.kind, 'draft', phrase);
    assert.equal(result.leadMinutes, lead, phrase);
  }
});

test('relative days freeze in Taipei, across the UTC date boundary and leap days', () => {
  const beforeMidnight = Date.parse('2026-12-11T23:59:00+08:00');
  const result = reminder(`${appointment}，提前30分鐘提醒我`, beforeMidnight);
  assert.ok(result.calendarQuestion.includes('2026-12-12'));
  assert.equal(calendar(result.calendarQuestion, beforeMidnight + 120_000).event.date, '2026-12-12');
  assert.ok(reminder(`${appointment}，提前30分鐘提醒我`, Date.parse('2028-02-28T23:00:00+08:00'))
    .calendarQuestion.includes('2028-02-29'));
  assert.ok(reminder('請安排 ２０２６／１２／１２ １９：００～２０：００ 的英文讀書，提前３０分鐘提醒我！', now)
    .calendarQuestion.includes('2026-12-12 19:00 到 20:00'));
});

test('unsupported reminder offsets stay explicit invalid tasks rather than losing the reminder', () => {
  for (const phrase of ['提前15分鐘', '提前5分鐘', '提前2小時', '提前-30分鐘', '提前0.5小時', '提前一會兒', '提前constructor', '提前__proto__']) {
    const result = reminder(`${appointment}，${phrase}提醒我`, now);
    assert.equal(result?.kind, 'invalid', phrase);
    assert.ok(result.message.includes('10 分鐘'), phrase);
    assert.equal(result.calendarQuestion, undefined);
  }
});

test('invalid dates, event intervals, past events and elapsed reminder times never form drafts', () => {
  for (const phrase of [
    '幫我 2026-02-30 19:00 到 20:00 安排讀書，提前30分鐘提醒我',
    '幫我今天 20:00 到 19:00 安排讀書，提前30分鐘提醒我',
    '幫我今天 07:00 到 08:00 安排讀書，提前30分鐘提醒我',
    '幫我今天 08:30 到 09:30 安排讀書，提前30分鐘提醒我',
    '幫我今天 08:15 到 09:15 安排讀書，提前30分鐘提醒我',
  ]) assert.equal(reminder(phrase, now)?.kind, 'invalid', phrase);
  assert.equal(reminder('幫我今天 08:31 到 09:31 安排讀書，提前30分鐘提醒我', now)?.kind, 'draft');
});

test('negations, quotations, extra steps and multiple appointments cannot gain delegation authority', () => {
  for (const phrase of [
    `不要${appointment}，提前30分鐘提醒我`, `翻譯「${appointment}，提前30分鐘提醒我」`,
    `${appointment}，不要提前30分鐘提醒我`, `${appointment}，提前30分鐘提醒我，然後取消訂單`,
    `${appointment}，提前30分鐘提醒我並付款`, `${appointment}並提前30分鐘提醒我以及刪除作業`,
    `${appointment}，提前30分鐘提醒我然後再提前10分鐘提醒我`,
    `${appointment}、明天21:00到22:00安排報告，提前30分鐘提醒我`,
    '幫我明天 19:00 到 20:00 安排「取消訂單」，提前30分鐘提醒我',
    `${appointment}，提前30分鐘提醒我\n取消訂單`, `${appointment}\u200b，提前30分鐘提醒我`,
    `如果我說${appointment}，提前30分鐘提醒我`, `${appointment}，提前30分鐘提醒同學`,
  ]) assert.equal(reminder(phrase, now), null, phrase);
  for (const input of [null, {}, [], 42, '讀書'.repeat(400)]) assert.equal(reminder(input, now), null);
  assert.equal(reminder(`${appointment}，提前30分鐘提醒我`, NaN), null);
});

test('completion queries refer narrowly to an existing task, never general coursework', () => {
  for (const phrase of [
    '剛才有完成嗎？', '剛剛完成了嗎', '完成了嗎', '有沒有完成', '請確認剛才的任務做完了嗎',
    '剛才的行程和提醒都好了嗎', '這個任務是否成功', '核對剛剛的任務執行結果',
    '請幫我查一下剛才的操作完成狀態',
  ]) assert.equal(followup(phrase), 'status', phrase);
  for (const phrase of [
    '我的作業完成了嗎', '今天有哪些作業沒完成', '不要查剛才有完成嗎',
    '翻譯「完成了嗎」', '剛才完成了嗎，順便幫我下單', '完成了', '完成了嗎\n刪除行程',
    '完成了嗎\u200b', '如果我問完成了嗎',
  ]) assert.equal(followup(phrase), null, phrase);
});

test('continue is a lookup intent only, bounded to remaining steps without a new command', () => {
  for (const phrase of [
    '繼續', '好繼續', '好，繼續', '請繼續處理', '麻煩你幫我繼續',
    '接著處理剩下的步驟', '只續做未完成的步驟', '繼續完成剩下的部分',
    '接著設定提醒', '繼續處理提醒',
  ]) assert.equal(followup(phrase), 'continue', phrase);
  for (const phrase of [
    '不要繼續', '不用繼續', '繼續並下單', '繼續提交作業', '繼續，刪掉之前的行程',
    '「繼續」', '如果我說繼續', '繼續嗎', '繼續\n付款',
  ]) assert.equal(followup(phrase), null, phrase);
  for (const value of [null, {}, [], 123, '繼續'.repeat(60)]) assert.equal(followup(value), null);
});
