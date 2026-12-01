import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, truncate, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readSavedExport, buildAuditReport, formatOsmiumWayIds } from './audit-providence-osm.mjs';

async function withFile(bytes, run) {
  const dir = await mkdtemp(join(tmpdir(), 'pu-osm-audit-'));
  try {
    const filename = join(dir, 'input.json');
    await writeFile(filename, bytes);
    await run(filename);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('reads exact bytes and reports their digest', async () => {
  const bytes = Buffer.from('{"elements":[]}\n');
  await withFile(bytes, async (filename) => {
    const input = await readSavedExport(filename);
    assert.deepEqual(input.payload, { elements: [] });
    assert.equal(input.sha256, createHash('sha256').update(bytes).digest('hex'));
  });
});

test('rejects invalid JSON and invalid UTF-8', async () => {
  for (const bytes of ['{', Buffer.from([0xff])]) {
    await withFile(bytes, async (filename) => {
      await assert.rejects(readSavedExport(filename));
    });
  }
});

test('rejects oversized files before parsing', async () => {
  await withFile('', async (filename) => {
    await truncate(filename, 2 * 1024 * 1024 + 1);
    await assert.rejects(readSavedExport(filename), /2 MiB/);
  });
});

test('rejects a FIFO without waiting for a writer', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pu-osm-fifo-'));
  try {
    const filename = join(dir, 'input.fifo');
    execFileSync('mkfifo', [filename]);
    const cli = fileURLToPath(new URL('./audit-providence-osm.mjs', import.meta.url));
    // Run in a child so a regression cannot hang the test runner indefinitely.
    assert.throws(() => execFileSync(process.execPath, [cli, filename], {
      encoding: 'utf8', timeout: 3000, stdio: 'pipe',
    }), (error) => error.status === 1 && error.stdout === '' &&
      /Expected a regular JSON file/.test(error.stderr));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('reports missing candidates without asserting provenance or freshness', () => {
  const payload = { elements: [] };
  const footprint = { sourceUrl: 'https://www.openstreetmap.org/way/1', heightBasis: 'illustrative' };
  const report = buildAuditReport({ payload, sha256: 'digest' }, (input) => {
    assert.equal(input, payload);
    return [footprint];
  }, [1, 2]);
  assert.equal(report.acceptedCount, 1);
  assert.deepEqual(report.missingWayIds, [2]);
  assert.equal(report.sourceAuthenticated, false);
  assert.equal(report.freshnessVerified, false);
  assert.equal(report.attribution, '© OpenStreetMap contributors');
  assert.equal(report.purpose, 'offline-candidate-audit');
  assert.equal(report.footprints[0].heightBasis, 'illustrative');
  assert.equal('buildings' in report, false);
});

test('separates absent ways from present but unaccepted candidates', () => {
  const payload = { elements: [
    { type: 'way', id: 1 }, { type: 'node', id: 2 },
    { type: 'way', id: 3 }, { type: 'way', id: 999 },
    null, { type: 'way', id: '4' },
  ] };
  const input = { payload, sha256: 'synthetic' };
  const report = buildAuditReport(input, () => [
    { sourceUrl: 'https://www.openstreetmap.org/way/1' },
  ], [1, 2, 3, 4]);
  assert.deepEqual(report.missingWayIds, [2, 3, 4]);
  assert.deepEqual(report.absentWayIds, [2, 4]);
  assert.deepEqual(report.presentUnacceptedWayIds, [3]);
  const rejected = buildAuditReport(input, () => [], [1, 2, 3, 4]);
  assert.deepEqual(rejected.presentUnacceptedWayIds, [1, 3]);
  assert.deepEqual(buildAuditReport({ payload: null }, () => [], [1]).absentWayIds, [1]);
  assert.equal(report.sourceAuthenticated, false);
  assert.equal(report.freshnessVerified, false);
});

test('formats a bounded, unique way whitelist for osmium getid', () => {
  assert.equal(formatOsmiumWayIds([255784049, 255784268]), 'w255784049\nw255784268\n');
  for (const invalid of [[], [1, 1], [0], [-1], [1.5], ['1'], [NaN],
    [Number.MAX_SAFE_INTEGER + 1], Array.from({ length: 129 }, (_, i) => i + 1)]) {
    assert.throws(() => formatOsmiumWayIds(invalid), /whitelist/);
  }
});

test('CLI integration uses the real application validator on synthetic geometry', async () => {
  // Same synthetic ring as providenceFootprints.test.ts, not surveyed geometry.
  const nodes = [
    [120.58131, 24.22624], [120.58143, 24.22624],
    [120.58143, 24.22634], [120.58131, 24.22634],
  ].map(([lon, lat], i) => ({ type: 'node', id: i + 1, lon, lat }));
  const way = { type: 'way', id: 255784049, nodes: [1, 2, 3, 4, 1], tags: { building: 'yes' } };
  const cli = fileURLToPath(new URL('./audit-providence-osm.mjs', import.meta.url));
  const wayIds = execFileSync(process.execPath, [cli, '--way-ids'], { encoding: 'utf8' });
  assert.match(wayIds, /^(?:w[1-9][0-9]*\n)+$/);
  const candidateIds = wayIds.trimEnd().split('\n').map((line) => Number(line.slice(1)));
  assert.equal(candidateIds.length, new Set(candidateIds).size);
  assert.ok(candidateIds.includes(255784049));
  await withFile(JSON.stringify({ elements: [...nodes, way] }), async (filename) => {
    const report = JSON.parse(execFileSync(process.execPath, [cli, filename], { encoding: 'utf8' }));
    assert.equal(report.acceptedCount, 1);
    assert.equal(report.candidateWayCount, candidateIds.length);
    assert.deepEqual(report.missingWayIds, candidateIds.filter((id) => id !== 255784049));
    assert.equal(report.footprints[0].poiId, 'pu-library');
    assert.equal(report.footprints[0].heightBasis, 'illustrative');
    assert.equal(report.sourceAuthenticated, false);
    assert.equal(report.freshnessVerified, false);
    assert.equal(report.missingWayIds.includes(255784049), false);
    assert.deepEqual(report.absentWayIds, report.missingWayIds);
    assert.deepEqual(report.presentUnacceptedWayIds, []);
  });
  await withFile('{"elements":[]}', async (filename) => {
    assert.throws(() => execFileSync(process.execPath, [cli, filename], { encoding: 'utf8' }),
      (error) => error.status === 2 && JSON.parse(error.stdout).acceptedCount === 0);
  });
});
