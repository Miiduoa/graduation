import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const definitions = [
  { file: 'ci.yml', jobs: ['security-gates', 'lint-and-typecheck', 'test-mobile', 'test-web',
    'test-nuni-assistant', 'test-functions', 'test-rules', 'build-mobile', 'build-web'], result: 'summary',
    originalGroup: github => `${github.workflow}-v2-${github.ref}`, originalCancel: github => github.ref !== 'refs/heads/main' },
  { file: 'maestro-e2e.yml', jobs: ['scope', 'e2e-tests'], result: 'pr-result',
    originalGroup: github => `e2e-${github.ref}`, originalCancel: () => true },
  { file: 'mobile-agent-regression.yml', jobs: ['scope', 'mobile-agent-checks'], result: 'pr-result',
    originalGroup: github => `mobile-agent-${github.workflow}-${github.ref}`, originalCancel: () => true },
  { file: 'campus-spatial-browser.yml', jobs: ['scope', 'browser'], result: 'pr-result',
    originalGroup: github => `campus-spatial-browser-${github.ref}`, originalCancel: () => true },
];

// Read the exact small mapping used by these workflows without adding dependencies
// to the standalone gate test job. A separate YAML parser validates whole workflows.
function block(source, name, indent) {
  const lines = source.split('\n');
  const prefix = ' '.repeat(indent);
  const start = lines.indexOf(`${prefix}${name}:`);
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() && !line.trimStart().startsWith('#') && line.search(/\S/) <= indent) break;
    end++;
  }
  return lines.slice(start + 1, end).join('\n');
}

function field(source, name, indent) {
  const match = source?.match(new RegExp(`^${' '.repeat(indent)}${name}: (.+)$`, 'm'));
  assert.ok(match, `Missing ${name} at indentation ${indent}`);
  return match[1];
}

function concurrency(source, indent) {
  const mapping = block(source, 'concurrency', indent);
  if (mapping === null) return null;
  return { group: field(mapping, 'group', indent + 2), cancel: field(mapping, 'cancel-in-progress', indent + 2) };
}

function evaluate(expression, github, matrix = { platform: 'ios', device: 'iPhone 15' }) {
  return runInNewContext(expression, {
    github, matrix,
    format: (template, ...values) => template.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)])),
  });
}

function group(config, github, matrix) {
  return config.group.replace(/\$\{\{\s*(.*?)\s*\}\}/g,
    (_, expression) => String(evaluate(expression, github, matrix))).toLowerCase();
}

function cancels(config, github) {
  return evaluate(config.cancel.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), github);
}

function context(workflow, overrides = {}) {
  return { workflow, event_name: 'pull_request', ref: 'refs/pull/1147/merge', run_id: 101,
    run_attempt: 1, sha: 'a'.repeat(40), event: { pull_request: { number: 1147, head: { sha: 'b'.repeat(40) } } },
    ...overrides };
}

const workflows = definitions.map(definition => {
  const source = readFileSync(new URL('../../.github/workflows/' + definition.file, import.meta.url), 'utf8');
  const jobs = block(source, 'jobs', 0);
  const job = id => block(jobs, id, 2);
  return { ...definition, source, job, workflow: field(source, 'name', 0), top: concurrency(source, 0) };
});

test('old PR result jobs cannot hold a later run while non-PR workflow scopes stay unchanged', () => {
  for (const workflow of workflows) {
    const first = context(workflow.workflow);
    const next = context(workflow.workflow, { run_id: 102, sha: 'c'.repeat(40) });
    const otherPR = { ...first, event: { pull_request: { number: 1148, head: first.event.pull_request.head } } };
    assert.notEqual(group(workflow.top, first), group(workflow.top, next), workflow.file);
    assert.match(group(workflow.top, first), /-pr-run-101$/, workflow.file);
    assert.notEqual(group(workflow.top, first), group(workflow.top, { ...otherPR, run_id: 104 }), workflow.file);
    assert.notEqual(group(workflow.top, first), workflow.originalGroup(first).toLowerCase(), workflow.file);
    assert.equal(cancels(workflow.top, first), workflow.originalCancel(first));
    const result = concurrency(workflow.job(workflow.result), 4);
    assert.ok(result, `${workflow.file} result concurrency missing`);
    assert.equal(cancels(result, first), true, `${workflow.file} result must cancel a superseded same-SHA verdict`);
    assert.notEqual(group(result, first), group(result, next),
      `${workflow.file} result must not hold another merge SHA`);
    assert.equal(group(result, first), group(result, { ...first, run_id: 102 }),
      `${workflow.file} same-SHA result jobs share a group`);
    assert.notEqual(group(result, first), group(workflow.top, first),
      `${workflow.file} result must not wait on the PR workflow lock`);
    assert.match(field(workflow.job(workflow.result), 'if', 4), /^always\(\)/,
      `${workflow.file} must still report failed/cancelled dependencies`);

    for (const event_name of ['push', 'workflow_dispatch', 'schedule']) {
      for (const ref of ['refs/heads/main', 'refs/heads/develop']) {
        const current = context(workflow.workflow, { event_name, ref, event: { pull_request: {} } });
        const later = { ...current, run_id: 202, sha: 'd'.repeat(40) };
        const expected = workflow.originalGroup(current).toLowerCase();
        assert.equal(group(workflow.top, current), expected, `${workflow.file} ${event_name} ${ref}`);
        assert.equal(group(workflow.top, later), expected, `${workflow.file} original branch scope`);
        assert.equal(cancels(workflow.top, current), workflow.originalCancel(current));
      }
    }
  }
});

test('heavy PR jobs share one group across SHAs so a new push cancels previous expensive work', () => {
  const allGroups = new Set();
  for (const workflow of workflows) {
    const first = context(workflow.workflow);
    const duplicate = { ...first, run_id: 102 };
    const advancedBase = { ...first, run_id: 103, sha: 'c'.repeat(40) };
    const otherPR = { ...first, event: { pull_request: { number: 1148, head: first.event.pull_request.head } } };
    for (const id of workflow.jobs) {
      const config = concurrency(workflow.job(id), 4);
      assert.ok(config, `${workflow.file} ${id} concurrency missing`);
      const key = group(config, first);
      assert.equal(group(config, duplicate), key, `${id} same-version duplicate`);
      assert.equal(cancels(config, first), true);
      assert.equal(group(config, advancedBase), key,
        `${id} a new SHA of the same PR must cancel previous expensive work`);
      assert.notEqual(group(config, otherPR), key, `${id} different PR`);
      assert.notEqual(group(config, { ...first, workflow: first.workflow + ' alternate' }), key,
        `${id} different workflow`);
      assert.equal(allGroups.has(key), false, `${workflow.file} ${id} aliases another job`);
      allGroups.add(key);
      assert.notEqual(key, group(workflow.top, first), 'Job and workflow cannot wait on the same lock');

      const manual = { ...first, event_name: 'workflow_dispatch', ref: 'refs/heads/main', event: { pull_request: {} } };
      assert.notEqual(group(config, manual), group(config, { ...manual, run_id: 104 }),
        `${id} non-PR jobs must leave cross-run ordering to the unchanged workflow lock`);
    }
  }
});

test('Maestro devices and platforms cannot cancel another matrix member', () => {
  const workflow = workflows.find(item => item.file === 'maestro-e2e.yml');
  const config = concurrency(workflow.job('e2e-tests'), 4);
  const github = context(workflow.workflow);
  const iphone = group(config, github, { platform: 'ios', device: 'iPhone 15' });
  assert.notEqual(iphone, group(config, github, { platform: 'ios', device: 'iPhone 16' }));
  assert.notEqual(iphone, group(config, github, { platform: 'android', device: 'iPhone 15' }));
});

test('Web shards have independent validation groups with an explicit unsharded fallback', () => {
  const workflow = workflows.find(item => item.file === 'ci.yml');
  const config = concurrency(workflow.job('test-web'), 4);
  const github = context(workflow.workflow);
  const unsharded = group(config, github, {});
  assert.match(unsharded, /-all-pr$/);
  const shards = [1, 2, 3, 4].map(shard => group(config, github, { shard }));
  assert.equal(new Set(shards).size, 4, 'No shard can cancel another shard');
  assert.equal(shards.includes(unsharded), false);
  assert.equal(group(config, { ...github, run_id: 102 }, { shard: 1 }), shards[0],
    'A duplicate of the same PR and shard shares a group');
  assert.equal(group(config, { ...github, run_id: 103, sha: 'c'.repeat(40) }, { shard: 1 }), shards[0],
    'A new SHA of the same PR and shard shares a group so the previous shard is cancelled');
});

test('the main workflow still owns production serialization without a nested deployment lock', () => {
  const workflow = workflows.find(item => item.file === 'ci.yml');
  const manual = context(workflow.workflow, { event_name: 'workflow_dispatch', ref: 'refs/heads/main', event: { pull_request: {} } });
  const laterPush = { ...manual, event_name: 'push', run_id: 104, sha: 'd'.repeat(40) };
  assert.equal(group(workflow.top, manual), 'ci-v2-refs/heads/main');
  assert.equal(group(workflow.top, laterPush), 'ci-v2-refs/heads/main');
  assert.equal(cancels(workflow.top, manual), false);
  assert.equal(cancels(workflow.top, laterPush), false);
  const deployment = workflow.job('deploy-functions');
  assert.equal(concurrency(deployment, 4), null, 'A nested identical lock would deadlock production');
  assert.equal(field(deployment, 'environment', 4), 'production');
  assert.equal(evaluate(field(deployment, 'if', 4), manual), true);
  assert.equal(evaluate(field(deployment, 'if', 4), laterPush), false);
  assert.equal(evaluate(field(deployment, 'if', 4), context(workflow.workflow)), false);
});

test('concurrency contracts are included by the existing gate CI command', () => {
  const source = readFileSync(new URL('../../.github/workflows/nuni-merge-gate-tests.yml', import.meta.url), 'utf8');
  assert.match(source, /node --test scripts\/merge-gate\/\*\.test\.mjs/);
});

test('CodeQL workflow stays run-scoped; analyze jobs share one cancellable group per PR', () => {
  const source = readFileSync(new URL('../../.github/workflows/codeql.yml', import.meta.url), 'utf8');
  const top = concurrency(source, 0);
  const analyze = concurrency(block(block(source, 'jobs', 0), 'analyze', 2), 4);
  const name = field(source, 'name', 0);
  const language = { language: 'javascript-typescript' };
  const first = context(name);
  const next = context(name, { run_id: 102, sha: 'c'.repeat(40) });
  const otherPR = { ...first, event: { pull_request: { number: 1148, head: first.event.pull_request.head } } };
  assert.notEqual(group(top, first), group(top, next));
  assert.equal(group(top, first), 'codeql-pr-run-101');
  assert.equal(cancels(top, first), false);
  assert.ok(analyze, 'CodeQL analyze concurrency missing');
  assert.equal(group(analyze, first, language), group(analyze, next, language));
  assert.equal(group(analyze, first, language), 'codeql-analyze-javascript-typescript-1147-pr');
  assert.notEqual(group(analyze, first, language), group(analyze, otherPR, language));
  assert.equal(cancels(analyze, first), true);
  for (const event_name of ['push', 'schedule']) {
    const current = context(name, { event_name, ref: 'refs/heads/main', event: { pull_request: {} } });
    const later = { ...current, run_id: 202, sha: 'd'.repeat(40) };
    assert.equal(group(top, current), `codeql-run-${current.run_id}`);
    assert.notEqual(group(top, current), group(top, later), `${event_name} must not share a branch lock`);
    assert.equal(cancels(top, current), false, `${event_name} must not cancel in-progress CodeQL`);
    assert.notEqual(group(analyze, current, language), group(analyze, later, language),
      `${event_name} analyze must not share a branch lock`);
  }
});
