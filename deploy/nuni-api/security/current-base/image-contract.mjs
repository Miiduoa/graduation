// 對已推上 registry 的候選映像做內容核對（box 沒有 docker daemon，改用 crane 匯出檔案系統）。
// 用法：
//   node image-contract.mjs <rootfs> [--baseline <rootfs>] --config <crane-config.json>
// 第二個位置參數也可當對照組 rootfs（與既有用法相容）。
// --config 必填：crane config 或 docker inspect 的 JSON，用來檢查映像設定的 User，
// 不能只看 rootfs 裡的 /etc/passwd。
// 只讀檔案，不啟動容器、不連資料庫、不部署。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, 'source.json'), 'utf8'));

function parseArgs(argv) {
  const out = { positional: [], config: null, baseline: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config' || a === '--baseline') {
      const v = argv[++i];
      if (!v) throw new Error(`${a} 需要路徑`);
      if (a === '--config') out.config = v;
      else out.baseline = v;
      continue;
    }
    if (a.startsWith('-')) throw new Error(`未知參數：${a}`);
    out.positional.push(a);
  }
  return {
    rootfs: out.positional[0],
    baseline: out.baseline || out.positional[1],
    config: out.config,
  };
}

const args = parseArgs(process.argv.slice(2));
if (!args.rootfs || !args.config) {
  console.error(
    'usage: node image-contract.mjs <rootfs> [--baseline <rootfs>] --config <crane-config.json>',
  );
  process.exit(2);
}

function versions(fs, name) {
  const store = join(fs, 'app/node_modules/.pnpm');
  const out = new Set();
  for (const ent of readdirSync(store)) {
    if (!ent.startsWith(`${name.replace('/', '+')}@`)) continue;
    const pkg = join(store, ent, 'node_modules', ...name.split('/'), 'package.json');
    if (existsSync(pkg)) out.add(JSON.parse(readFileSync(pkg, 'utf8')).version);
  }
  return [...out].sort();
}

function passwdEntries(fs) {
  const map = new Map();
  for (const line of readFileSync(join(fs, 'etc/passwd'), 'utf8').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [name, , uid, gid] = line.split(':');
    if (name) map.set(name, { uid, gid });
  }
  return map;
}

function report(fs) {
  const users = passwdEntries(fs);
  const nodeUser = users.get('node');
  const dist = join(fs, 'app/apps/api/dist');
  const migrations = readdirSync(join(dist, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
  return {
    nodeUid: nodeUser ? nodeUser.uid : null,
    serverExists: existsSync(join(dist, 'index.js')),
    workerExists: existsSync(join(dist, 'notification-delivery-worker.js')),
    latestMigration: migrations.at(-1),
    migrationCount: migrations.length,
    migration285Sha256: existsSync(join(dist, 'migrations/285_platform_agent_awareness.sql'))
      ? sha(join(dist, 'migrations/285_platform_agent_awareness.sql'))
      : null,
    awarenessGuardWired: readFileSync(join(dist, 'notification-delivery-worker.js'), 'utf8').includes(
      'createAgentAwarenessGuardedProviders',
    ),
    devToolsShipped: ['vitest', 'vite', 'terser', 'typescript', 'tsup'].filter((n) => versions(fs, n).length > 0),
    packages: Object.fromEntries(
      [
        'fastify',
        'zod',
        'brace-expansion',
        'fast-uri',
        '@grpc/grpc-js',
        '@opentelemetry/instrumentation-http',
        'minimatch',
        '@fastify/otel',
      ].map((n) => [n, versions(fs, n)]),
    ),
  };
}

function loadImageUser(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const first = Array.isArray(raw) ? raw[0] : raw;
  const user = first?.config?.User ?? first?.Config?.User ?? first?.container_config?.User;
  if (user == null || String(user).trim() === '') {
    throw new Error(`${path} 沒有映像設定的 User`);
  }
  return String(user);
}

function assertConfiguredRuntimeUser(imageUser, fs) {
  const [nameOrUid, group] = imageUser.split(':');
  const users = passwdEntries(fs);
  let uid;
  if (/^\d+$/.test(nameOrUid)) {
    uid = nameOrUid;
  } else {
    const ent = users.get(nameOrUid);
    assert.ok(ent, `映像設定的 User ${imageUser} 在 /etc/passwd 找不到`);
    uid = ent.uid;
  }
  assert.equal(nameOrUid === 'node' || uid === '1000' ? '1000' : uid, '1000', `映像設定的 User 必須是 node 或 uid 1000，實際是 ${imageUser}`);
  assert.equal(uid, '1000', `映像設定的 User ${imageUser} 對應 uid 必須是 1000`);
  if (group !== undefined && group !== '') {
    if (/^\d+$/.test(group)) {
      assert.equal(group, '1000', `映像設定的群組必須是 1000，實際是 ${imageUser}`);
    } else {
      const ent = users.get(group);
      assert.ok(ent, `映像設定的群組 ${group} 在 /etc/passwd 找不到`);
      assert.equal(ent.gid, '1000', `映像設定的群組 ${group} 對應 gid 必須是 1000`);
    }
  }
}

function walkEntries(dir, prefix = '') {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const rel = prefix ? `${prefix}/${name}` : name;
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isDirectory()) {
      out.push(...walkEntries(p, rel));
    } else if (st.isSymbolicLink()) {
      out.push({ rel, kind: 'symlink', target: readlinkSync(p) });
    } else if (st.isFile()) {
      out.push({
        rel,
        kind: 'file',
        mode: st.mode & 0o777,
        sha256: createHash('sha256').update(readFileSync(p)).digest('hex'),
      });
    } else {
      out.push({ rel, kind: 'other', mode: st.mode });
    }
  }
  return out;
}

function assertDistIdentical(candidateRoot, baselineRoot) {
  const left = walkEntries(join(candidateRoot, 'app/apps/api/dist'));
  const right = walkEntries(join(baselineRoot, 'app/apps/api/dist'));
  const leftMap = new Map(left.map((e) => [e.rel, e]));
  const rightMap = new Map(right.map((e) => [e.rel, e]));
  const missing = [...rightMap.keys()].filter((k) => !leftMap.has(k));
  const extra = [...leftMap.keys()].filter((k) => !rightMap.has(k));
  const changed = [];
  for (const [rel, a] of leftMap) {
    const b = rightMap.get(rel);
    if (!b) continue;
    if (JSON.stringify(a) !== JSON.stringify(b)) changed.push(rel);
  }
  assert.deepEqual({ missing, extra, changed }, { missing: [], extra: [], changed: [] }, 'candidate dist/ 必須與對照組逐檔相同');
  assert.equal(left.length, right.length);
}

const r = report(args.rootfs);
const imageUser = loadImageUser(args.config);
console.log(JSON.stringify({ candidate: r, imageUser }, null, 2));
assert.equal(r.nodeUid, '1000', 'runtime must use the unprivileged node account');
assertConfiguredRuntimeUser(imageUser, args.rootfs);
assert.equal(r.serverExists, true);
assert.equal(r.workerExists, true);
assert.equal(r.latestMigration, '285_platform_agent_awareness.sql');
assert.equal(r.migration285Sha256, '988fcbf63528f8c8f9edf00ab00fbf0c35d2055e74b8e80d7af070efe3e64566');
assert.equal(r.awarenessGuardWired, true);
assert.deepEqual(r.devToolsShipped, []);
assert.deepEqual(r.packages.fastify, ['5.12.7']);
assert.ok(r.packages.zod.every((v) => v.startsWith('3.') || v === '4.6.7'), `zod ${r.packages.zod}`);
assert.deepEqual(r.packages['brace-expansion'], ['5.0.12']);
assert.deepEqual(r.packages['@grpc/grpc-js'], ['1.14.5']);
assert.deepEqual(r.packages['fast-uri'], ['3.1.9', '4.2.3']);
assert.deepEqual(r.packages['@opentelemetry/instrumentation-http'], ['0.222.0']);
assert.deepEqual(r.packages.minimatch, ['11.0.10']);
if (args.baseline) {
  const b = report(args.baseline);
  console.log(JSON.stringify({ baseline: b }, null, 2));
  assert.equal(r.migrationCount, b.migrationCount, 'candidate must ship the same migrations as production');
  assert.equal(r.latestMigration, b.latestMigration);
  assert.equal(r.migration285Sha256, b.migration285Sha256);
  assertDistIdentical(args.rootfs, args.baseline);
}
console.log(`IMAGE_CONTRACT_OK ${manifest.candidateTree}`);
