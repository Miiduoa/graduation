import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { readMergeDiff, requiresSuite } from './pr-scope.mjs';

const diff = (...paths) => Buffer.from(paths.length ? `${paths.join('\0')}\0` : '');
const suites = ['maestro', 'mobile', 'spatial'];
const forPath = path => suites.filter(suite => requiresSuite(suite, diff(path)));

test('retains previous path selection and tests classifier and workflow edits', () => {
  for (const [path, expected] of [
    ['docs/guide.md', []], ['apps/mobile/src/pages/Calendar.tsx', ['maestro', 'mobile']],
    ['apps/mobile/ios/Podfile', ['maestro']], ['packages/shared/src/wakeAwareRequest.ts', ['maestro', 'mobile']],
    ['scripts/maestro/start-emulators.sh', ['maestro']], ['scripts/maestro/nested/check.mjs', ['maestro']],
    ['scripts/test-env/seed.cjs', ['maestro']], ['scripts/test-env/env.sh', ['maestro']],
    ['firebase.test.json', ['maestro']], ['scripts/maestro-not-applicable.md', []],
    ['packages/shared/src/assistantExecution.ts', ['maestro', 'mobile']], ['packages/shared/src/imports/a/b.ts', ['maestro', 'mobile']],
    ['backend/functions/agent/assignmentPaging.test.js', ['mobile']], ['backend/functions/agent/assignmentSummary/sub.js', []],
    ['backend/functions/agent/handlers/getCampusAssistantSnapshot.js', ['mobile']],
    ['apps/web/src/app/map/nested/a', ['spatial']], ['apps/web/src/app/globals.css', ['spatial']],
    ['apps/web/src/components/ui/Modal.tsx', ['spatial']], ['apps/web/src/components/ui/Button/group.tsx', []],
    ['apps/web/src/components/ui/modalSession.test.ts', ['spatial']], ['apps/web/src/lib/personalImportImagePreview.ts', ['spatial']],
    ['packages/shared/src/campusGeo.test.ts', ['maestro', 'spatial']], ['packages/shared/src/providenceCampus.ts', ['maestro', 'spatial']],
    ['packages/shared/src/campusMapRecords.ts', ['maestro', 'spatial']], ['packages/shared/src/campusClassroomLookup.ts', ['maestro', 'spatial']],
    ['packages/shared/src/campusMapLookup.ts', ['maestro', 'spatial']], ['scripts/qa/browser/nested/check.sh', ['spatial']],
    ['scripts/qa/campus-spatial/test.py', ['spatial']], ['pnpm-lock.yaml', suites],
    ['pnpm-workspace.yaml', suites], ['apps/web/tsconfig.json', ['spatial']],
    ['package.json', suites], ['apps/web/package.json', ['spatial']],
    ['.github/workflows/mobile-agent-regression.yml', ['mobile']], ['.github/workflows/maestro-e2e.yml', ['maestro']],
    ['.github/workflows/campus-spatial-browser.yml', ['spatial']], ['scripts/merge-gate/maestro-reports.py', ['maestro']],
    ['.github/workflows/nuni-merge-gate-tests.yml', suites], ['scripts/merge-gate/maestro-reports.test.py', ['maestro']],
    ['scripts/merge-gate/pr-scope.mjs', suites], ['scripts/merge-gate/pr-scope.test.mjs', suites],
  ]) assert.deepEqual(forPath(path), expected, path);
  assert.throws(() => requiresSuite('missing', diff()));
});

test('shared bundle and actual Firebase emulator policy changes cannot skip Maestro', () => {
  for (const path of [
    'packages/shared/src/newContract.ts',
    'packages/shared/src/nested/feature.ts',
    'backend/firestore/firestore.rules',
    'backend/firestore/firestore.indexes.json',
  ]) {
    assert.equal(requiresSuite('maestro', diff(path)), true, path);
  }
  for (const path of ['packages/shared/README.md', 'backend/firestore/README.md',
    'packages/shared/src-not-applicable.ts', 'backend/firestore/firestore.rules.bak']) {
    assert.equal(requiresSuite('maestro', diff(path)), false, path);
  }
});

test('dependency-only changes require relevant native and browser verification', () => {
  for (const path of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
    '.npmrc', 'packages/shared/package.json', 'patches/@expo__cli@54.0.23.patch']) {
    assert.deepEqual(forPath(path), suites, path);
  }
  assert.deepEqual(forPath('apps/mobile/package.json'), ['maestro', 'mobile']);
  assert.deepEqual(forPath('apps/web/package.json'), ['spatial']);
  assert.deepEqual(forPath('docs/patches/example.patch'), []);
  assert.deepEqual(forPath('patches-notes.md'), []);
});


test('real dependency-only PR merges require all three suites even after main advances', t => {
  const root = mkdtempSync(join(tmpdir(), 'nuni-dependency-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args],
  { cwd, encoding: 'utf8' }).trim();
  const cases = [
    { name: 'lockfile-only', paths: ['pnpm-lock.yaml'], operation: 'edit' },
    { name: 'manifest-and-lockfile', paths: ['package.json', 'pnpm-lock.yaml'], operation: 'edit' },
    { name: 'remove-lockfile', paths: ['pnpm-lock.yaml'], operation: 'delete' },
    { name: 'move-lockfile-out-of-scope', paths: ['docs/moved-lockfile.yaml', 'pnpm-lock.yaml'], operation: 'rename' },
  ];
  for (const { name, paths, operation } of cases) {
    const cwd = join(root, name);
    mkdirSync(cwd);
    git(cwd, 'init', '-q', '-b', 'main');
    for (const path of ['package.json', 'pnpm-lock.yaml']) writeFileSync(join(cwd, path), 'old\n');
    git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', 'base');
    const staleBase = git(cwd, 'rev-parse', 'HEAD');
    git(cwd, 'checkout', '-qb', 'candidate');
    if (operation === 'delete') {
      rmSync(join(cwd, 'pnpm-lock.yaml'));
    } else if (operation === 'rename') {
      mkdirSync(join(cwd, 'docs'));
      renameSync(join(cwd, 'pnpm-lock.yaml'), join(cwd, 'docs/moved-lockfile.yaml'));
    } else {
      for (const path of paths) writeFileSync(join(cwd, path), 'new\n');
    }
    git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', 'dependency update');
    const head = git(cwd, 'rev-parse', 'HEAD');
    git(cwd, 'checkout', '-q', 'main');
    writeFileSync(join(cwd, 'README.md'), 'unrelated main change\n');
    git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', 'advance main');
    const base = git(cwd, 'rev-parse', 'HEAD');
    git(cwd, 'merge', '--no-ff', '-qm', 'test merge', head);
    const merge = git(cwd, 'rev-parse', 'HEAD');
    // An older event base names an earlier point on the same base line. The diff still runs
    // against the merged base, so main's own advance (README.md) is never attributed to the PR.
    assert.notEqual(staleBase, base);
    for (const eventBase of [base, staleBase]) {
      const changed = readMergeDiff({ merge, base: eventBase, head }, cwd);
      assert.deepEqual(changed, diff(...paths), `${name} event base ${eventBase}`);
      for (const suite of suites) assert.equal(requiresSuite(suite, changed), true, suite);
    }
  }
});

// Builds GitHub's PR merge shape: event base B0, main advanced twice to B1, PR head H on B0,
// event merge M with parents B1 H. `mainPaths` change on main and `prPaths` change on the PR.
function stalePrRepo(root, { mainPaths, prPaths }) {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  const commitFiles = (paths, content, message) => {
    for (const path of paths) {
      mkdirSync(dirname(join(source, path)), { recursive: true });
      writeFileSync(join(source, path), content);
    }
    git(source, 'add', '.'); git(source, 'commit', '-qm', message);
    return git(source, 'rev-parse', 'HEAD');
  };
  const source = join(root, 'source');
  mkdirSync(source);
  git(source, 'init', '-q', '-b', 'main');
  const staleBase = commitFiles(['README.md'], 'base\n', 'B0');
  git(source, 'checkout', '-qb', 'candidate');
  commitFiles(prPaths, 'draft\n', 'earlier PR push');
  const head = commitFiles(prPaths, 'pr\n', 'H');
  git(source, 'checkout', '-q', 'main');
  for (const [i, path] of mainPaths.entries()) commitFiles([path], 'main\n', `main advance ${i}`);
  const mergedBase = git(source, 'rev-parse', 'HEAD');
  git(source, 'checkout', '-q', '--detach');
  git(source, 'merge', '--no-ff', '-qm', 'GitHub test merge', head);
  const merge = git(source, 'rev-parse', 'HEAD');
  git(source, 'update-ref', 'refs/pull/1/merge', merge);
  // Same as the scope job's actions/checkout with ref: github.sha. It fetches the event merge
  // commit at the chosen depth (0 means full history) and checks out a sparse working tree.
  const checkout = depth => {
    const dir = join(root, `checkout-depth-${depth}`);
    git(root, 'init', '-q', dir);
    git(dir, 'fetch', '-q', '--no-tags', ...(depth ? [`--depth=${depth}`] : []), pathToFileURL(source).href, merge);
    git(dir, 'sparse-checkout', 'set', '--no-cone', '/scripts/merge-gate/pr-scope.mjs');
    git(dir, 'checkout', '-q', '--detach', merge);
    return dir;
  };
  return { git, source, staleBase, mergedBase, head, merge, checkout };
}

test('classifies a PR whose event base is older than the base GitHub merged', t => {
  for (const [name, mainPaths, prPaths, expected] of [
    // Main's advance touches every suite; a docs-only PR still requires none of them.
    ['docs-only PR', ['apps/mobile/src/main.ts', 'apps/web/src/app/map/main.tsx'], ['docs/pr.md'], []],
    // The PR's own native change still requires its suites when main's advance is unrelated.
    ['native PR', ['scripts/unrelated/a.md', 'scripts/unrelated/b.md'], ['apps/mobile/src/pr.ts'], ['maestro', 'mobile']],
    // Shared source and emulator policy still require Maestro after classifying against the merged base.
    ['shared-src PR', ['docs/main.md'], ['packages/shared/src/pr.ts'], ['maestro']],
    ['firestore-rules PR', ['docs/main.md'], ['backend/firestore/firestore.rules'], ['maestro']],
    ['firestore-indexes PR', ['docs/main.md'], ['backend/firestore/firestore.indexes.json'], ['maestro']],
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'nuni-stale-base-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const { git, staleBase, mergedBase, head, merge, checkout } = stalePrRepo(root, { mainPaths, prPaths });
    assert.notEqual(staleBase, mergedBase);
    const full = checkout(0);
    assert.equal(git(full, 'show', '-s', '--format=%P', merge), `${mergedBase} ${head}`);
    const changed = readMergeDiff({ merge, base: staleBase, head }, full);
    assert.deepEqual(changed, diff(...prPaths), name);
    assert.deepEqual(suites.filter(suite => requiresSuite(suite, changed)), expected, name);
    // The exact event base still works, and gives the same answer.
    assert.deepEqual(readMergeDiff({ merge, base: mergedBase, head }, full), changed, name);
    // A depth-2 checkout holds M, B1 and H but not B0. It cannot prove the ancestry, so it
    // fails closed instead of classifying.
    assert.throws(() => readMergeDiff({ merge, base: staleBase, head }, checkout(2)),
      /Event base is not a proven ancestor of the merged base \(shallow checkout/, name);
  }
});

test('rejects a checkout, merge parents or event base that do not match the event', t => {
  const root = mkdtempSync(join(tmpdir(), 'nuni-stale-reject-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { git, source, staleBase, mergedBase, head, merge } =
    stalePrRepo(root, { mainPaths: ['docs/a.md', 'docs/b.md'], prPaths: ['apps/mobile/src/pr.ts'] });
  const tree = git(source, 'rev-parse', `${merge}^{tree}`);
  const commit = (...parents) => git(source, 'commit-tree', tree, ...parents.flatMap(p => ['-p', p]), '-m', 'crafted');
  const olderHead = git(source, 'rev-parse', `${head}^`);
  git(source, 'checkout', '-q', '-b', 'side', staleBase);
  writeFileSync(join(source, 'side.md'), 'never merged\n');
  git(source, 'add', '.'); git(source, 'commit', '-qm', 'side');
  const unrelated = git(source, 'rev-parse', 'HEAD');
  git(source, 'checkout', '-q', '--detach', mergedBase);
  writeFileSync(join(source, 'later.md'), 'main after the merge was built\n');
  git(source, 'add', '.'); git(source, 'commit', '-qm', 'B2');
  const newerBase = git(source, 'rev-parse', 'HEAD');
  const rejects = (checkedOut, event, message) => {
    git(source, 'checkout', '-q', '--detach', checkedOut);
    assert.throws(() => readMergeDiff(event, source), message, JSON.stringify({ checkedOut, ...event }));
  };

  // Not the event merge commit: the base or the PR head is checked out, or a different merge.
  const otherMerge = commit(mergedBase, head);
  for (const checkedOut of [mergedBase, head, otherMerge]) {
    rejects(checkedOut, { merge, base: staleBase, head }, /Checkout is not the event merge commit/);
  }
  // The second parent is not the exact PR head: swapped parents, an older push of the head,
  // a single-parent commit, or an octopus merge with an extra parent.
  for (const [checkedOut, eventHead] of [
    [commit(head, mergedBase), head], [merge, olderHead], [merge, mergedBase],
    [commit(mergedBase), head], [commit(mergedBase, head, unrelated), head],
  ]) {
    rejects(checkedOut, { merge: checkedOut, base: staleBase, head: eventHead },
      /Event merge commit is not a two-parent merge of the exact PR head/);
  }
  // The event base is not an ancestor of the merged base: a commit off the base line, the PR
  // head itself, the merge, or a base newer than the one GitHub merged. Full history is present,
  // so the shallow hint is absent.
  for (const base of [unrelated, head, merge, newerBase]) {
    rejects(merge, { merge, base, head }, /^Error: Event base is not a proven ancestor of the merged base$/);
  }
  // The same merge passes once every binding holds.
  git(source, 'checkout', '-q', '--detach', merge);
  assert.deepEqual(readMergeDiff({ merge, base: staleBase, head }, source), diff('apps/mobile/src/pr.ts'));
});

test('does not truncate the changed paths at an API page or interpret filenames as lines', () => {
  const docs = Array.from({ length: 3500 }, (_, i) => `docs/note-${i}.md`);
  assert.equal(requiresSuite('maestro', diff(...docs, 'apps/mobile/final.txt')), true);
  assert.equal(requiresSuite('spatial', diff('docs/path\napps/web/src/app/map/a.ts')), false);
  assert.equal(requiresSuite('maestro', diff('apps/mobile/a\nb.py')), true);
  assert.throws(() => requiresSuite('mobile', Buffer.from('partial list')));
  assert.throws(() => requiresSuite('mobile', Buffer.from('\0')));
});

test('reads exact shallow PR merge parents and both ends of a rename outside sparse checkout', t => {
  const root = mkdtempSync(join(tmpdir(), 'nuni-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const checkout = join(root, 'shallow');
  mkdirSync(source);
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c',
    'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  git(source, 'init', '-q', '-b', 'main');
  mkdirSync(join(source, 'apps/mobile'), { recursive: true });
  writeFileSync(join(source, 'apps/mobile', 'a\nb.ts'), 'tracked content\n');
  git(source, 'add', '.'); git(source, 'commit', '-qm', 'base');
  const base = git(source, 'rev-parse', 'HEAD');
  git(source, 'checkout', '-qb', 'candidate');
  mkdirSync(join(source, 'docs')); renameSync(join(source, 'apps/mobile', 'a\nb.ts'), join(source, 'docs', 'moved.ts'));
  git(source, 'add', '-A'); git(source, 'commit', '-qm', 'move');
  const head = git(source, 'rev-parse', 'HEAD');
  git(source, 'checkout', '-q', 'main'); git(source, 'merge', '--no-ff', '-qm', 'test merge', head);
  const merge = git(source, 'rev-parse', 'HEAD');
  git(root, 'clone', '-q', '--depth', '2', '--no-local', '--single-branch', '--no-checkout', source, checkout);
  git(checkout, 'sparse-checkout', 'init', '--no-cone');
  git(checkout, 'sparse-checkout', 'set', '--no-cone', '/scripts/merge-gate/pr-scope.mjs');
  git(checkout, 'checkout', '-q', '--detach', merge);
  const paths = readMergeDiff({ merge, base, head }, checkout);
  assert.deepEqual(paths, diff('apps/mobile/a\nb.ts', 'docs/moved.ts'));
  assert.equal(requiresSuite('maestro', paths), true);
  for (const incorrect of [{ merge: head, base, head }, { merge, base: head, head: base }, { merge, base, head: '' }]) {
    assert.throws(() => readMergeDiff(incorrect, checkout));
  }
});

test('each scope job checks out the event merge with the full base history the classifier proves', () => {
  for (const [file, suite] of [['maestro-e2e.yml', 'maestro'], ['mobile-agent-regression.yml', 'mobile'],
    ['campus-spatial-browser.yml', 'spatial']]) {
    const source = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8');
    const scope = source.split('\n  scope:\n')[1].split(/\n  [\w-]+:\n/)[0];
    for (const line of ['ref: ${{ github.sha }}', 'fetch-depth: 0',
      'PR_BASE_SHA: ${{ github.event.pull_request.base.sha }}',
      'PR_HEAD_SHA: ${{ github.event.pull_request.head.sha }}',
      `run: node scripts/merge-gate/pr-scope.mjs ${suite}`]) {
      assert.ok(scope.split('\n').some(l => l.trim() === line), `${file}: ${line}`);
    }
  }
});

test('all three native verdicts reject missing, failed, cancelled or skipped applicable tests', () => {
  for (const file of ['maestro-e2e.yml', 'mobile-agent-regression.yml', 'campus-spatial-browser.yml']) {
    const source = readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8');
    const trigger = source.split('\n  pull_request:\n')[1].split(/\n(?=  [a-z_]+:|[^ #\n])/)[0];
    assert.ok(trigger.includes('main') && !trigger.includes('paths:'), file);
    assert.ok(source.includes("(needs.scope.result == 'success' && needs.scope.outputs.required == 'true'))"));
    const verdict = source.split('\n  pr-result:\n')[1];
    assert.ok(verdict.includes("if: always() && github.event_name == 'pull_request'"));
    assert.ok(verdict.includes("github.event_name == 'pull_request' && github.base_ref == 'main' &&"));
    assert.ok(verdict.includes('other result'));
    const shell = verdict.split('        run: |\n')[1].trimEnd().replace(/^          /gm, '');
    for (const [scope, required, result, passed] of [
      ['success', 'true', 'success', true], ['success', 'false', 'skipped', true],
      ['failure', 'false', 'skipped', false], ['cancelled', 'true', 'skipped', false],
      ['skipped', 'false', 'skipped', false], ['success', '', 'skipped', false],
      ['success', 'true', 'failure', false], ['success', 'true', 'cancelled', false],
      ['success', 'true', 'abandoned', false], ['success', 'false', 'abandoned', false],
      ['success', 'true', 'skipped', false], ['success', 'true', '', false],
    ]) {
      const { status } = spawnSync('bash', ['-c', shell], { env: { SCOPE: scope, REQUIRED: required, TEST: result } });
      assert.equal(status === 0, passed, `${file}: ${scope}/${required}/${result}`);
    }
  }
});
