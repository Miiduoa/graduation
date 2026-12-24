import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertConfiguredRuntimeUser, loadImageUser } from './runtime-user-contract.mjs';

const passwd = 'root:x:0:0:root:/root:/bin/sh\nnode:x:1000:1000:node:/home/node:/bin/sh\n';
const group = 'root:x:0:\nnode:x:1000:\napp:x:1000:\n';
function run(t, user, p = passwd, g = group) {
  const root = mkdtempSync(join(tmpdir(), 'nuni-user-contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'etc'));
  writeFileSync(join(root, 'etc/passwd'), p);
  if (g !== null) writeFileSync(join(root, 'etc/group'), g);
  assertConfiguredRuntimeUser(user, root);
}
for (const user of ['node', '1000', 'node:1000', '1000:1000', 'node:node', 'node:app']) {
  test(`accept ${user}`, t => run(t, user));
}
test('reject named group mapped to root even when passwd node GID is 1000', t => {
  assert.throws(() => run(t, 'node:node', passwd, 'root:x:0:\nnode:x:0:\n'), /primary GID/);
});
test('reject implicit root GID for named UID', t => {
  assert.throws(() => run(t, 'node', passwd.replace('1000:1000', '1000:0')), /primary GID/);
});
test('reject implicit root GID for numeric UID', t => {
  assert.throws(() => run(t, '1000', passwd.replace('1000:1000', '1000:0')), /primary GID/);
});
test('reject unknown group even if passwd has user of that name', t => {
  assert.throws(() => run(t, 'node:node', passwd, 'root:x:0:\n'), /group entry/);
});
test('reject duplicated group names', t => {
  assert.throws(() => run(t, 'node:node', passwd, group + 'node:x:0:\n'), /group entry/);
});
test('reject missing group database when named group is specified', t => {
  assert.throws(() => run(t, 'node:node', passwd, null), /ENOENT/);
});
test('reject explicit root UID', t => assert.throws(() => run(t, '0:1000'), /UID/));
test('reject explicit root GID', t => assert.throws(() => run(t, 'node:0'), /primary GID/));
test('reject ambiguous numeric UID without explicit group', t => {
  assert.throws(() => run(t, '1000', passwd + 'alias:x:1000:0::/:/bin/sh\n'), /unambiguous/);
});
test('reject duplicate passwd names', t => {
  assert.throws(() => run(t, 'node', passwd + 'node:x:1000:0::/:/bin/sh\n'), /Duplicate/);
});
for (const user of ['node:', 'node:1000:0', ':1000']) {
  test(`reject malformed ${user}`, t => assert.throws(() => run(t, user), /Invalid/));
}

function loadFixture(t, value) {
  const root = mkdtempSync(join(tmpdir(), 'nuni-image-config-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'config.json');
  writeFileSync(file, JSON.stringify(value));
  return loadImageUser(file);
}
for (const [label, input] of [
  ['crane image config', { config: { User: 'node' } }],
  ['docker inspect', [{ Config: { User: 'node' } }]],
  ['legacy builder fields ignored', { Config: { User: 'node' }, container_config: { User: 'root' } }],
]) {
  test(`read final user from ${label}`, t => assert.equal(loadFixture(t, input), 'node'));
}
for (const [label, input] of [
  ['builder-only user', { container_config: { User: 'node' } }],
  ['missing final user', { config: {}, container_config: { User: 'node' } }],
  ['conflicting final config keys', { config: { User: 'node' }, Config: { User: 'root' } }],
  ['multiple image records', [{ Config: { User: 'node' } }, { Config: { User: 'root' } }]],
  ['empty image records', []],
  ['blank final user', { config: { User: '' } }],
  ['non-string final user', { config: { User: 1000 } }],
  ['padded final user', { config: { User: ' node ' } }],
  ['null record', null],
]) {
  test(`reject ${label}`, t => assert.throws(() => loadFixture(t, input)));
}
