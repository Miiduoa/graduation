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
const { decodeTronClassCourseGrades } = require('../src/tronClassCourseGrades.ts');
require.extensions['.ts'] = original;

const expected = { courseId: 101, revision: 'a'.repeat(32) };
const value = { source: 'tronclass', schoolId: 'pu', ...expected, fetchedAt: '2026-12-06T00:00:00.000Z',
  totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } };

test('decodes an exact current binding/course result and preserves a published zero', () => {
  assert.deepEqual(decodeTronClassCourseGrades(value, expected), value);
});

for (const state of ['published', 'unpublished', 'unavailable']) {
  test(`keeps an independently ${state} raw score`, () => {
    const row = { ...value, rawScore: { state, score: state === 'published' ? 0 : null } };
    assert.deepEqual(decodeTronClassCourseGrades(row, expected), row);
  });
}

for (const [name, change] of [
  ['wrong source', { source: 'another' }], ['wrong school', { schoolId: 'another' }],
  ['wrong course', { courseId: 102 }], ['string course', { courseId: '101' }],
  ['changed binding', { revision: 'b'.repeat(32) }], ['unversioned response', { revision: undefined }],
  ['missing time', { fetchedAt: undefined }], ['invalid time', { fetchedAt: '2026-02-30T00:00:00.000Z' }],
  ['noncanonical time', { fetchedAt: '2026-12-06T00:00:00Z' }],
  ['opaque school payload', { self_score: { total_score: 98 } }], ['private identity', { studentId: 12 }],
]) {
  test(`rejects ${name}`, () => assert.equal(decodeTronClassCourseGrades({ ...value, ...change }, expected), null));
}

for (const [index, grade] of [
  null, [], {}, { state: 'published', score: null }, { state: 'published', score: '0' },
  { state: 'published', score: Number.NaN }, { state: 'published', score: Infinity },
  { state: 'unpublished', score: 92 }, { state: 'unavailable', score: 0 },
  { state: 'unknown', score: null }, { state: 'published', score: 0, studentId: 12 },
].entries()) {
  test(`rejects inconsistent or private score payload ${index}`, () => {
    assert.equal(decodeTronClassCourseGrades({ ...value, totalScore: grade }, expected), null);
    assert.equal(decodeTronClassCourseGrades({ ...value, rawScore: grade }, expected), null);
  });
}

test('never treats missing caller scope or invalid IDs as trusted expected context', () => {
  for (const scope of [null, undefined, {}, { ...expected, courseId: 0 }, { ...expected, revision: '' }]) {
    assert.equal(decodeTronClassCourseGrades(value, scope), null);
  }
});
