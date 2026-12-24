import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function passwdEntries(rootfs) {
  const map = new Map();
  for (const line of readFileSync(join(rootfs, 'etc/passwd'), 'utf8').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [name, , uid, gid] = line.split(':');
    if (name) {
      assert.ok(!map.has(name), `Duplicate passwd entry: ${name}`);
      map.set(name, { uid, gid });
    }
  }
  return map;
}

function resolveNamedGroup(rootfs, name) {
  const entries = readFileSync(join(rootfs, 'etc/group'), 'utf8').split('\n')
    .filter(line => line && !line.startsWith('#'))
    .map(line => line.split(':'))
    .filter(fields => fields[0] === name);
  assert.equal(entries.length, 1, `Expected exactly one /etc/group entry for ${name}`);
  return entries[0][2];
}

export function assertConfiguredRuntimeUser(imageUser, rootfs) {
  assert.equal(typeof imageUser, 'string');
  const parts = imageUser.split(':');
  assert.ok(parts.length <= 2 && parts.every(Boolean), 'Invalid image User declaration');
  const [nameOrUid, group] = parts;
  const users = passwdEntries(rootfs);
  const numeric = /^\d+$/.test(nameOrUid);
  const entry = numeric ? null : users.get(nameOrUid);
  const uid = numeric ? nameOrUid : entry?.uid;
  assert.equal(uid, '1000', 'Configured runtime UID must be 1000');
  let gid;
  if (group !== undefined) {
    gid = /^\d+$/.test(group) ? group : resolveNamedGroup(rootfs, group);
  } else if (numeric) {
    const matches = [...users.values()].filter(user => user.uid === uid);
    assert.equal(matches.length, 1, 'Cannot establish an unambiguous primary GID for numeric UID');
    gid = matches[0].gid;
  } else {
    gid = entry.gid;
  }
  assert.equal(gid, '1000', 'Configured runtime primary GID must be 1000');
}

// Only the final image config declares the default runtime identity.
export function loadImageUser(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  if (Array.isArray(raw)) {
    assert.equal(raw.length, 1, 'Expected exactly one image inspection record');
  }
  const record = Array.isArray(raw) ? raw[0] : raw;
  assert.ok(record && typeof record === 'object' && !Array.isArray(record), 'Invalid image config');
  const keys = ['config', 'Config'].filter(key => Object.hasOwn(record, key));
  assert.equal(keys.length, 1, 'Expected exactly one final image config (config or Config)');
  const config = record[keys[0]];
  assert.ok(config && typeof config === 'object' && !Array.isArray(config), 'Invalid final image config');
  const user = Object.hasOwn(config, 'User') ? config.User : undefined;
  assert.ok(typeof user === 'string' && user.trim() !== '' && user === user.trim(), 'Missing or invalid final image User');
  return user;
}
