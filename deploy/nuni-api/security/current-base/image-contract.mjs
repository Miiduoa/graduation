// 對已推上 registry 的候選映像做內容核對（box 沒有 docker daemon，改用 crane 匯出檔案系統）。
// 用法：node image-contract.mjs <已用 crane export 解開的 rootfs 目錄> [對照組 rootfs 目錄]
// 只讀檔案，不啟動容器、不連資料庫、不部署。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, 'source.json'), 'utf8'));
const [rootfs, baseline] = process.argv.slice(2);
if (!rootfs) {
  console.error('usage: node image-contract.mjs <rootfs> [baseline-rootfs]');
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

function report(fs) {
  const passwd = readFileSync(join(fs, 'etc/passwd'), 'utf8');
  const nodeUser = passwd.split('\n').find((l) => l.startsWith('node:'));
  const dist = join(fs, 'app/apps/api/dist');
  const migrations = readdirSync(join(dist, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
  return {
    nodeUid: nodeUser ? nodeUser.split(':')[2] : null,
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

const r = report(rootfs);
console.log(JSON.stringify({ candidate: r }, null, 2));
assert.equal(r.nodeUid, '1000', 'runtime must use the unprivileged node account');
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
if (baseline) {
  const b = report(baseline);
  console.log(JSON.stringify({ baseline: b }, null, 2));
  assert.equal(r.migrationCount, b.migrationCount, 'candidate must ship the same migrations as production');
  assert.equal(r.latestMigration, b.latestMigration);
  assert.equal(r.migration285Sha256, b.migration285Sha256);
}
console.log(`IMAGE_CONTRACT_OK ${manifest.candidateTree}`);
