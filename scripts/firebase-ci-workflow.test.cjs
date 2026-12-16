const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const firebaseRequire = createRequire(require.resolve('firebase-tools/package.json'));
const workflow = firebaseRequire('yaml').parse(
  fs.readFileSync(path.join(__dirname, '../.github/workflows/ci.yml'), 'utf8'),
);
const job = workflow.jobs['deploy-functions'];
const deploy = job.steps.find((step) => step.id === 'firebase_deploy');
const record = job.steps.find((step) => step.name === 'Record Firebase deployment outcome');
const upload = job.steps.find((step) => step.name === 'Preserve Firebase release evidence');
const sourceCommit = 'a'.repeat(40);
const credential = 'synthetic-credential-must-not-enter-release-evidence';

function expression(value, github) {
  if (typeof value === 'boolean') return value;
  return vm.runInNewContext(value.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), { github });
}

test('a newer main run cannot cancel production; PR/develop validation remains cancellable', () => {
  for (const event_name of ['push', 'workflow_dispatch']) {
    assert.equal(
      expression(workflow.concurrency['cancel-in-progress'], {
        ref: 'refs/heads/main',
        event_name,
      }),
      false,
    );
  }
  for (const ref of ['refs/pull/30/merge', 'refs/heads/develop']) {
    assert.equal(expression(workflow.concurrency['cancel-in-progress'], { ref }), true);
  }
});

test('main push and manual production retain their original shared workflow lock', () => {
  const renderGroup = (github) => workflow.concurrency.group.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, source) =>
    vm.runInNewContext(source, { github, format: (value, ...args) =>
      value.replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)])) }));
  const main = { workflow: 'CI', ref: 'refs/heads/main', event_name: 'workflow_dispatch', run_id: 101, event: {} };
  assert.equal(renderGroup(main), 'CI-v2-v2-refs/heads/main');
  assert.equal(renderGroup({ ...main, event_name: 'push', run_id: 102 }), 'CI-v2-v2-refs/heads/main');
  assert.equal(job.concurrency, undefined, 'Production must not deadlock on a nested copy of the workflow lock');
  const pr = {
    ...main,
    ref: 'refs/pull/1147/merge',
    event_name: 'pull_request',
    event: { pull_request: { number: 1147 } },
  };
  assert.equal(renderGroup(pr), 'CI-v2-pr-run-101');
  assert.equal(renderGroup({ ...pr, run_id: 102 }), 'CI-v2-pr-run-102');
  assert.notEqual(renderGroup(pr), renderGroup({ ...pr, run_id: 102 }));
  assert.notEqual(renderGroup(pr), renderGroup(main));
  assert.equal(job.environment, 'production');
  const required = ['security-gates', 'lint-and-typecheck', 'test-mobile', 'test-web',
    'test-nuni-assistant', 'test-functions', 'test-rules', 'build-mobile', 'build-web'];
  for (const id of required) {
    assert.ok(job.needs.includes(id), `Production still requires ${id}`);
    assert.ok(workflow.jobs.summary.needs.includes(id), `CI Summary still requires ${id}`);
  }
  if (workflow.jobs['test-web-report']) {
    assert.ok(job.needs.includes('test-web-report'), 'Production must wait for merged Web reports');
    assert.ok(workflow.jobs.summary.needs.includes('test-web-report'), 'CI Summary must wait for merged Web reports');
    assert.equal(workflow.jobs['test-web-report'].concurrency, undefined,
      'The Web report verdict must not hold a cross-run cancellation lock');
  }
});

test('only a manual run on main can enter the production deployment job', () => {
  for (const [ref, event_name, allowed] of [
    ['refs/heads/main', 'workflow_dispatch', true],
    ['refs/heads/main', 'push', false],
    ['refs/pull/30/merge', 'pull_request', false],
    ['refs/heads/develop', 'push', false],
  ]) {
    assert.equal(expression(job.if, { ref, event_name }), allowed);
  }
});

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-firebase-ci-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const bin = path.join(cwd, 'bin');
  fs.mkdirSync(bin);
  // Execute the workflow shell itself, replacing only external deployment commands.
  const stub = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const stage = path.basename(process.argv[1]) === 'node'
  ? (args[0].includes('preflight') ? 'preflight' : 'indexes')
  : (args[args.indexOf('--only') + 1] === 'functions' ? 'functions' : 'rules');
fs.appendFileSync('commands.jsonl', JSON.stringify({stage, args}) + '\\n');
if (stage === 'preflight' && process.env.TEST_FAILURE !== 'credential-exchange') {
  fs.writeFileSync('firebase-preflight.json', JSON.stringify({sourceCommit:process.env.GITHUB_SHA,ready:process.env.TEST_FAILURE !== stage,checks:[{id:'billing',status:process.env.TEST_FAILURE === stage ? 'blocked' : 'ready'}]}));
}
process.exit(process.env.TEST_FAILURE === stage || (stage === 'preflight' && process.env.TEST_FAILURE === 'credential-exchange') ? 1 : 0);
`;
  for (const command of ['node', 'pnpm']) {
    fs.writeFileSync(path.join(bin, command), stub, { mode: 0o755 });
  }
  return { cwd, bin };
}

for (const [failure, stages, hasPreflight] of [
  ['missing-token', [], false],
  ['wrong-project', [], false],
  ['credential-exchange', ['preflight'], false],
  ['preflight', ['preflight'], true],
  ['indexes', ['preflight', 'rules', 'indexes'], true],
  ['', ['preflight', 'rules', 'indexes'], true],
]) {
  test(`deployment evidence survives ${failure || 'success'} without exposing credentials`, (t) => {
    const { cwd, bin } = fixture(t);
    const env = {
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      FIREBASE_PROJECT_ID: failure === 'wrong-project' ? 'campus-demo-3a869' : 'campus-one-tw',
      FIREBASE_TOKEN: failure === 'missing-token' ? '' : credential,
      GITHUB_SHA: sourceCommit,
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: 'example/campus',
      GITHUB_RUN_ID: '42',
      GITHUB_RUN_ATTEMPT: '2',
      TEST_FAILURE: failure,
    };
    const result = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', '-c', deploy.run],
      {
        cwd,
        env,
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, failure ? 1 : 0, result.stderr);
    const commands = fs.existsSync(path.join(cwd, 'commands.jsonl'))
      ? fs.readFileSync(path.join(cwd, 'commands.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
      : [];
    assert.deepEqual(
      commands.map((command) => command.stage),
      stages,
    );
    for (const command of commands) {
      assert.equal(command.args[command.args.indexOf('--project') + 1], 'campus-one-tw');
      if (command.stage === 'preflight') {
        assert.equal(command.args[command.args.indexOf('--mode') + 1], 'rules-only');
      }
    }
    if (!failure) {
      assert.ok(commands[1].args.includes('firestore:rules,storage,firestore:indexes'));
    }

    // GHA always() executes this step even when deployment/preflight fails.
    const recorded = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', '-c', record.run],
      {
        cwd,
        env: {
          ...env,
          PATH: process.env.PATH,
          DEPLOYMENT_OUTCOME: result.status === 0 ? 'success' : 'failure',
        },
        encoding: 'utf8',
      },
    );
    assert.equal(recorded.status, 0, recorded.stderr);
    const evidence = fs.readFileSync(path.join(cwd, 'firebase-deployment-outcome.json'), 'utf8');
    const receipt = JSON.parse(evidence);
    assert.equal(receipt.sourceCommit, sourceCommit);
    assert.equal(receipt.runUrl, 'https://github.com/example/campus/actions/runs/42');
    assert.equal(receipt.runAttempt, '2');
    assert.equal(receipt.deploymentStepOutcome, failure ? 'failure' : 'success');
    assert.equal(receipt.preflightReceiptAvailable, hasPreflight);
    assert.equal(`${result.stdout}${result.stderr}${evidence}`.includes(credential), false);
    if (failure === 'preflight') {
      const preflight = JSON.parse(fs.readFileSync(path.join(cwd, 'firebase-preflight.json')));
      assert.equal(preflight.ready, false);
      assert.equal(preflight.checks[0].status, 'blocked');
    }
  });
}

test('Spark production job deploys rules and indexes only, never Cloud Functions', () => {
  assert.equal(deploy.run.includes('deploy --only functions'), false);
  assert.ok(deploy.run.includes('firestore:rules,storage,firestore:indexes'));
  assert.ok(deploy.run.includes('docs/deploy/functions-on-fly.md'));
  assert.equal(job.if.includes('workflow_dispatch'), true);
});

test('both successful and failed attempts retain versioned reports without weakening the gate', () => {
  assert.equal(record.if, 'always()');
  assert.equal(upload.if, 'always()');
  assert.equal(upload.uses, 'actions/upload-artifact@v7');
  assert.ok(upload.with.path.includes('firebase-preflight.json'));
  assert.ok(upload.with.path.includes('firebase-deployment-outcome.json'));
  assert.ok(upload.with.name.includes('github.sha'));
  assert.ok(upload.with.name.includes('github.run_attempt'));
  assert.equal(upload.with['if-no-files-found'], 'error');
  assert.notEqual(deploy['continue-on-error'], true);
  const readiness = workflow.jobs['security-gates'].steps.find(
    (step) => step.name === 'Test deployment readiness gates',
  );
  assert.ok(readiness.run.includes('scripts/firebase-ci-workflow.test.cjs'));
  assert.ok(readiness.run.includes('scripts/nuni-merchant-api-boundary.test.mjs'));
});

function parseWorkflow(name) {
  return firebaseRequire('yaml').parse(
    fs.readFileSync(path.join(__dirname, '../.github/workflows', name), 'utf8'),
  );
}

function assertFailsOffMain(step) {
  assert.ok(step, 'missing require-main step');
  assert.match(step.run, /refs\/heads\/main/);
  assert.match(step.run, /::error::/);
  assert.match(step.run, /exit 1/);
}

test('production workflows fail closed unless the run is on main', () => {
  assert.equal(
    job.if,
    "github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch'",
  );
  assertFailsOffMain(job.steps[0]);

  const release = parseWorkflow('release.yml');
  for (const name of ['preflight', 'build-ios', 'build-android', 'create-release']) {
    assertFailsOffMain(release.jobs[name].steps[0]);
  }

  const webRelease = parseWorkflow('web-release.yml');
  const reject = webRelease.jobs['reject-non-main'];
  assert.equal(
    reject.if,
    "github.event_name == 'workflow_dispatch' && github.ref != 'refs/heads/main'",
  );
  assertFailsOffMain(reject.steps[0]);
  assert.equal(
    webRelease.jobs.release.if,
    "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
  );
  assert.equal(webRelease.on.workflow_dispatch.inputs.expected_revision.required, true);
  assert.equal(webRelease.on.workflow_dispatch.inputs.confirm_app.required, true);
  assert.ok(
    webRelease.jobs.release.steps.some(
      (step) => typeof step.run === 'string' && step.run.includes('release-check.mjs gate'),
    ),
  );

  const announcements = parseWorkflow('campus-announcement-sync.yml');
  assertFailsOffMain(announcements.jobs.sync.steps[0]);
});

test('Android production artifacts pass the native page-size gate before Play submission', () => {
  const steps = parseWorkflow('release.yml').jobs['build-android'].steps;
  const receipt = steps.findIndex((step) => step.id === 'artifact');
  const gate = steps.findIndex((step) =>
    step.run?.includes('scripts/verify-android-page-sizes.py'),
  );
  const submit = steps.findIndex((step) => step.run?.includes('eas submit --platform android'));
  assert.ok(receipt >= 0 && receipt < gate && gate < submit);
  assert.match(
    steps[receipt].run,
    /verify-eas-build\.mjs "\$RUNNER_TEMP\/eas-build-android\.json"/,
  );
  assert.match(
    steps[gate].run,
    /\.applicationArchiveUrl \/\/ \.buildUrl' "\$RUNNER_TEMP\/eas-build-android\.json"/,
  );
  assert.notEqual(steps[gate]['continue-on-error'], true);
  for (const [profile, required] of [
    ['production', true],
    ['production-device', true],
    ['preview', false],
  ]) {
    assert.equal(vm.runInNewContext(steps[gate].if, { inputs: { profile } }), required);
  }
});

test('production build-only dispatch runs both guarded builds without creating a draft or submitting', () => {
  const release = parseWorkflow('release.yml');
  const input = release.on.workflow_dispatch.inputs.build_only_sha;
  assert.equal(input.required, false);
  assert.equal(input.type, 'string');
  const verify = release.jobs.preflight.steps.find(
    (step) => step.run === 'node scripts/verify-eas-build.mjs --dispatch',
  );
  assert.equal(verify.env.BUILD_ONLY_SHA, '${{ inputs.build_only_sha }}');
  assert.equal(verify.env.SUBMIT_TO_STORE, '${{ inputs.submit }}');
  for (const name of ['build-ios', 'build-android']) {
    const build = release.jobs[name];
    assert.equal(build.needs, 'preflight');
    const submit = build.steps.find((step) => step.run?.includes('eas submit --platform'));
    assert.equal(submit.if, "inputs.submit && inputs.profile == 'production'");
  }
  const condition = release.jobs['create-release'].if;
  const inputs = { profile: 'production', platform: 'all', submit: false };
  const needs = Object.fromEntries(
    ['preflight', 'build-ios', 'build-android'].map((job) => [job, { result: 'success' }]),
  );
  // Evaluate the same successful build once from the manual workflow and once from the CLI.
  const checkDraft = () =>
    vm.runInNewContext(
      condition
        .replaceAll('needs.build-ios', 'needs["build-ios"]')
        .replaceAll('needs.build-android', 'needs["build-android"]'),
      {
        inputs,
        needs,
        always: () => true,
      },
    );
  assert.equal(checkDraft(), true);
  inputs.build_only_sha = sourceCommit;
  assert.equal(checkDraft(), false);
});

test('installer recovery gates use the same pinned Ubuntu runtime as real browser installation', () => {
  const supportedRunner = workflow.jobs['build-web']['runs-on'];
  assert.match(supportedRunner, /^ubuntu-\d+\.\d+$/);
  const installers = [];
  const directory = path.join(__dirname, '../.github/workflows');
  for (const file of fs.readdirSync(directory).filter((name) => name.endsWith('.yml'))) {
    for (const [name, browserJob] of Object.entries(parseWorkflow(file).jobs)) {
      if (browserJob.steps?.some((step) => step.run?.includes('scripts/qa/browser/install-playwright.sh'))) {
        installers.push(`${file}:${name}`);
        assert.equal(browserJob['runs-on'], supportedRunner, `${file}:${name} changed installer runtime`);
      }
    }
  }
  assert.ok(installers.length > 0, 'no real browser installation jobs were checked');
  const security = workflow.jobs['security-gates'];
  assert.equal(security['runs-on'], supportedRunner, 'recovery gate drifted from real browser installation');
  const readiness = security.steps.find((step) => step.name === 'Test deployment readiness gates');
  assert.ok(readiness.run.includes('bash scripts/qa/browser/install-playwright.test.sh'));
  assert.notEqual(readiness['continue-on-error'], true);
  assert.notEqual(security['continue-on-error'], true);
});

test('assistant CI uses isolated frozen installs and gates summary and manual Firebase release', () => {
  const assistant = workflow.jobs['test-nuni-assistant'];
  assert.deepEqual(assistant.permissions, { contents: 'read' });
  assert.equal(
    assistant.steps.find((step) => step.name === 'Checkout').with['persist-credentials'],
    false,
  );
  const setup = assistant.steps.find((step) => step.name === 'Setup Node.js');
  assert.deepEqual(setup.with['cache-dependency-path'].trim().split('\n'), [
    'pnpm-lock.yaml',
    'scripts/nuni-assistant/pnpm-lock.yaml',
  ]);
  const commands = assistant.steps.map((step) => step.run).filter(Boolean);
  assert.ok(commands.includes('pnpm install --frozen-lockfile'));
  assert.ok(
    commands.includes(
      'pnpm --dir scripts/nuni-assistant install --ignore-workspace --frozen-lockfile',
    ),
  );
  assert.ok(commands.includes('pnpm --dir scripts/nuni-assistant test'));
  assert.notEqual(assistant['continue-on-error'], true);
  assert.ok(job.needs.includes('test-nuni-assistant'));
  assert.ok(workflow.jobs.summary.needs.includes('test-nuni-assistant'));
  assert.ok(
    workflow.jobs.summary.steps.some((step) =>
      step.run?.includes('needs.test-nuni-assistant.result'),
    ),
  );
});
