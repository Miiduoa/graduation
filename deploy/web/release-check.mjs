import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { hasBusShell, validateProfile } from './transit-release-gate.mjs';

export const APP = 'nuni-web';
export const ORIGIN = 'https://nuni.tw';
export const REPOSITORY = 'Miiduoa/graduation';
export const EXPECTED_MACHINES = ['683e513be2d358', '80e447b6140178'];
export const PUBLIC_RELEASE_PAGES = ['/', '/bus', '/login', '/life', '/connect', '/privacy', '/ai-assistant'];
const SHA = /^[a-f0-9]{40}$/;
const IMAGE = /^registry\.fly\.io\/nuni-web@sha256:[a-f0-9]{64}$/;
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (message) => { throw new Error(message); };
const json = async (file) => JSON.parse(await readFile(file, 'utf8'));
const save = (file, data) => writeFile(file, `${JSON.stringify(data, null, 2)}\n`);

export function validateTarget(env) {
  if (env.GITHUB_REPOSITORY !== REPOSITORY || env.GITHUB_REF !== 'refs/heads/main' ||
      env.CONFIRM_APP !== APP || !SHA.test(env.EXPECTED_RELEASE_SHA ?? '') ||
      env.EXPECTED_RELEASE_SHA !== env.GITHUB_SHA) fail('Wrong repository, branch, app confirmation, or source revision.');
  return env.EXPECTED_RELEASE_SHA;
}

export function validateFirebase(config) {
  if (!object(config) || config.projectId !== 'campus-one-tw') fail('Firebase project must be campus-one-tw.');
  const mapping = { apiKey: 'API_KEY', authDomain: 'AUTH_DOMAIN', projectId: 'PROJECT_ID',
    storageBucket: 'STORAGE_BUCKET', messagingSenderId: 'MESSAGING_SENDER_ID', appId: 'APP_ID' };
  for (const key of Object.keys(mapping)) {
    if (typeof config[key] !== 'string' || !config[key].trim() || /[\r\n]/.test(config[key]) ||
        /mock|placeholder|dummy/i.test(config[key])) fail(`Missing or invalid Firebase browser setting: ${key}`);
  }
  if (!/^AIza[A-Za-z0-9_-]{35}$/.test(config.apiKey) ||
      !['nuni.tw', 'campus-one-tw.firebaseapp.com'].includes(config.authDomain) ||
      !['campus-one-tw.firebasestorage.app', 'campus-one-tw.appspot.com'].includes(config.storageBucket) ||
      !/^\d+$/.test(config.messagingSenderId) ||
      !new RegExp(`^1:${config.messagingSenderId}:web:[a-f0-9]+$`).test(config.appId)) fail('Firebase browser settings do not match the approved project.');
  return Object.fromEntries(Object.entries(mapping).map(([key, suffix]) => [`NEXT_PUBLIC_FIREBASE_${suffix}`, config[key]]));
}

export function summarizeMachines(rows) {
  if (!Array.isArray(rows) || rows.length !== EXPECTED_MACHINES.length) fail('Machine count changed; refusing to resize or replace infrastructure.');
  const summary = rows.map((row) => {
    if (!object(row) || !EXPECTED_MACHINES.includes(row.id) || row.region !== 'nrt' || row.state !== 'started') fail('Unexpected or unhealthy machine.');
    const guest = row.config?.guest;
    if (guest?.cpu_kind !== 'shared' || guest?.cpus !== 1 || guest?.memory_mb !== 512) fail('Machine sizing differs from the approved existing machines.');
    const image = IMAGE.test(row.config?.image ?? '') ? row.config.image :
      row.image_ref?.registry === 'registry.fly.io' && row.image_ref?.repository === APP ?
        `registry.fly.io/${APP}@${row.image_ref.digest}` : '';
    if (!IMAGE.test(image)) fail('Cannot establish an immutable rollback image.');
    // Allowlist only: raw machine config may contain private values and is never an artifact.
    const env = row.config?.env;
    const assistant = { reads: env?.CAMPUS_ASSISTANT_ENABLED === 'true' &&
      env?.CAMPUS_ASSISTANT_V2_ENABLED === 'true', writes: env?.CAMPUS_ASSISTANT_V2_WRITES_ENABLED === 'true' };
    return { id: row.id, assistant, region: row.region, state: row.state, image,
      size: { cpu_kind: guest.cpu_kind, cpus: guest.cpus, memory_mb: guest.memory_mb } };
  }).sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(summary.map((row) => row.id)).size !== EXPECTED_MACHINES.length) fail('Duplicate machine identifiers.');
  if (new Set(summary.map((row) => row.image)).size !== 1) fail('An existing rolling deployment is in progress; no changes made.');
  return summary;
}

export function requireStable(before, current) {
  if (JSON.stringify(before) !== JSON.stringify(current)) fail('Production changed during build; refusing to overwrite another release.');
}

function requireRollbackRows(rows) {
  if (!Array.isArray(rows) || rows.length !== EXPECTED_MACHINES.length ||
      new Set(rows.map((row) => row?.id)).size !== EXPECTED_MACHINES.length ||
      !rows.every((row) => EXPECTED_MACHINES.includes(row?.id) && IMAGE.test(row?.image ?? ''))) {
    fail('Rollback snapshot has invalid machine identities or images.');
  }
}

export function rollbackImage(before, currentImage) {
  requireRollbackRows(before);
  if (!IMAGE.test(currentImage ?? '')) fail('Failed release image is not immutable.');
  const images = [...new Set(before.map((row) => row.image))];
  if (images.length !== 1) fail('Cannot establish an immutable rollback image.');
  if (currentImage === images[0]) fail('Rollback image matches the failed release; refusing to redeploy it.');
  return images[0];
}

// `expected` is the assistant setting the failed release's manifest declares.
// Without it, the release is assumed not to have changed the write switch.
export function planRollback(before, current, candidateImage, expected) {
  const image = rollbackImage(before, candidateImage);
  requireRollbackRows(current);
  if (current.every((row) => row.image === image)) {
    requireStable(before, current);
    return { image, needed: false };
  }
  if (!current.every((row) => row.image === candidateImage)) {
    fail('Production no longer has the failed release on every machine; refusing an ambiguous rollback.');
  }
  // Rollback restores the previous assistant write switch explicitly (see
  // rollbackDeployArgs). Any other drift cannot be restored from the manifest.
  const writes = rollbackAssistantWrites(before);
  const target = expected ?? { reads: true, writes };
  if (target?.reads !== true || typeof target.writes !== 'boolean') fail('Rollback needs the release manifest assistant setting.');
  // The failed release may only have moved writes to the manifest value, the same on every machine.
  if (!current.every((row) => row.assistant?.reads === true && row.assistant?.writes === target.writes)) {
    fail('Production changed during build; refusing to overwrite another release.');
  }
  // Only the immutable image and the authorized write switch may differ from the pre-rollout snapshot.
  requireStable(before, current.map((row) => ({ ...row, image, assistant: { ...row.assistant, writes } })));
  return { image, needed: true };
}

// The previous snapshot must have reads on and one write setting on every
// machine; that exact write setting is what a rollback puts back.
export function rollbackAssistantWrites(before) {
  if (!Array.isArray(before) || !before.length || !before.every((row) => row?.assistant?.reads === true &&
      typeof row.assistant.writes === 'boolean' && row.assistant.writes === before[0].assistant.writes)) {
    fail('Previous assistant settings differ from the rollback manifest; manual reconciliation required.');
  }
  return before[0].assistant.writes;
}

// The manifest declares the assistant switches every release must end with.
export function manifestAssistant(text) {
  const env = String(text ?? '').split(/^\[env\]$/m)[1]?.split(/^\[/m)[0] ?? '';
  const value = (name) => env.match(new RegExp(`^\\s*${name} = "(true|false)"$`, 'm'))?.[1];
  const reads = value('CAMPUS_ASSISTANT_ENABLED') === 'true' && value('CAMPUS_ASSISTANT_V2_ENABLED') === 'true';
  const writes = value('CAMPUS_ASSISTANT_V2_WRITES_ENABLED');
  if (!reads || !writes) fail('The Web manifest must declare the assistant and its write switch.');
  return { reads, writes: writes === 'true' };
}

export function requireManifestAssistant(rows, expected) {
  if (!Array.isArray(rows) || !rows.length || !rows.every((row) => row?.assistant?.reads === expected.reads &&
      row.assistant.writes === expected.writes)) {
    fail('Every Web machine must have the assistant settings declared in the manifest.');
  }
}

export function rollbackDeployArgs(image, writes) {
  if (!IMAGE.test(image)) fail('Cannot establish an immutable rollback image.');
  if (typeof writes !== 'boolean') fail('Rollback needs the previous assistant write setting.');
  return ['deploy', '--app', APP, '--config', 'deploy/web/fly.nuni.toml', '--image', image,
    '--env', `CAMPUS_ASSISTANT_V2_WRITES_ENABLED=${writes}`,
    '--strategy', 'rolling', '--update-only', '--ha=false', '--yes'];
}

export function requireRolledBack(rows, image) {
  requireRollbackRows(rows);
  if (!IMAGE.test(image) || !rows.every((row) => row.image === image)) {
    fail('Rollback did not restore the previous image on every Web machine.');
  }
}

export async function getJson(url, { fetcher = fetch, headers = {}, query } = {}) {
  const response = await fetcher(url, { method: query ? 'POST' : 'GET', cache: 'no-store',
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000),
    headers: { Accept: 'application/json', ...headers, ...(query ? { 'Content-Type': 'application/json' } : {}) },
    ...(query ? { body: JSON.stringify(query) } : {}) });
  if (!response.headers.get('content-type')?.includes('application/json')) fail('Expected a JSON response.');
  return { status: response.status, body: await response.json() };
}

// Without a session the live V2 route must challenge for sign-in, not return
// disabled (404), expose readiness (200), or answer an anonymous request.
export async function inspectAssistantEntry(origin, fetcher = fetch) {
  try {
    const { status, body } = await getJson(`${origin}/api/nuni/assistant/capability`, { fetcher });
    return status === 401 && body?.error === 'SIGN_IN_REQUIRED';
  } catch {
    return false;
  }
}

export async function inspectPublic(expected, fetcher = fetch, profile = 'live-tdx') {
  validateProfile(profile);
  if (!SHA.test(expected ?? '')) fail('A full expected revision is required.');
  const health = await getJson(`${ORIGIN}/health/ready`, { fetcher });
  const webReady = health.status === 200 && health.body?.service === 'campus-one-web' &&
    health.body.status === 'ready' && health.body.legacy === 'ready' && health.body.revision === expected;
  const pages = [];
  for (const path of PUBLIC_RELEASE_PAGES) {
    const response = await fetcher(`${ORIGIN}${path}`, { cache: 'no-store', redirect: 'error',
      credentials: 'omit', signal: AbortSignal.timeout(15000) });
    const html = await response.text();
    pages.push({ path, status: response.status, html: response.headers.get('content-type')?.includes('text/html') === true,
      newBusPage: path !== '/bus' || hasBusShell(html),
      geolocationAllowed: path !== '/bus' || /geolocation=\(self\)/.test(response.headers.get('permissions-policy') ?? '') });
  }
  let transit = { status: 'network-error', stationCount: 0 };
  try {
    const result = await getJson(`${ORIGIN}/api/transit`, { fetcher, query: { action: 'campus', schoolId: 'pu' } });
    const body = result.body;
    if (result.status === 200 && body?.status === 'ready' && body.kind === 'stops' && Array.isArray(body.stops)) {
      transit = { status: body.stops.length ? 'stations-received' : 'no-stations', stationCount: body.stops.length };
    } else {
      const known = ['not-configured', 'invalid-query', 'rate-limited', 'upstream', 'network'];
      transit.status = body?.status === 'unavailable' && known.includes(body.reason) ? body.reason : 'invalid-response';
    }
  } catch { /* Preserve web outcome separately from a provider outage. */ }
  const assistantSignInRequired = await inspectAssistantEntry(ORIGIN, fetcher);
  return { assistantSignInRequired, checkedAt: new Date().toISOString(), profile, origin: ORIGIN, expectedRevision: expected,
    revision: SHA.test(health.body?.revision ?? '') ? health.body.revision : null,
    webDeployed: webReady && assistantSignInRequired && pages.every((page) => page.status === 200 && page.html && page.geolocationAllowed && page.newBusPage),
    pages, transit, browserControlsVerified: false, liveArrivalsVerified: false };
}

export async function inspectLocalPages(origin, fetcher = fetch, paths = PUBLIC_RELEASE_PAGES) {
  if (!/^https?:\/\/127\.0\.0\.1:\d+$/.test(origin ?? '')) fail('Local smoke origin must be loopback.');
  for (const path of paths) {
    const response = await fetcher(`${origin}${path}`, { cache: 'no-store', redirect: 'error',
      credentials: 'omit', signal: AbortSignal.timeout(15000) });
    const html = await response.text();
    const isHtml = response.headers.get('content-type')?.includes('text/html') === true;
    if (response.status !== 200 || !isHtml) fail(`Local page ${path} is not ready.`);
    if (path === '/bus' && !hasBusShell(html)) fail('Local bus page is not the current shell.');
  }
}

// Classify every CI job; production requires full successful main push CI.
// Firebase deployment is a separate dispatch-only job.
export const WEB_RELEASE_CI_JOBS = Object.freeze([
  'Security Gates',
  'Lint & Type Check',
  'Web Tests shard 1/4',
  'Web Tests shard 2/4',
  'Web Tests shard 3/4',
  'Web Tests shard 4/4',
  'Web Tests',
  'Assistant Integration Tests',
  'Functions Tests',
  'Firestore Rules Tests',
  'Build Web',
]);
export const NON_WEB_CI_JOBS = Object.freeze(['Mobile Tests', 'Build Mobile', 'CI Summary', 'Deploy Firebase backend']);
export const FULL_RELEASE_CI_JOBS = Object.freeze([
  ...WEB_RELEASE_CI_JOBS,
  ...NON_WEB_CI_JOBS.filter((name) => name !== 'Deploy Firebase backend'),
]);

export function latestPushRun(body, expected) {
  return Array.isArray(body?.workflow_runs) ? body.workflow_runs
    .filter((run) => run.head_sha === expected && run.event === 'push' && run.head_branch === 'main')
    .sort((a, b) => b.id - a.id)[0] ?? null : null;
}

export function requireWebJobs(body, required = WEB_RELEASE_CI_JOBS) {
  const jobs = Array.isArray(body?.jobs) ? body.jobs : null;
  if (!jobs || !Number.isSafeInteger(body.total_count) || body.total_count < 0 || body.total_count !== jobs.length) {
    fail('Could not read every job of the latest CI run for this main revision.');
  }
  const missing = required.filter((name) => {
    const matches = jobs.filter((job) => job?.name === name);
    return matches.length !== 1 || matches[0].status !== 'completed' || matches[0].conclusion !== 'success';
  });
  if (missing.length) fail(`Web release CI jobs have not passed for this main revision: ${missing.join(', ')}.`);
  return required.length;
}

export async function requireMainAndCi(env, request = getJson) {
  const expected = validateTarget(env);
  if (!env.GH_TOKEN) fail('GitHub read token missing.');
  const headers = { Authorization: `Bearer ${env.GH_TOKEN}`, 'X-GitHub-Api-Version': '2022-11-28' };
  const base = `https://api.github.com/repos/${REPOSITORY}`;
  const verifyMain = async () => {
    const main = await request(`${base}/branches/main`, { headers });
    if (main.status !== 200 || main.body?.commit?.sha !== expected) fail('The main branch advanced; rerun against the new revision after its CI passes.');
  };
  const verifyRun = async (workflow, label) => {
    const runs = await request(`${base}/actions/workflows/${workflow}/runs?head_sha=${expected}&event=push&per_page=100`, { headers });
    const latest = runs.status === 200 ? latestPushRun(runs.body, expected) : null;
    if (!latest || !Number.isSafeInteger(latest.id) || !Number.isSafeInteger(latest.run_attempt) || latest.run_attempt < 1) {
      fail(`No identifiable push ${label} attempt exists for this exact main revision.`);
    }
    if (latest.status !== 'completed' || latest.conclusion !== 'success') {
      fail(`The latest main push ${label} workflow must be completed successfully before Web release.`);
    }
    return latest;
  };
  const workflows = [
    { file: 'ci.yml', label: 'CI', required: FULL_RELEASE_CI_JOBS },
    { file: 'codeql.yml', label: 'CodeQL', required: ['Analyze (javascript-typescript)'] },
  ];
  await verifyMain();
  const evidence = [];
  for (const workflow of workflows) {
    const latest = await verifyRun(workflow.file, workflow.label);
    const jobs = await request(`${base}/actions/runs/${latest.id}/jobs?filter=latest&per_page=100`, { headers });
    if (jobs.status !== 200) fail(`Could not read every job of the latest ${workflow.label} run for this main revision.`);
    const count = requireWebJobs(jobs.body, workflow.required);
    evidence.push({ ...workflow, latest, count });
  }
  // A rerun may replace either attempt during evidence retrieval. Never mix attempts.
  for (const { file, label, latest } of evidence) {
    const confirmed = await verifyRun(file, label);
    if (confirmed.id !== latest.id || confirmed.run_attempt !== latest.run_attempt) {
      fail(`The latest main push ${label} attempt changed during release validation.`);
    }
  }
  await verifyMain();
  for (const { label, latest, count } of evidence) {
    console.log(`Verified full main push ${label} run ${latest.id} attempt ${latest.run_attempt} and ${count} passing required jobs for ${expected}.`);
  }
}

async function main() {
  const [command, input, output] = process.argv.slice(2);
  const env = process.env;
  await mkdir('release-evidence', { recursive: true });
  if (command === 'gate') return requireMainAndCi(env);
  if (command === 'firebase') {
    // Firebase's documented public SDK config, not a service-account or refresh token.
    const response = await getJson('https://campus-one-tw.web.app/__/firebase/init.json');
    if (response.status !== 200) fail('Approved Firebase Hosting SDK configuration is unavailable.');
    const values = validateFirebase(response.body);
    if (!env.GITHUB_ENV) fail('GitHub environment file unavailable.');
    await appendFile(env.GITHUB_ENV, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''));
    console.log('Validated all six public Firebase browser settings for campus-one-tw; values not logged.');
    return;
  }
  if (command === 'snapshot') {
    const rows = summarizeMachines(await json(input));
    await save(output, rows);
    return;
  }
  if (command === 'stable') return requireStable(await json(input), await json(output));
  if (command === 'assistant') {
    requireManifestAssistant(await json(input), manifestAssistant(await readFile('deploy/web/fly.nuni.toml', 'utf8')));
    console.log('Every Web machine has the assistant settings declared in the manifest.');
    return;
  }
  if (command === 'smoke') {
    await inspectLocalPages(input);
    if (!await inspectAssistantEntry(input)) fail('Local assistant route did not require sign-in.');
    console.log('Verified local release pages and assistant sign-in boundary on loopback.');
    return;
  }
  if (command === 'verify') {
    const report = await inspectPublic(env.EXPECTED_RELEASE_SHA, fetch, validateProfile(env.TRANSIT_RELEASE_PROFILE));
    await save('release-evidence/public-check.json', report);
    if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,
      `## Campus One Web release\n\nExpected: ${report.expectedRevision}\n\nObserved: ${report.revision ?? 'unknown'}\n\nTransit release profile: ${report.profile}\n\nWeb deployment verified: ${report.webDeployed}\n\nAssistant sign-in boundary: ${report.assistantSignInRequired}\n\nTransit station query: ${report.transit.status}\n\nLive arrivals and device geolocation require separate verification.\n`);
    if (!report.webDeployed) fail('Public Web verification did not pass. Inspect the evidence before any rollback.');
    return;
  }
  if (command === 'rollback') {
    const before = await json(input);
    if (!env.FLY_API_TOKEN) fail('fly-deploy-credential-missing');
    const listMachines = () => {
      let listed;
      try {
        listed = execFileSync('flyctl', ['machine', 'list', '--app', APP, '--json'],
          { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch { fail('web-release-rollback-machine-read-failed'); }
      return summarizeMachines(JSON.parse(listed));
    };
    // Refuse to overwrite a different deployment or an ambiguous partial rollout.
    const current = listMachines();
    await save('release-evidence/rollback-before.json', current);
    const expected = manifestAssistant(await readFile('deploy/web/fly.nuni.toml', 'utf8'));
    const { image, needed } = planRollback(before, current, env.RELEASE_IMAGE, expected);
    if (needed) {
      try {
        execFileSync('flyctl', rollbackDeployArgs(image, rollbackAssistantWrites(before)), { timeout: 600_000, stdio: 'inherit' });
      } catch { fail('web-release-rollback-failed'); }
    }
    const rows = listMachines();
    requireRolledBack(rows, image);
    requireStable(before, rows);
    await save('release-evidence/rollback.json', { restoredImage: image, alreadyRestored: !needed, machines: rows });
    console.log(needed ? 'Restored the previous Web image on every existing machine.' :
      'Previous Web image already present on every existing machine; no deploy performed.');
    return;
  }
  fail('Unknown release check command.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((error) => {
  // Our deliberate guard errors contain no secret/provider response contents.
  console.error(error instanceof Error && !['TypeError', 'SyntaxError'].includes(error.name)
    ? error.message : 'Release check failed; inspect the step and retry.');
  process.exitCode = 1;
});
