/* eslint-disable @typescript-eslint/no-require-imports */
/* global require */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const original = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { decodeTronClassOtherActivities: decode, normalizeTronClassOtherActivityType: normalize,
  TRONCLASS_OTHER_ACTIVITY_TYPES: types } = require('../src/tronClassOtherActivities.ts');
require.extensions['.ts'] = original;

const expected = { courseIds: [101, 102], courseId: 101 };
const row = { id: 701, courseId: 101, title: '課堂點名', type: 'attendance',
  href: 'https://tronclass.pu.edu.tw/course/101/content' };

for (const type of types) {
  test(`normalizes observed ${type} without inventing a route or state`, () => {
    assert.equal(normalize(` ${type.toUpperCase()} `), type);
    const input = [{ ...row, type }];
    const result = decode(input, expected);
    assert.deepEqual(result, input);
    assert.notEqual(result, input);
    assert.notEqual(result[0], input[0]);
  });
}

test('distinguishes a supplied empty collection from missing or invalid data', () => {
  assert.deepEqual(decode([], expected), []);
  for (const value of [undefined, null, {}, '', new Array(1)]) assert.equal(decode(value, expected), null);
});

test('does not classify unknown source kinds as a verified school action', () => {
  for (const value of ['peer_review', 'peer-review', 'questionnaire', 'material', '', null, {}, ' '.repeat(41)]) {
    assert.equal(normalize(value), null);
  }
});

for (const [name, change] of [
  ['string id', { id: '701' }], ['zero id', { id: 0 }], ['unsafe id', { id: Number.MAX_SAFE_INTEGER + 1 }],
  ['non-integer course', { courseId: 101.5 }], ['foreign course', { courseId: 999 }],
  ['another indexed course', { courseId: 102, href: 'https://tronclass.pu.edu.tw/course/102/content' }],
  ['empty title', { title: ' ' }], ['oversized title', { title: '字'.repeat(301) }],
  ['noncanonical type', { type: ' Forum ' }], ['unsupported type', { type: 'peer_review' }],
  ['invented completion', { completed: true }], ['private payload', { data: { response: 'private' } }],
]) {
  test(`rejects ${name}`, () => assert.equal(decode([{ ...row, ...change }], expected), null));
}

for (const href of [
  'https://untrusted.invalid/course/101/content', 'http://tronclass.pu.edu.tw/course/101/content',
  'https://tronclass.pu.edu.tw/course/102/content', 'https://tronclass.pu.edu.tw/course/101/content#activity/701',
  'https://tronclass.pu.edu.tw/course/101/content?next=private',
  'https://user@tronclass.pu.edu.tw/course/101/content', 'https://tronclass.pu.edu.tw/api/activities/701',
]) {
  test(`rejects a noncanonical course link ${href}`, () => assert.equal(decode([{ ...row, href }], expected), null));
}

test('rejects duplicate IDs within a course but keeps independent course namespaces', () => {
  assert.equal(decode([row, row], expected), null);
  const rows = [row, { ...row, courseId: 102, href: 'https://tronclass.pu.edu.tw/course/102/content' }];
  assert.deepEqual(decode(rows, { courseIds: [101, 102] }), rows);
});

test('bounds both the trusted course index and response collection', () => {
  assert.equal(decode(Array.from({ length: 5001 }, (_, n) => ({ ...row, id: n + 1 })), expected), null);
  for (const scope of [undefined, null, {}, { courseIds: [101, 101] }, { courseIds: [0] },
    { courseIds: ['101'] }, { courseIds: new Array(1) }, { courseIds: [101], courseId: 102 },
    { courseIds: Array.from({ length: 1001 }, (_, n) => n + 1) }]) {
    assert.equal(decode([], scope), null);
  }
});

test('accepts another listed school only when every link uses that same school', () => {
  const thu = { ...row, href: 'https://ilearn.thu.edu.tw/course/101/content' };
  assert.deepEqual(decode([thu, { ...thu, id: 702 }], expected), [thu, { ...thu, id: 702 }]);
  assert.equal(decode([thu, { ...row, id: 702 }], expected), null);
  assert.equal(decode([{ ...row, href: 'https://example.edu.tw/course/101/content' }], expected), null);
});
