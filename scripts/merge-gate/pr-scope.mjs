import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sharedPaths = new Set([
  '.github/workflows/nuni-merge-gate-tests.yml',
  'scripts/merge-gate/pr-scope.mjs',
  'scripts/merge-gate/pr-scope.test.mjs',
]);

// Workspace dependency resolution and patched packages can affect all three suites.
// Do not treat lockfile-only updates as outside native regression scope.
const workspaceDependencyPaths = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  'packages/shared/package.json',
]);

const spatialFiles = new Set([
  '.github/workflows/campus-spatial-browser.yml',
  'apps/web/src/app/globals.css',
  'apps/web/tsconfig.json',
  'apps/web/package.json',
]);

// GitHub's single '*' never spans a directory separator.
const spatialFile = /^(?:apps\/web\/src\/components\/ui\/(?:Modal|modalSession|Button)|apps\/web\/src\/lib\/personalImportImagePreview|packages\/shared\/src\/(?:providenceCampus|campusGeo|campusMapRecords|campusClassroomLookup|campusMapLookup))[^/]*$/s;
const mobileAgentFile = /^backend\/functions\/agent\/(?:assignmentSummary|assignmentPaging)[^/]*$/s;
const pathRules = {
  maestro: path => path.startsWith('apps/mobile/') ||
    path.startsWith('scripts/maestro/') ||
    path === 'scripts/test-env/seed.cjs' || path === 'scripts/test-env/env.sh' ||
    path === 'firebase.test.json' ||
    // The mobile bundle consumes the shared workspace; the emulator loads these rules/indexes.
    path.startsWith('packages/shared/src/') ||
    path === 'backend/firestore/firestore.rules' ||
    path === 'backend/firestore/firestore.indexes.json' ||
    path === '.github/workflows/maestro-e2e.yml' ||
    path === 'scripts/merge-gate/maestro-reports.py' || path === 'scripts/merge-gate/maestro-reports.test.py',
  mobile: path => path.startsWith('apps/mobile/src/') ||
    path === 'apps/mobile/package.json' ||
    path.startsWith('packages/shared/src/imports/') || mobileAgentFile.test(path) ||
    path === 'packages/shared/src/assistantExecution.ts' ||
    path === 'packages/shared/src/wakeAwareRequest.ts' ||
    path === 'backend/functions/agent/handlers/getCampusAssistantSnapshot.js' ||
    path === '.github/workflows/mobile-agent-regression.yml',
  spatial: path => spatialFiles.has(path) || spatialFile.test(path) ||
    path.startsWith('apps/web/src/app/map/') || path.startsWith('scripts/qa/campus-spatial/') ||
    path.startsWith('scripts/qa/browser/'),
};

export function requiresSuite(suite, diff) {
  if (!Object.hasOwn(pathRules, suite)) throw new Error('Unknown PR test suite');
  if (!Buffer.isBuffer(diff) || (diff.length && diff.at(-1) !== 0)) {
    throw new Error('Incomplete NUL-terminated Git path list');
  }
  // The tested paths are ASCII. latin1 preserves every byte even in non-UTF-8 filenames.
  const paths = diff.length ? diff.toString('latin1').slice(0, -1).split('\0') : [];
  if (paths.some(path => !path)) throw new Error('Invalid empty Git path');
  return paths.some(path => sharedPaths.has(path) ||
    workspaceDependencyPaths.has(path) || path.startsWith('patches/') || pathRules[suite](path));
}

// The diff must cover exactly the PR's changes against the base that was actually merged.
// GitHub builds the event merge commit (GITHUB_SHA, refs/pull/N/merge) against the base
// branch tip when it builds the merge, but the event's pull_request.base.sha can be older:
// main can advance between the event snapshot and the merge build. So the merge commit's
// own first parent is the diff base. It comes from a content-addressed commit that GitHub
// wrote and PR authors cannot, not from a value passed in. The event then constrains it:
// - HEAD is the event merge commit, so the diffed tree is the snapshot the suites would test.
// - The merge has exactly two parents and the second is the exact PR head.
// - The event base is an ancestor of (or equal to) the first parent: the base branch only
//   moved forward. A rewritten base, an unrelated commit, or a merge built from a base older
//   than the event's is rejected. Main's own advance is not part of this diff; its own PR gate
//   covered it.
// Missing history can hide ancestry but never invent it, so a shallow checkout fails closed
// rather than passing. The scope workflows fetch full history so a real race still classifies.
export function readMergeDiff({ merge, base, head }, cwd = process.cwd()) {
  for (const sha of [merge, base, head]) {
    if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Missing or invalid commit SHA');
  }
  const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  if (git('rev-parse', 'HEAD').toString().trim() !== merge) {
    throw new Error('Checkout is not the event merge commit');
  }
  const parents = git('show', '-s', '--format=%P', merge).toString().trim().split(' ');
  if (parents.length !== 2 || parents[1] !== head) {
    throw new Error('Event merge commit is not a two-parent merge of the exact PR head');
  }
  const [mergedBase] = parents;
  const ancestry = spawnSync('git', ['merge-base', '--is-ancestor', base, mergedBase], { cwd, stdio: 'ignore' });
  if (ancestry.error) throw ancestry.error;
  if (ancestry.status !== 0) {
    const shallow = git('rev-parse', '--is-shallow-repository').toString().trim() === 'true';
    throw new Error(`Event base is not a proven ancestor of the merged base${
      shallow ? ' (shallow checkout: fetch the full base history)' : ''}`);
  }
  // Compare full Git trees, independent of sparse working-tree paths and REST pagination.
  // A rename is a deletion plus an addition so crossing a suite boundary covers both names.
  return git('diff-tree', '--no-commit-id', '-r', '--no-renames', '--name-only', '-z', mergedBase, merge);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_SHA: merge, PR_BASE_SHA: base, PR_HEAD_SHA: head, GITHUB_OUTPUT } = process.env;
  const required = requiresSuite(process.argv[2], readMergeDiff({ merge, base, head }));
  appendFileSync(GITHUB_OUTPUT, `required=${required}\n`);
  console.log(`PR suite ${process.argv[2]} ${required ? 'required' : 'not applicable'} at ${merge}`);
}
