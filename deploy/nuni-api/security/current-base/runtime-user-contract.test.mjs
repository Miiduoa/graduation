import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertConfiguredRuntimeUser } from './runtime-user-contract.mjs';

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
