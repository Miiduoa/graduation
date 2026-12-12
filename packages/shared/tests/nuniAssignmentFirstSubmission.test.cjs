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
const { submitFirstNuniAssignment } = require('../src/nuniAssignmentFirstSubmission.ts');
const { NuniError } = require('../src/nuni.ts');
require.extensions['.ts'] = original;

const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const assignmentId = 'cwa_22222222-2222-4222-8222-222222222222';
const accountId = 'pa_33333333-3333-4333-8333-333333333333';
const otherAccountId = 'pa_44444444-4444-4444-8444-444444444444';
const body = '使用者提供的原文\n  保留段落縮排。';
const idempotencyKey = 'av2_0123456789abcdef0123456789abcdef:text';
const route = `class-workspaces/${workspaceId}/assignments/${assignmentId}/submit-first`;
function receipt() {
  return {
    id: assignmentId, workspaceId, title: '合成作業', instructions: '自行提供原文',
    state: 'open', dueAt: null, createdAt: '2026-12-10T01:00:00.000Z', closedAt: null,
    unitId: null, unitTitle: null, submissionCount: 1,
    mySubmission: {
      assignmentId, platformAccountId: accountId, displayName: '合成同學', body,
      state: 'submitted', submittedAt: '2026-12-11T01:00:00.000Z',
      teacherFeedback: null, reviewedAt: null,
    },
  };
}

test('uses only the atomic endpoint and preserves original text and idempotency key', async () => {
  const calls = [];
  const result = await submitFirstNuniAssignment(async (...args) => {
    calls.push(args);
    return receipt();
  }, accountId, workspaceId, assignmentId, body, idempotencyKey);
  assert.equal(result.mySubmission.body, body);
  assert.deepEqual(calls, [[route, { body, idempotencyKey }]]);
});

for (const [name, change] of [
  ['another workspace', item => { item.workspaceId = 'cw_55555555-5555-4555-8555-555555555555'; }],
  ['another assignment', item => {
    item.id = 'cwa_66666666-6666-4666-8666-666666666666';
    item.mySubmission.assignmentId = item.id;
  }],
  ['another account', item => { item.mySubmission.platformAccountId = otherAccountId; }],
  ['missing submission', item => { item.mySubmission = null; }],
]) {
  test(`rejects an atomic response for ${name}`, async () => {
    const item = receipt();
    change(item);
    await assert.rejects(submitFirstNuniAssignment(async () => item, accountId,
      workspaceId, assignmentId, body, idempotencyKey), { status: 502, code: 'INVALID_RESPONSE' });
  });
}

test('resolves account after transport so a changed session cannot accept the old account receipt', async () => {
  let current = accountId;
  await assert.rejects(submitFirstNuniAssignment(async () => {
    current = otherAccountId;
    return receipt();
  }, async () => current, workspaceId, assignmentId, body, idempotencyKey),
  { status: 502, code: 'INVALID_RESPONSE' });
});

test('rejects malformed route identifiers before sending any request', async () => {
  let calls = 0;
  const transport = async () => { calls++; return receipt(); };
  await assert.rejects(submitFirstNuniAssignment(transport, accountId,
    `${workspaceId}/submit`, assignmentId, body, idempotencyKey));
  await assert.rejects(submitFirstNuniAssignment(transport, accountId,
    workspaceId, `${assignmentId}/submit`, body, idempotencyKey));
  assert.equal(calls, 0);
});

for (const [name, failure] of [
  ['older host', new NuniError(404, 'NOT_FOUND')],
  ['unknown result', new Error('synthetic response lost')],
]) {
  test(`does not retry or fall back to the updating route after ${name}`, async () => {
    const calls = [];
    await assert.rejects(submitFirstNuniAssignment(async (...args) => {
      calls.push(args);
      throw failure;
    }, accountId, workspaceId, assignmentId, body, idempotencyKey), error => error === failure);
    assert.deepEqual(calls, [[route, { body, idempotencyKey }]]);
  });
}
