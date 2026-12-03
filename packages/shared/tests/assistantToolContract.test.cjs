/* eslint-disable @typescript-eslint/no-require-imports */
/* global require */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const original = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => {
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  module._compile(source, filename);
};
const {
  assistantCalendarCreateContract,
  parseAssistantCalendarCreateReceipt,
} = require('../src/assistantCalendarTool.ts');
require.extensions['.ts'] = original;

const mutationId = 'av2_0123456789abcdef0123456789abcdef';
const event = { title: '資料結構作業', date: '2026-11-07', allDay: false, startTime: '20:00', endTime: '21:00' };
const plan = (overrides = {}) => ({
  planId: 'plan_0001', mutationId, args: event, argsDigest: 'digest', preview: {},
  sources: [], expiresAt: '2026-11-07T10:05:00.000Z', ...overrides,
});
const receipt = () => ({
  version: 1, operation: 'calendar.create', status: 'verified', schoolId: 'pu', mutationId,
  verifiedAt: '2026-11-07T10:01:00.000Z', storage: 'synced', revision: 2, replay: false,
  record: {
    ...event, id: mutationId, kind: 'events', schoolId: 'pu', academicYear: '', semester: '',
    batchId: mutationId, importedAt: '2026-11-07T10:00:00.000Z',
    source: { type: 'paste', name: '助理確認', line: 1, rawText: '' },
  },
});
const scope = { schoolId: 'pu', storage: 'synced' };

test('工具名稱與風險等級固定，寫入工具必須經過確認', () => {
  assert.equal(assistantCalendarCreateContract.name, 'calendar.create');
  assert.equal(assistantCalendarCreateContract.risk, 'write');
});

test('parseArgs 沿用原有事件驗證：接受合法事件，拒絕無效或多餘欄位', () => {
  assert.deepEqual(assistantCalendarCreateContract.parseArgs(event), event);
  for (const value of [
    { ...event, endTime: '19:00' }, { ...event, token: 'untrusted' },
    { ...event, title: ' 字首空白' }, null, [],
  ]) assert.throws(() => assistantCalendarCreateContract.parseArgs(value));
});

test('收據以 plan 的 mutationId 與審閱事件核對，對應同一份原始收據', () => {
  const raw = receipt();
  assert.deepEqual(parseAssistantCalendarCreateReceipt(raw, plan(), scope), raw);
});

test('plan 與收據不一致時一律拒絕，不把不同內容當完成', () => {
  assert.throws(() => parseAssistantCalendarCreateReceipt(receipt(), plan({ mutationId: 'other-event-123' }), scope));
  assert.throws(() => parseAssistantCalendarCreateReceipt(receipt(), plan({ args: { ...event, title: '另一件事' } }), scope));
  assert.throws(() => parseAssistantCalendarCreateReceipt(receipt(), plan(), { ...scope, schoolId: 'nthu' }));
  assert.throws(() => parseAssistantCalendarCreateReceipt(receipt(), plan(), { schoolId: 'pu', storage: 'device' }));
});

test('HTTP 成功或任意 confirmed 欄位不是執行證據', () => {
  for (const value of [{}, { confirmed: true }, { ...receipt(), confirmed: true }, null, []]) {
    assert.throws(() => parseAssistantCalendarCreateReceipt(value, plan(), scope));
  }
});
