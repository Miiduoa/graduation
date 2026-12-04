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
  isTronClassActorRevoked,
  isTronClassBindingRevoked,
  keepsTronClassConnectEntry,
} = require('../src/tronClassIntegration.ts');
require.extensions['.ts'] = original;

const retiredViews = [
  'TRONCLASS_BINDING_CHANGED',
  'TRONCLASS_RECONNECT_REQUIRED',
  'SESSION_EXPIRED',
  'SESSION_CHANGED',
  'SIGN_IN_REQUIRED',
];
const keepConnect = [
  'TRONCLASS_RECONNECT_REQUIRED',
  'SESSION_EXPIRED',
  'SESSION_CHANGED',
  'SIGN_IN_REQUIRED',
];

for (const code of retiredViews) {
  test(`retires dependent school views for ${code}`, () => {
    assert.equal(isTronClassActorRevoked(code), true);
  });
}

for (const code of keepConnect) {
  test(`keeps the connect entry for ${code}`, () => {
    assert.equal(keepsTronClassConnectEntry(code), true);
    assert.equal(isTronClassBindingRevoked(code), false);
  });
}

test('only a school-account replacement is a full binding wipe', () => {
  assert.equal(isTronClassBindingRevoked('TRONCLASS_BINDING_CHANGED'), true);
  assert.equal(keepsTronClassConnectEntry('TRONCLASS_BINDING_CHANGED'), false);
});

test('does not treat a single school feed failure as actor revocation', () => {
  for (const code of ['TRONCLASS_COURSE_ACCESS_DENIED', 'FORBIDDEN', 'TRONCLASS_SOURCE_UNAVAILABLE', '']) {
    assert.equal(isTronClassActorRevoked(code), false);
    assert.equal(keepsTronClassConnectEntry(code), false);
    assert.equal(isTronClassBindingRevoked(code), false);
  }
});
