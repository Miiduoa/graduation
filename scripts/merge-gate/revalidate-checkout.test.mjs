import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/nuni-merge-gate-revalidate.yml', import.meta.url), 'utf8');
const fetchSteps = [...workflow.matchAll(/- name: Fetch trusted gate scripts only\n        run: \|\n((?:          [^\n]*\n)+)/g)]
  .map(match => match[1].split('\n').map(line => line.slice(10)).join('\n'));

function sourceFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nuni-gate-checkout-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const origin = join(directory, 'origin');
  mkdirSync(origin);
  const git = (...args) => execFileSync('git', ['-C', origin, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '--initial-branch=main');
  git('config', 'user.name', 'Gate checkout fixture');
  git('config', 'user.email', 'gate-checkout@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.hooksPath', '/dev/null');
  git('config', 'uploadpack.allowFilter', 'true');
  mkdirSync(join(origin, 'scripts/merge-gate'), { recursive: true });
  for (const name of ['gate.mjs', 'revalidate.mjs', 'ruleset-proof.mjs', 'policy.json']) {
    copyFileSync(new URL(name, import.meta.url), join(origin, 'scripts/merge-gate', name));
  }
  mkdirSync(join(origin, 'apps/web'), { recursive: true });
  writeFileSync(join(origin, 'apps/web/outside-gate.txt'), 'Application assets are not needed by gate inspection.');
  git('add', '.');
  git('commit', '-qm', 'Trusted default-branch gate modules');
  const trusted = git('rev-parse', 'HEAD');
  git('checkout', '-qb', 'untrusted-pr');
  writeFileSync(join(origin, 'scripts/merge-gate/revalidate.mjs'), 'throw new Error("PR code must not execute");\n');
  git('add', '.');
  git('commit', '-qm', 'Untrusted PR modules');
  const untrusted = git('rev-parse', 'HEAD');
  // Override only the public repository URL for these subprocesses. No real
  // network access, account credentials or shared Git configuration is used.
  const environment = {
    ...process.env,
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(origin).href}.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/Miiduoa/graduation.git',
    GIT_CONFIG_KEY_1: 'protocol.file.allow',
    GIT_CONFIG_VALUE_1: 'always',
    GIT_TERMINAL_PROMPT: '0',
    GITHUB_SHA: trusted,
    PR_HEAD_SHA: untrusted,
  };
  return { directory, trusted, untrusted, environment };
}

test('both revalidation jobs fetch the pinned main gate modules and all runtime imports', t => {
  assert.equal(fetchSteps.length, 2, 'Inspect and revoke must both use the bounded checkout');
  const fixture = sourceFixture(t);
  for (const [index, script] of fetchSteps.entries()) {
    const checkout = join(fixture.directory, `checkout-${index}`);
    mkdirSync(checkout);
    execFileSync('bash', ['-c', script], { cwd: checkout, env: fixture.environment, stdio: ['ignore', 'pipe', 'pipe'] });
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' }).trim();
    assert.equal(revision, fixture.trusted);
    assert.notEqual(revision, fixture.untrusted);
    assert.equal(existsSync(join(checkout, 'apps')), false, 'Application assets must stay outside the worktree');
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      const gate = await import('./scripts/merge-gate/gate.mjs');
      const revalidation = await import('./scripts/merge-gate/revalidate.mjs');
      const proof = await import('./scripts/merge-gate/ruleset-proof.mjs');
      assert.equal(gate.policy.publicationEnabled, false);
      assert.equal(typeof revalidation.invalidPublishedChecks, 'function');
      assert.equal(proof.gateIdentity.repo, 'Miiduoa/graduation');
    `], { cwd: checkout, stdio: ['ignore', 'pipe', 'pipe'] });
  }
});

test('missing pinned evidence source fails instead of falling back to another branch', t => {
  const fixture = sourceFixture(t);
  const checkout = join(fixture.directory, 'missing-source');
  mkdirSync(checkout);
  const result = spawnSync('bash', ['-c', fetchSteps[0]], {
    cwd: checkout, env: { ...fixture.environment, GITHUB_SHA: 'f'.repeat(40) }, encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(checkout, 'scripts/merge-gate/revalidate.mjs')), false);
});
