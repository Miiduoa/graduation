import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRollback, planRollback, requireRolledBack } from './release-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const forbidden = /neon-migrate|APPLY_SECRETS|firebase deploy|food-ordering-candidate|DATABASE_URL|ONLINE_ORDERING|NEXT_PUBLIC_ONLINE_ORDERING/;

test('Web release does not migrate databases, deploy Firebase, enable ordering, or build the food-ordering candidate', () => {
  const files = {
    workflow: read('.github/workflows/web-release.yml'),
    dockerfile: read('deploy/web/Dockerfile.nuni'),
    fly: read('deploy/web/fly.nuni.toml'),
    start: read('deploy/web/start.cjs'),
    check: read('deploy/web/release-check.mjs'),
  };
  for (const [name, source] of Object.entries(files)) {
    assert.equal(forbidden.test(source), false, `${name} must not enable ordering, migrations, or extra deploys`);
  }
  assert.match(files.workflow, /Restore previous Web image after failed verification/);
  assert.match(files.workflow, /release-check\.mjs rollback/);
  assert.match(files.workflow, /release-check\.mjs smoke/);
  assert.match(files.fly, /app = "nuni-web"/);
  assert.match(files.dockerfile, /CMD \["node", "\/app\/deploy\/web\/start\.cjs"\]/);
  assert.equal(files.dockerfile.includes('entry.js'), false);
});

for (const name of ['Dockerfile', 'Dockerfile.nuni']) {
  test(`${name} passes the optional file storage backend into compilation with an empty default`, () => {
    const dockerfile = read(`deploy/web/${name}`);
    const buildStart = dockerfile.indexOf('FROM base AS build');
    const buildEnd = dockerfile.indexOf('FROM base AS runtime');
    assert.ok(buildStart >= 0 && buildEnd > buildStart, 'build and runtime must remain separate');
    const build = dockerfile.slice(buildStart, buildEnd);
    const compileAt = build.indexOf('RUN pnpm --filter web build');
    assert.ok(compileAt >= 0, 'the production build must remain enabled');
    const beforeCompile = build.slice(0, compileAt);
    assert.match(beforeCompile, /^ARG NEXT_PUBLIC_FILE_STORAGE_BACKEND=$/m);
    assert.match(beforeCompile, /^ENV NEXT_PUBLIC_FILE_STORAGE_BACKEND=\$NEXT_PUBLIC_FILE_STORAGE_BACKEND$/m);
  });
}

test('production Web forwards the optional public file storage backend build arg', () => {
  const workflow = read('.github/workflows/web-release.yml');
  assert.match(workflow, /^ {6}NEXT_PUBLIC_FILE_STORAGE_BACKEND: \$\{\{ vars\.NEXT_PUBLIC_FILE_STORAGE_BACKEND \}\}$/m);
  assert.match(workflow, /^ {12}--build-arg NEXT_PUBLIC_FILE_STORAGE_BACKEND \\$/m);
});

test('functions package keeps index.js as the upload entry', () => {
  const pkg = JSON.parse(read('backend/functions/package.json'));
  assert.equal(pkg.main, 'index.js');
  assert.equal(read('deploy/functions-server/Dockerfile').includes('CMD ["node", "server.js"]'), true);
  assert.equal(read('deploy/functions-server/fly.toml').includes('ONLINE_ORDERING_ENABLED is intentionally unset'), true);
});

for (const name of ['Dockerfile', 'Dockerfile.nuni']) {
  test(`${name} prepares and ships the same-origin import AI runtime`, () => {
    const dockerfile = read(`deploy/web/${name}`);
    const ignore = read(`deploy/web/${name}.dockerignore`).split(/\r?\n/);
    const prepare = dockerfile.indexOf('COPY scripts/import-ai/ ./scripts/import-ai/');
    const build = dockerfile.indexOf('RUN pnpm --filter web build');
    assert.ok(prepare >= 0 && build > prepare, 'the build must receive its runtime preparation script');
    for (const include of ['!scripts/', '!scripts/import-ai/', '!scripts/import-ai/**']) {
      assert.ok(ignore.includes(include), `build context must include ${include}`);
    }
    assert.match(dockerfile, /COPY --from=build[^\n]*\/build\/apps\/web\/public\/ \.\/apps\/web\/public\//);
    const pkg = JSON.parse(read('apps/web/package.json'));
    assert.match(pkg.scripts.build, /scripts\/import-ai\/prepare-assets\.mjs.*next build/);
  });
}

// Web 的校務讀取與帳號關閉共用這些純來源檔，不應把整個 Functions 部署內容帶進映像。
const schoolReaderSources = [
  'backend/functions/dormWorkflow.js',
  'backend/functions/lib/notificationService.js',
  'backend/functions/authz.js',
  'backend/functions/dormName.js',
  'backend/functions/dormSsoIdentity.js',
  'backend/functions/puScraper.js',
  'backend/functions/tronClassScraper.js',
  'backend/functions/tronClassAccountLifecycle.js',
  'backend/functions/tronClassSchoolGrantLifecycle.js',
  'backend/functions/tronClassSchoolSession.js',
  'backend/functions/campusStoryAccessBinding.js',
  'backend/functions/courseVerification.js',
  'backend/functions/teacherAppeals.js',
  'backend/functions/accountLifecycle.js',
  'backend/functions/campusAnnouncements/catalog.js',
  'backend/functions/lib/puGradeDocument.js',
  'backend/functions/lib/puCreditSummary.js',
  'backend/functions/lib/puCourseTime.js',
  'backend/functions/lib/taipeiDay.js',
  'backend/functions/lib/puSessionStore.js',
  'backend/functions/lib/puCampusTransport.js',
];
const schoolReaderDirectories = [
  'backend/',
  'backend/functions/',
  'backend/functions/campusAnnouncements/',
  'backend/functions/lib/',
];

test('Web backend module dependency closure is included in the exact image source list', () => {
  const backendRoot = join(root, 'backend/functions');
  const generatedRoot = join(backendRoot, 'generated/shared');
  const pending = [];
  const checked = new Set();
  const imports = /\b(?:from\s+|(?:import|require)\s*\(\s*|import\s+)(['"])([^'"]+)\1/g;
  function checkImports(file) {
    for (const match of read(file).matchAll(imports)) {
      const specifier = match[2];
      if (!specifier.startsWith('.')) continue;
      const target = resolve(root, dirname(file), specifier);
      if (!target.startsWith(`${backendRoot}${sep}`)) continue;
      if (target.startsWith(`${generatedRoot}${sep}`)) {
        // These files are compiled from the copied shared sources before Next.
        const sharedSource = relative(generatedRoot, target).replace(/\.js$/, '') + '.ts';
        assert.ok(existsSync(join(root, 'packages/shared/src', sharedSource)),
          `missing generated shared source for ${file}: ${specifier}`);
        continue;
      }
      const dependency = relative(root, createRequire(join(root, file)).resolve(specifier)).split(sep).join('/');
      assert.ok(schoolReaderSources.includes(dependency), `missing image source: ${dependency}, imported by ${file}`);
      if (!checked.has(dependency)) pending.push(dependency);
    }
  }
  function scan(directory) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const file = `${directory}/${entry.name}`;
      if (entry.isDirectory() && !['node_modules', '.next', '__tests__', '__mocks__'].includes(entry.name)) scan(file);
      else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)) checkImports(file);
    }
  }
  scan('apps/web/src');
  while (pending.length) {
    const file = pending.pop();
    if (checked.has(file)) continue;
    checked.add(file);
    checkImports(file);
  }
});

for (const recipe of ['Dockerfile', 'Dockerfile.nuni']) {
  test(`school-reader packaging: ${recipe} supplies only the required backend sources before building`, () => {
    const source = read(`deploy/web/${recipe}`);
    const buildStart = source.indexOf('FROM base AS build');
    const buildEnd = source.indexOf('FROM base AS runtime');
    assert.ok(buildStart >= 0 && buildEnd > buildStart, 'build and runtime must remain separate');
    const build = source.slice(buildStart, buildEnd);
    const compileAt = build.indexOf('RUN pnpm --filter web build');
    assert.ok(compileAt >= 0, 'the production build must remain enabled');
    const copied = [];
    for (const match of source.matchAll(/^COPY\s+(.+)$/gm)) {
      const parts = match[1].trim().split(/\s+/);
      const sources = parts.slice(0, -1).filter((part) => !part.startsWith('--'));
      const backend = sources.filter((part) => part.startsWith('backend/'));
      if (!backend.length) continue;
      assert.ok(match.index > buildStart && match.index < buildStart + compileAt,
        'school sources belong before compilation, not in the runtime stage');
      for (const path of backend) {
        assert.ok(schoolReaderSources.includes(path), `unexpected backend copy: ${path}`);
        assert.equal(parts.at(-1), `./${dirname(path)}/`, `source layout changed: ${path}`);
        copied.push(path);
      }
    }
    assert.deepEqual(copied.sort(), [...schoolReaderSources].sort(), 'missing or duplicate school source');
    assert.doesNotMatch(source, /^COPY\s+(?:\.\s|backend\/?\s|backend\/functions\/?\s)/m);
    assert.match(source, /^USER node$/m, 'runtime must remain unprivileged');
  });

  test(`school-reader packaging: ${recipe} context retains its exact allowlist and credential exclusions`, () => {
    const lines = read(`deploy/web/${recipe}.dockerignore`).split(/\r?\n/)
      .map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
    assert.equal(lines[0], '**', 'context must start denied');
    const backend = lines.filter((line) => line.startsWith('!backend'));
    assert.deepEqual(backend.sort(), [...schoolReaderDirectories, ...schoolReaderSources]
      .map((path) => `!${path}`).sort(), 'do not broaden the backend context');
    const lastInclude = Math.max(...lines.map((line, index) => line.startsWith('!') ? index : -1));
    for (const pattern of ['**/node_modules', '**/.next', '**/.env', '**/.env.*',
      '**/coverage', '**/*.tsbuildinfo', '**/*serviceAccount*.json', '**/*.pem', '**/*.key']) {
      assert.ok(lines.lastIndexOf(pattern) > lastInclude, `credential/build exclusion must win: ${pattern}`);
    }
  });
}

const rollbackDigest = (letter) => `registry.fly.io/nuni-web@sha256:${letter.repeat(64)}`;
// Snapshots carry the approved read-only assistant settings; drift is rejected.
const rollbackRows = (a, b = a) => [
  { id: '683e513be2d358', assistant: { reads: true, writes: false }, image: rollbackDigest(a) },
  { id: '80e447b6140178', assistant: { reads: true, writes: false }, image: rollbackDigest(b) },
];
const rollbackAllowlist = (assistant) => ({
  assistant,
  region: 'nrt',
  size: { cpu_kind: 'shared', cpus: 1, memory_mb: 512 },
});
const rollbackConfigured = (digest, assistant) => rollbackRows(digest).map((row) => ({
  ...row,
  ...rollbackAllowlist(assistant),
}));
test('rollback only restores a failed candidate present on both machines', () => {
  assert.deepEqual(planRollback(rollbackRows('a'), rollbackRows('b'), rollbackDigest('b')),
    { image: rollbackDigest('a'), needed: true });
  assert.deepEqual(planRollback(rollbackRows('a'), rollbackRows('a'), rollbackDigest('b')),
    { image: rollbackDigest('a'), needed: false });
});
test('rollback refuses the same candidate digest when allowlisted assistant writes or reads drifted', () => {
  const before = rollbackConfigured('a', { reads: true, writes: false });
  assert.deepEqual(planRollback(before, rollbackConfigured('b', { reads: true, writes: false }), rollbackDigest('b')),
    { image: rollbackDigest('a'), needed: true });
  assert.throws(() => planRollback(before,
    rollbackConfigured('b', { reads: true, writes: true }), rollbackDigest('b')));
  assert.throws(() => planRollback(before,
    rollbackConfigured('b', { reads: false, writes: false }), rollbackDigest('b')));
  assert.throws(() => planRollback(before,
    rollbackConfigured('a', { reads: true, writes: true }), rollbackDigest('b')));
});
test('rollback records live machines then stops before deploy when allowlisted config drifted', async () => {
  const before = rollbackConfigured('a', { reads: true, writes: false });
  const current = rollbackConfigured('b', { reads: true, writes: true });
  const saved = [];
  let deployed = false;
  await assert.rejects(() => applyRollback(before, rollbackDigest('b'), {
    listMachines: () => current,
    deploy: () => { deployed = true; },
    save: async (file, data) => { saved.push({ file, data }); },
  }));
  assert.equal(deployed, false);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].file, 'release-evidence/rollback-before.json');
  assert.equal(saved[0].data, current);
});
test('rollback deploys a matching candidate then still requires the recorded snapshot after the write', async () => {
  const before = rollbackConfigured('a', { reads: true, writes: false });
  const current = rollbackConfigured('b', { reads: true, writes: false });
  const saved = [];
  let deployed = 0;
  let lists = 0;
  await applyRollback(before, rollbackDigest('b'), {
    listMachines: () => {
      lists += 1;
      return lists === 1 ? current : before;
    },
    deploy: (image) => {
      deployed += 1;
      assert.equal(image, rollbackDigest('a'));
    },
    save: async (file) => { saved.push(file); },
  });
  assert.equal(deployed, 1);
  assert.deepEqual(saved, ['release-evidence/rollback-before.json', 'release-evidence/rollback.json']);
  let wrote = false;
  let afterLists = 0;
  await assert.rejects(() => applyRollback(before, rollbackDigest('b'), {
    listMachines: () => {
      afterLists += 1;
      return afterLists === 1 ? current : rollbackConfigured('a', { reads: true, writes: true });
    },
    deploy: () => { wrote = true; },
    save: async () => {},
  }));
  assert.equal(wrote, true);
});
test('rollback refuses matching live snapshots that the rollback manifest cannot restore', async () => {
  for (const assistant of [{ reads: true, writes: true }, { reads: false, writes: false }]) {
    assert.throws(() => planRollback(
      rollbackConfigured('a', assistant), rollbackConfigured('b', assistant), rollbackDigest('b'),
    ), /manual reconciliation/);
    const saved = [];
    let deployed = false;
    await assert.rejects(() => applyRollback(rollbackConfigured('a', assistant), rollbackDigest('b'), {
      listMachines: () => rollbackConfigured('b', assistant),
      deploy: () => { deployed = true; },
      save: async (file, data) => { saved.push({ file, data }); },
    }));
    assert.equal(deployed, false);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].file, 'release-evidence/rollback-before.json');
  }
});
test('rollback skips deploy when the previous image is already present and allowlisted config matches', async () => {
  const before = rollbackConfigured('a', { reads: true, writes: false });
  let deployed = false;
  const result = await applyRollback(before, rollbackDigest('b'), {
    listMachines: () => before,
    deploy: () => { deployed = true; },
    save: async () => {},
  });
  assert.equal(deployed, false);
  assert.deepEqual(result, { image: rollbackDigest('a'), needed: false });
});
test('rollback refuses third-party images, partial rollout and invalid candidate evidence', () => {
  for (const current of [rollbackRows('c'), rollbackRows('a', 'b'), rollbackRows('b', 'c')]) {
    assert.throws(() => planRollback(rollbackRows('a'), current, rollbackDigest('b')));
  }
  for (const candidate of [undefined, '', 'latest', rollbackDigest('a')]) {
    assert.throws(() => planRollback(rollbackRows('a'), rollbackRows('b'), candidate));
  }
});
test('rollback requires both exact machine identities in both snapshots and final verification', () => {
  const rows = rollbackRows('a');
  for (const invalid of [[], [rows[0]], [rows[0], rows[0]], [{ ...rows[0], id: 'other' }, rows[1]]]) {
    assert.throws(() => planRollback(invalid, rollbackRows('b'), rollbackDigest('b')));
    assert.throws(() => planRollback(rows, invalid, rollbackDigest('b')));
    assert.throws(() => requireRolledBack(invalid, rollbackDigest('a')));
  }
  assert.doesNotThrow(() => requireRolledBack(rows, rollbackDigest('a')));
  assert.throws(() => requireRolledBack(rollbackRows('a', 'b'), rollbackDigest('a')));
});
test('release rollback is best effort for failure or cancellation after completed rollout, not after successful verification', () => {
  const workflow = read('.github/workflows/web-release.yml');
  assert.ok(workflow.includes("if: (failure() || cancelled()) && steps.rollout.outcome == 'success' && steps.verify.outcome != 'success'"));
  assert.match(workflow, /cancel-in-progress: false/);
});
