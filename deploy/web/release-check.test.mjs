import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateTarget, validateFirebase, summarizeMachines, requireStable, inspectPublic, inspectAssistantEntry, inspectLocalPages, getJson, EXPECTED_MACHINES, PUBLIC_RELEASE_PAGES, rollbackImage, rollbackDeployArgs, requireRolledBack, planRollback, rollbackAssistantWrites, manifestAssistant, requireManifestAssistant, WEB_RELEASE_CI_JOBS, NON_WEB_CI_JOBS, FULL_RELEASE_CI_JOBS, requireWebJobs, latestPushRun, requireMainAndCi } from './release-check.mjs';
// Reduced from the public /bus SSR response: campus selection resolves after hydration.
const busLoadingHtml = readFileSync(new URL('./fixtures/bus-loading.html', import.meta.url), 'utf8');
const sha = 'a'.repeat(40);
const target = { GITHUB_REPOSITORY: 'Miiduoa/graduation', GITHUB_REF: 'refs/heads/main', CONFIRM_APP: 'nuni-web', EXPECTED_RELEASE_SHA: sha, GITHUB_SHA: sha };
const config = { projectId: 'campus-one-tw', apiKey: `AIza${'a'.repeat(35)}`, authDomain: 'campus-one-tw.firebaseapp.com', storageBucket: 'campus-one-tw.firebasestorage.app', messagingSenderId: '123456789', appId: '1:123456789:web:abcdef' };
const machine = (id) => ({ id, region: 'nrt', state: 'started', config: { image: `registry.fly.io/nuni-web@sha256:${'b'.repeat(64)}`, guest: { cpu_kind: 'shared', cpus: 1, memory_mb: 512 }, env: { SECRET_VALUE: 'never-copy-this' } } });
const machines = () => EXPECTED_MACHINES.map(machine);

test('requires the exact main revision and approved app', () => {
  assert.equal(validateTarget(target), sha);
  for (const change of [{ CONFIRM_APP: 'nuni-api' }, { GITHUB_REPOSITORY: 'other/repo' }, { GITHUB_REF: 'refs/heads/feature' }, { EXPECTED_RELEASE_SHA: 'main' }, { GITHUB_SHA: 'b'.repeat(40) }]) assert.throws(() => validateTarget({ ...target, ...change }));
});
test('accepts only complete public browser configuration for the approved Firebase project', () => {
  const values = validateFirebase(config);
  assert.equal(Object.keys(values).length, 6);
  assert.equal(values.NEXT_PUBLIC_FIREBASE_PROJECT_ID, 'campus-one-tw');
  for (const key of Object.keys(config)) assert.throws(() => validateFirebase({ ...config, [key]: '' }));
});
test('rejects placeholders, cross-project config, newlines and mismatched app IDs', () => {
  for (const change of [{ apiKey: 'mock-api-key' }, { projectId: 'other' }, { authDomain: 'attacker.example' }, { storageBucket: 'other.appspot.com' }, { appId: '1:111:web:abcdef' }, { messagingSenderId: '123\nEVIL=1' }]) assert.throws(() => validateFirebase({ ...config, ...change }));
});
test('snapshot contains only the two previously identified public machine facts', () => {
  const result = summarizeMachines(machines());
  assert.equal(result.length, 2);
  assert.ok(!JSON.stringify(result).includes('never-copy-this'));
  assert.ok(!JSON.stringify(result).includes('SECRET_VALUE'));
});
test('does not accept changes in machine count, identity, sizing, health or region', () => {
  for (const rows of [[], [machine(EXPECTED_MACHINES[0])], [...machines(), machine('extra')], [machine('other'), machine(EXPECTED_MACHINES[1])], [machine(EXPECTED_MACHINES[0]), machine(EXPECTED_MACHINES[0])]]) assert.throws(() => summarizeMachines(rows));
  for (const change of [{ state: 'stopped' }, { region: 'sin' }, { config: { guest: { cpu_kind: 'shared', cpus: 1, memory_mb: 1024 } } }]) assert.throws(() => summarizeMachines([{ ...machines()[0], ...change }, machines()[1]]));
});
test('accepts an immutable image_ref but rejects mutable and cross-app images', () => {
  const row = machine(EXPECTED_MACHINES[0]);
  row.config.image = 'registry.fly.io/nuni-web:some-tag';
  row.image_ref = { registry: 'registry.fly.io', repository: 'nuni-web', digest: `sha256:${'b'.repeat(64)}` };
  assert.equal(summarizeMachines([row, machines()[1]]).length, 2);
  row.image_ref.repository = 'nuni-api';
  assert.throws(() => summarizeMachines([row, machines()[1]]));
});
test('blocks an existing mixed-image rollout and another deployment during build', () => {
  const before = summarizeMachines(machines());
  requireStable(before, summarizeMachines(machines()));
  const changed = machines();
  changed[0].config.image = `registry.fly.io/nuni-web@sha256:${'c'.repeat(64)}`;
  assert.throws(() => summarizeMachines(changed));
  changed[1].config.image = changed[0].config.image;
  assert.throws(() => requireStable(before, summarizeMachines(changed)));
});
function fakeFetch(health = {}, transit = { status: 'unavailable', reason: 'not-configured' }, pageStatus = 200, policy = 'geolocation=(self)') {
  return async (url, init) => {
    assert.equal(init.redirect, 'error'); assert.equal(init.credentials, 'omit');
    if (url.endsWith('/health/ready')) return Response.json({ service: 'campus-one-web', status: 'ready', legacy: 'ready', revision: sha, ...health });
    if (url.endsWith('/api/nuni/assistant/capability')) return Response.json({ error: 'SIGN_IN_REQUIRED' }, { status: 401 });
    if (url.endsWith('/api/transit')) {
      assert.deepEqual(JSON.parse(init.body), { action: 'campus', schoolId: 'pu' });
      return Response.json(transit, { status: transit.status === 'ready' ? 200 : 503 });
    }
    return new Response(busLoadingHtml, { status: pageStatus, headers: { 'Content-Type': 'text/html', 'Permissions-Policy': policy } });
  };
}
test('accepts the campus loading shell without claiming TDX or browser interaction', async () => {
  const report = await inspectPublic(sha, fakeFetch());
  assert.equal(report.webDeployed, true);
  assert.deepEqual(report.pages.map((page) => page.path), PUBLIC_RELEASE_PAGES);
  assert.equal(report.pages.find((page) => page.path === '/bus').newBusPage, true);
  assert.equal(report.transit.status, 'not-configured');
  assert.equal(report.browserControlsVerified, false);
  assert.equal(report.liveArrivalsVerified, false);
});
test('a healthy old revision, missing legacy or invalid public page cannot pass', async () => {
  for (const health of [{ revision: 'b'.repeat(40) }, { service: 'other' }, { status: 'unavailable' }, { legacy: 'disabled' }]) assert.equal((await inspectPublic(sha, fakeFetch(health))).webDeployed, false);
  assert.equal((await inspectPublic(sha, fakeFetch({}, undefined, 404))).webDeployed, false);
  assert.equal((await inspectPublic(sha, fakeFetch({}, undefined, 200, 'geolocation=()'))).webDeployed, false);
});
test('station data alone is never reported as verified real-time arrival data', async () => {
  const report = await inspectPublic(sha, fakeFetch({}, { status: 'ready', kind: 'stops', stops: [{ id: 'public-stop' }] }));
  assert.equal(report.transit.status, 'stations-received');
  assert.equal(report.liveArrivalsVerified, false);
});
test('never copies unknown provider errors into public reports', async () => {
  const report = await inspectPublic(sha, fakeFetch({}, { status: 'unavailable', reason: 'sensitive-provider-detail' }));
  assert.equal(report.transit.status, 'invalid-response');
  assert.ok(!JSON.stringify(report).includes('sensitive-provider-detail'));
});
test('rejects a non-JSON API response rather than assuming successful connectivity', async () => {
  await assert.rejects(getJson('https://example.invalid/', { fetcher: async () => new Response('login') }));
});

test('a healthy Web revision without the current bus shell cannot pass', async () => {
  const healthy = fakeFetch();
  const fetcher = (url, init) => url.endsWith('/bus')
    ? Promise.resolve(new Response('<html>Old bus page</html>', {headers:{'Content-Type':'text/html','Permissions-Policy':'geolocation=(self)'}}))
    : healthy(url, init);
  assert.equal((await inspectPublic(sha, fetcher)).webDeployed, false);
});

test('a rate-limited campus query does not fail the Web deploy check', async () => {
  const report = await inspectPublic(sha, fakeFetch({}, { status: 'unavailable', reason: 'rate-limited' }));
  assert.equal(report.webDeployed, true);
  assert.equal(report.transit.status, 'rate-limited');
});

test('the previous bus shell without the spec marker cannot pass as a new page', async () => {
  const healthy = fakeFetch();
  const fetcher = (url, init) => url.endsWith('/bus')
    ? Promise.resolve(new Response('<html><div data-campus-bus-shell="true">公車與交通往沙鹿</div></html>', {headers:{'Content-Type':'text/html','Permissions-Policy':'geolocation=(self)'}}))
    : healthy(url, init);
  assert.equal((await inspectPublic(sha, fetcher)).webDeployed, false);
});

test('dual-runtime public pages must remain 200 html', async () => {
  const healthy = fakeFetch();
  const report = await inspectPublic(sha, healthy);
  assert.ok(PUBLIC_RELEASE_PAGES.includes('/life'));
  assert.ok(PUBLIC_RELEASE_PAGES.includes('/connect'));
  assert.ok(PUBLIC_RELEASE_PAGES.includes('/privacy'));
  assert.equal(report.pages.find((page) => page.path === '/life').status, 200);
  assert.equal(report.pages.find((page) => page.path === '/connect').status, 200);
  assert.equal(report.pages.find((page) => page.path === '/privacy').status, 200);
  for (const missing of ['/life', '/connect', '/privacy']) {
    const fetcher = (url, init) => url.endsWith(missing)
      ? Promise.resolve(new Response('missing', { status: 404, headers: { 'Content-Type': 'text/html' } }))
      : healthy(url, init);
    assert.equal((await inspectPublic(sha, fetcher)).webDeployed, false);
  }
});

test('local smoke only accepts loopback origins and current public pages', async () => {
  const fetcher = async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.ok(url.startsWith('http://127.0.0.1:18080'));
    const path = new URL(url).pathname;
    const html = path === '/bus' ? busLoadingHtml : '<html>ok</html>';
    return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
  };
  await inspectLocalPages('http://127.0.0.1:18080', fetcher);
  await assert.rejects(inspectLocalPages('https://nuni.tw', fetcher), /loopback/);
  await assert.rejects(inspectLocalPages('http://127.0.0.1:18080', async (url, init) => {
    if (url.endsWith('/privacy')) return new Response('missing', { status: 404, headers: { 'Content-Type': 'text/html' } });
    return fetcher(url, init);
  }), /Local page \/privacy is not ready/);
});

test('rollback restores the recorded previous image and refuses to redeploy the failed one', () => {
  const before = summarizeMachines(machines());
  const previous = before[0].image;
  const failed = `registry.fly.io/nuni-web@sha256:${'c'.repeat(64)}`;
  assert.equal(rollbackImage(before, failed), previous);
  for (const writes of [false, true]) {
    assert.deepEqual(rollbackDeployArgs(previous, writes), ['deploy', '--app', 'nuni-web', '--config', 'deploy/web/fly.nuni.toml',
      '--image', previous, '--env', `CAMPUS_ASSISTANT_V2_WRITES_ENABLED=${writes}`,
      '--strategy', 'rolling', '--update-only', '--ha=false', '--yes']);
    assert.ok(!JSON.stringify(rollbackDeployArgs(previous, writes)).includes('SECRET_VALUE'));
    assert.ok(!JSON.stringify(rollbackDeployArgs(previous, writes)).includes('never-copy-this'));
  }
  for (const writes of [undefined, 'false', 0, null]) assert.throws(() => rollbackDeployArgs(previous, writes), /previous assistant write/);
  assert.throws(() => rollbackImage(before, previous));
  assert.throws(() => rollbackImage([], failed));
  assert.throws(() => rollbackImage([{ ...before[0], image: 'registry.fly.io/nuni-web:latest' }, before[1]], failed));
  requireRolledBack(before, previous);
  const stillNew = machines();
  for (const row of stillNew) row.config.image = failed;
  assert.throws(() => requireRolledBack(summarizeMachines(stillNew), previous));
});

test('an explicit links profile is recorded without claiming live transit or browser verification',async()=>{
  const report=await inspectPublic(sha,fakeFetch(),'official-links-only');
  assert.equal(report.profile,'official-links-only');
  assert.equal(report.webDeployed,true);
  assert.equal(report.browserControlsVerified,false);
  assert.equal(report.liveArrivalsVerified,false);
  await assert.rejects(inspectPublic(sha,()=>assert.fail('must not request'),'unknown'),/unknown-transit-profile/);
});

test('an assistant that is turned off or open to anonymous use blocks the public release', async () => {
  const healthy = fakeFetch();
  const origin = 'https://nuni.tw';
  assert.equal(await inspectAssistantEntry(origin, healthy), true);
  for (const status of [200, 404, 500]) {
    const fetcher = (url, init) => url.endsWith('/api/nuni/assistant/capability')
      ? Promise.resolve(Response.json({ error: 'NOT_FOUND' }, { status }))
      : healthy(url, init);
    const report = await inspectPublic(sha, fetcher);
    assert.equal(report.assistantSignInRequired, false);
    assert.equal(report.webDeployed, false);
  }
});

test('snapshot detects missing assistant settings and unsafe write changes without recording env values', () => {
  const configured = machines();
  Object.assign(configured[0].config.env, { CAMPUS_ASSISTANT_ENABLED: 'true', CAMPUS_ASSISTANT_V2_ENABLED: 'true' });
  Object.assign(configured[1].config.env, configured[0].config.env, { CAMPUS_ASSISTANT_V2_WRITES_ENABLED: 'true' });
  assert.deepEqual(summarizeMachines(configured).map(row => row.assistant), [
    { reads: true, writes: false }, { reads: true, writes: true },
  ]);
  assert.throws(() => requireStable(summarizeMachines(machines()), summarizeMachines(configured)));
});

test('Fly declares the assistant with site-wide writes on', () => {
  const manifest = readFileSync(new URL('./fly.nuni.toml', import.meta.url), 'utf8');
  const env = manifest.split(/^\[env\]$/m)[1].split(/^\[/m)[0];
  assert.match(env, /^\s*CAMPUS_ASSISTANT_ENABLED = "true"$/m);
  assert.match(env, /^\s*CAMPUS_ASSISTANT_V2_ENABLED = "true"$/m);
  assert.match(env, /^\s*CAMPUS_ASSISTANT_V2_WRITES_ENABLED = "true"$/m);
  assert.deepEqual(manifestAssistant(manifest), { reads: true, writes: true });
});

test('the release smoke runs with the same write setting as the manifest', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/web-release.yml', import.meta.url), 'utf8');
  const manifest = manifestAssistant(readFileSync(new URL('./fly.nuni.toml', import.meta.url), 'utf8'));
  assert.ok(workflow.includes(`-e CAMPUS_ASSISTANT_V2_WRITES_ENABLED=${manifest.writes} "$IMAGE"`));
  assert.match(workflow, /release-check\.mjs assistant release-evidence\/after\.json/);
});

test('manifest assistant parsing fails closed', () => {
  const env = (writes) => `app = "x"\n[env]\n  CAMPUS_ASSISTANT_ENABLED = "true"\n  CAMPUS_ASSISTANT_V2_ENABLED = "true"\n${writes}\n[http_service]\n`;
  assert.deepEqual(manifestAssistant(env('  CAMPUS_ASSISTANT_V2_WRITES_ENABLED = "false"')), { reads: true, writes: false });
  for (const bad of ['', '  CAMPUS_ASSISTANT_V2_WRITES_ENABLED = "yes"', '  CAMPUS_ASSISTANT_V2_WRITES_ENABLED = true']) {
    assert.throws(() => manifestAssistant(env(bad)), /write switch/);
  }
  assert.throws(() => manifestAssistant('[env]\n  CAMPUS_ASSISTANT_V2_WRITES_ENABLED = "true"\n'), /write switch/);
  assert.throws(() => manifestAssistant(undefined), /write switch/);
});

test('after rollout every machine must match the manifest assistant settings', () => {
  const rows = (writes) => [{ assistant: { reads: true, writes } }, { assistant: { reads: true, writes } }];
  requireManifestAssistant(rows(true), { reads: true, writes: true });
  assert.throws(() => requireManifestAssistant(rows(false), { reads: true, writes: true }), /declared in the manifest/);
  assert.throws(() => requireManifestAssistant([{ assistant: { reads: true, writes: true } }, { assistant: { reads: true, writes: false } }], { reads: true, writes: true }));
  assert.throws(() => requireManifestAssistant([{ assistant: { reads: false, writes: true } }], { reads: true, writes: true }));
  assert.throws(() => requireManifestAssistant([], { reads: true, writes: true }));
});

const previousRollbackImage = `registry.fly.io/nuni-web@sha256:${'b'.repeat(64)}`;
const failedRollbackImage = `registry.fly.io/nuni-web@sha256:${'c'.repeat(64)}`;
const rollbackRows = (image = previousRollbackImage) => summarizeMachines(machines().map(row => ({
  ...row, config: { ...row.config, image, env: {
    ...row.config.env, CAMPUS_ASSISTANT_ENABLED: 'true',
    CAMPUS_ASSISTANT_V2_ENABLED: 'true', CAMPUS_ASSISTANT_V2_WRITES_ENABLED: 'false',
  } },
})));

test('rollback allows only matching candidate settings and recognizes exact restoration', () => {
  assert.deepEqual(planRollback(rollbackRows(), rollbackRows(failedRollbackImage), failedRollbackImage), { image: previousRollbackImage, needed: true });
  assert.deepEqual(planRollback(rollbackRows(), rollbackRows(), failedRollbackImage), { image: previousRollbackImage, needed: false });
});

test('rollback rejects assistant read/write drift before any write, even after image restoration', () => {
  for (const change of [{ reads: false, writes: false }, { reads: true, writes: true }]) {
    for (const image of [previousRollbackImage, failedRollbackImage]) {
      const current = rollbackRows(image);
      current[0].assistant = change;
      assert.throws(() => planRollback(rollbackRows(), current, failedRollbackImage), /Production changed/);
    }
  }
});

test('rollback refuses an old configuration that the static manifest cannot restore', () => {
  const before = rollbackRows();
  before[0].assistant = { reads: false, writes: false };
  assert.throws(() => planRollback(before, rollbackRows(failedRollbackImage), failedRollbackImage), /manual reconciliation/);
});

test('rollback puts back the previous write setting, whichever it was', () => {
  const withWrites = (rows, writes) => rows.map((row) => ({ ...row, assistant: { reads: true, writes } }));
  for (const writes of [false, true]) {
    const before = withWrites(rollbackRows(), writes);
    assert.equal(rollbackAssistantWrites(before), writes);
    assert.deepEqual(planRollback(before, withWrites(rollbackRows(failedRollbackImage), writes), failedRollbackImage),
      { image: previousRollbackImage, needed: true });
  }
  const mixed = rollbackRows();
  mixed[1].assistant = { reads: true, writes: true };
  assert.throws(() => rollbackAssistantWrites(mixed), /manual reconciliation/);
  assert.throws(() => planRollback(mixed, rollbackRows(failedRollbackImage), failedRollbackImage), /manual reconciliation/);
  for (const bad of [[], undefined, [{ assistant: { reads: true } }]]) assert.throws(() => rollbackAssistantWrites(bad));
});

test('rollback follows a release that changed the write switch, in either direction', () => {
  const withWrites = (rows, writes) => rows.map((row) => ({ ...row, assistant: { reads: true, writes } }));
  for (const [from, to] of [[false, true], [true, false], [false, false], [true, true]]) {
    const before = withWrites(rollbackRows(), from);
    const current = withWrites(rollbackRows(failedRollbackImage), to);
    assert.deepEqual(planRollback(before, current, failedRollbackImage, { reads: true, writes: to }),
      { image: previousRollbackImage, needed: true }, `${from}->${to}`);
    assert.deepEqual(rollbackDeployArgs(previousRollbackImage, rollbackAssistantWrites(before)).slice(7, 9),
      ['--env', `CAMPUS_ASSISTANT_V2_WRITES_ENABLED=${from}`]);
    // Without the manifest value only an unchanged switch is accepted.
    if (from !== to) assert.throws(() => planRollback(before, current, failedRollbackImage), /Production changed/);
  }
});

test('rollback still rejects unexpected drift when the write switch changed', () => {
  const withWrites = (rows, writes) => rows.map((row) => ({ ...row, assistant: { reads: true, writes } }));
  const before = withWrites(rollbackRows(), false);
  const expected = { reads: true, writes: true };
  const mixed = withWrites(rollbackRows(failedRollbackImage), true);
  mixed[1].assistant = { reads: true, writes: false };
  const notManifest = withWrites(rollbackRows(failedRollbackImage), false);
  const readsOff = withWrites(rollbackRows(failedRollbackImage), true);
  readsOff[0].assistant = { reads: false, writes: true };
  const moved = withWrites(rollbackRows(failedRollbackImage), true);
  moved[0].region = 'sin';
  const resized = withWrites(rollbackRows(failedRollbackImage), true);
  resized[1].size = { ...resized[1].size, memory_mb: 1024 };
  for (const current of [mixed, notManifest, readsOff, moved, resized]) {
    assert.throws(() => planRollback(before, current, failedRollbackImage, expected), /Production changed/);
  }
  for (const bad of [{ reads: true }, { reads: false, writes: true }, { reads: true, writes: 'true' }]) {
    assert.throws(() => planRollback(before, withWrites(rollbackRows(failedRollbackImage), true), failedRollbackImage, bad), /manifest assistant/);
  }
  const mixedBefore = withWrites(rollbackRows(), false);
  mixedBefore[1].assistant = { reads: true, writes: true };
  assert.throws(() => planRollback(mixedBefore, withWrites(rollbackRows(failedRollbackImage), true), failedRollbackImage, expected), /manual reconciliation/);
});

test('rollback rejects mixed or unknown images and missing or repeated identity', () => {
  const mixed = rollbackRows(failedRollbackImage);
  mixed[0].image = previousRollbackImage;
  const third = rollbackRows(`registry.fly.io/nuni-web@sha256:${'d'.repeat(64)}`);
  for (const current of [mixed, third, [rollbackRows()[0]], [rollbackRows()[0], rollbackRows()[0]]]) {
    assert.throws(() => planRollback(rollbackRows(), current, failedRollbackImage));
  }
});

const job = (name, status = 'completed', conclusion = 'success') => ({ name, status, conclusion });
const webJobs = () => WEB_RELEASE_CI_JOBS.map((name) => job(name));
const jobsBody = (jobs) => ({ total_count: jobs.length, jobs });

test('the Web-only job helper is not sufficient for production release', () => {
  const jobs = [...webJobs(), job('Mobile Tests', 'completed', 'failure'), job('Build Mobile', 'in_progress', null),
    job('CI Summary', 'queued', null), job('Deploy Firebase backend', 'completed', 'skipped')];
  assert.equal(requireWebJobs(jobsBody(jobs)), WEB_RELEASE_CI_JOBS.length);
});

test('every Web release job must exist once, be finished and succeed', () => {
  for (const name of WEB_RELEASE_CI_JOBS) {
    const others = webJobs().filter((row) => row.name !== name);
    assert.throws(() => requireWebJobs(jobsBody(others)), new RegExp(name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
    for (const [status, conclusion] of [['completed', 'failure'], ['completed', 'cancelled'], ['completed', 'skipped'], ['in_progress', null], ['queued', null]]) {
      assert.throws(() => requireWebJobs(jobsBody([...others, job(name, status, conclusion)])));
    }
    assert.throws(() => requireWebJobs(jobsBody([...webJobs(), job(name)])));
  }
});

test('an incomplete or unreadable job list cannot pass', () => {
  assert.throws(() => requireWebJobs({ total_count: WEB_RELEASE_CI_JOBS.length + 1, jobs: webJobs() }));
  for (const body of [null, {}, { jobs: 'x' }, { jobs: webJobs() }, { total_count: '15', jobs: webJobs() },
    { total_count: -1, jobs: [] }, { total_count: 1.5, jobs: webJobs() }]) assert.throws(() => requireWebJobs(body));
});

test('Web-only job classification is separate from the full release gate', () => {
  // The helper alone does not establish successful workflow completion.
  assert.equal(requireWebJobs(jobsBody([...webJobs(), job('Mobile Tests', 'completed', 'cancelled'), job('CI Summary', 'completed', 'cancelled')])), WEB_RELEASE_CI_JOBS.length);
  const cancelledWeb = webJobs().map((row) => row.name === 'Build Web' ? job('Build Web', 'completed', 'cancelled') : row);
  assert.throws(() => requireWebJobs(jobsBody([...cancelledWeb, job('Mobile Tests', 'completed', 'cancelled')])), /Build Web/);
});

test('the gate reads the newest push run for the exact revision only', () => {
  const runs = { workflow_runs: [
    { id: 5, head_sha: sha, event: 'push', head_branch: 'main' }, { id: 9, head_sha: sha, event: 'push', head_branch: 'main' },
    { id: 12, head_sha: sha, event: 'pull_request', head_branch: 'main' },
    { id: 15, head_sha: 'b'.repeat(40), event: 'push', head_branch: 'main' },
    { id: 20, head_sha: sha, event: 'push', head_branch: 'feature' }] };
  assert.equal(latestPushRun(runs, sha).id, 9);
  assert.equal(latestPushRun({ workflow_runs: [] }, sha), null);
  assert.equal(latestPushRun(null, sha), null);
});


const mainRun = (patch = {}) => ({
  id: 9, run_attempt: 1, head_sha: sha, head_branch: 'main', event: 'push',
  status: 'completed', conclusion: 'success', ...patch,
});
const fullJobs = () => [...FULL_RELEASE_CI_JOBS.map((name) => job(name)),
  job('Deploy Firebase backend', 'completed', 'skipped')];
const releaseTarget = { ...target, GH_TOKEN: 'test-token' };

function releaseRequest({ first = mainRun(), second = first, jobs = fullJobs(), finalSha = sha,
  codeqlFirst = mainRun({ id: 19 }), codeqlSecond = codeqlFirst,
  codeqlJobs = [job('Analyze (javascript-typescript)')], codeqlStatus = 200, codeqlJobsStatus = 200,
  codeqlTotal = codeqlJobs.length } = {}) {
  let runReads = 0;
  let codeqlReads = 0;
  let mainReads = 0;
  return async (url) => {
    if (url.endsWith('/branches/main')) return { status: 200, body: { commit: { sha: mainReads++ ? finalSha : sha } } };
    if (url.includes('/actions/workflows/ci.yml/runs?')) return { status: 200, body: { workflow_runs: [runReads++ ? second : first] } };
    if (url.includes('/actions/workflows/codeql.yml/runs?')) return { status: codeqlStatus, body: { workflow_runs: codeqlFirst ? [codeqlReads++ ? codeqlSecond : codeqlFirst] : [] } };
    if (url.includes('/actions/runs/9/jobs?')) return { status: 200, body: jobsBody(jobs) };
    if (url.includes('/actions/runs/19/jobs?')) return { status: codeqlJobsStatus, body: { total_count: codeqlTotal, jobs: codeqlJobs } };
    throw new Error('Unexpected release gate request');
  };
}

test('production gate accepts complete main push CI, with Firebase deployment skipped', async () => {
  assert.equal(FULL_RELEASE_CI_JOBS.length, 14);
  await requireMainAndCi(releaseTarget, releaseRequest());
});

test('production gate refuses unfinished or unsuccessful workflows even when all Web jobs pass', async () => {
  for (const patch of [
    { status: 'in_progress', conclusion: null }, { status: 'queued', conclusion: null },
    { conclusion: 'cancelled' }, { conclusion: 'failure' }, { conclusion: 'skipped' },
    { run_attempt: undefined }, { run_attempt: 0 }, { head_branch: 'feature' },
    { event: 'pull_request' }, { head_sha: 'b'.repeat(40) },
  ]) await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ first: mainRun(patch) })));
});

test('production gate requires mobile validation and CI Summary, not just passing Web jobs', async () => {
  for (const name of ['Mobile Tests', 'Build Mobile', 'CI Summary']) {
    for (const state of ['missing', 'failure', 'cancelled', 'skipped', 'running', 'duplicate']) {
      const others = fullJobs().filter((entry) => entry.name !== name);
      const jobs = state === 'missing' ? others : state === 'duplicate' ? [...fullJobs(), job(name)]
        : [...others, state === 'running' ? job(name, 'in_progress', null) : job(name, 'completed', state)];
      await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ jobs })));
    }
  }
});

test('production gate refuses a changed run, rerun attempt, or advanced main during validation', async () => {
  for (const second of [mainRun({ id: 10 }), mainRun({ run_attempt: 2 }), mainRun({ status: 'in_progress', conclusion: null })]) {
    await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ second })));
  }
  await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ finalSha: 'b'.repeat(40) })));
});


test('production gate refuses absent, unsuccessful or unrelated CodeQL evidence', async () => {
  for (const codeqlFirst of [null, ...[
    { conclusion: 'failure' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' },
    { status: 'in_progress', conclusion: null }, { run_attempt: undefined },
    { head_sha: 'b'.repeat(40) }, { head_branch: 'feature' }, { event: 'schedule' },
  ].map(patch => mainRun({ id: 19, ...patch }))]) {
    await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ codeqlFirst })), /CodeQL/);
  }
  await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ codeqlStatus: 403 })), /CodeQL/);
});

test('production gate checks all CodeQL analysis jobs and fails closed on unreadable evidence', async () => {
  const analyze = 'Analyze (javascript-typescript)';
  for (const codeqlJobs of [[], [job(analyze, 'completed', 'failure')],
    [job(analyze, 'completed', 'skipped')], [job(analyze), job(analyze)]]) {
    await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ codeqlJobs })));
  }
  await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ codeqlTotal: 2 })));
  await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ codeqlJobsStatus: 403 })), /CodeQL/);
});

test('production gate refuses changed CodeQL run or attempt during validation', async () => {
  for (const codeqlSecond of [mainRun({ id: 20 }), mainRun({ id: 19, run_attempt: 2 })]) {
    await assert.rejects(() => requireMainAndCi(releaseTarget, releaseRequest({ codeqlSecond })), /CodeQL attempt changed/);
  }
});

test('every ci.yml job is classified and all validation jobs gate production', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const jobsSection = ci.slice(ci.indexOf('\njobs:\n'));
  const shards = (/^\s+shard: \[([^\]]+)\]/m.exec(ci)?.[1] ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const names = [...jobsSection.matchAll(/^  [A-Za-z0-9_-]+:\n    name: (.+)$/gm)].flatMap(([, name]) =>
    name.includes('${{ matrix.shard }}') ? shards.map((shard) => name.replace('${{ matrix.shard }}', shard)) : [name.trim()]);
  assert.ok(names.length > 0);
  assert.deepEqual(WEB_RELEASE_CI_JOBS.filter((name) => NON_WEB_CI_JOBS.includes(name)), []);
  assert.deepEqual([...names].sort(), [...WEB_RELEASE_CI_JOBS, ...NON_WEB_CI_JOBS].sort());
  assert.deepEqual([...names.filter((name) => name !== 'Deploy Firebase backend')].sort(), [...FULL_RELEASE_CI_JOBS].sort());
});
