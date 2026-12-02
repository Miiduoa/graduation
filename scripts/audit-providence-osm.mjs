// Offline only. Run from any directory after pnpm install:
// node scripts/audit-providence-osm.mjs /path/to/saved-full.json > audit.json
// node scripts/audit-providence-osm.mjs --way-ids > providence-way-ids.txt
// The report is NOT a production snapshot or evidence of source authenticity.
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const MAX_BYTES = 2 * 1024 * 1024;
const root = fileURLToPath(new URL('../', import.meta.url));

export async function readSavedExport(filename) {
  // Opening a FIFO for reading can block before fstat gets a chance to reject it.
  // On platforms with O_NONBLOCK, open without waiting for a writer, then verify
  // the actual descriptor (not a racy path-level stat). Regular files are unchanged.
  const file = await open(filename, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) {
      throw new Error('Expected a regular JSON file of at most 2 MiB.');
    }
    // Bound the actual read too, in case the file grows after stat().
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > MAX_BYTES) throw new Error('JSON file exceeds 2 MiB.');
    const bytes = buffer.subarray(0, offset);
    return {
      payload: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } finally {
    await file.close();
  }
}

export function buildAuditReport(input, parser, candidateWayIds) {
  const footprints = parser(input.payload);
  const accepted = new Set(footprints.map((item) => item.sourceUrl));
  const missingWayIds = candidateWayIds.filter(
    (id) => !accepted.has(`https://www.openstreetmap.org/way/${id}`),
  );
  // Separate absent candidates from present but unaccepted candidates.
  // Presence does not establish that an object is valid or independently rejected:
  // a malformed snapshot can cause the shared validator to reject every way.
  const observed = new Set();
  if (Array.isArray(input.payload?.elements)) {
    for (const item of input.payload.elements) {
      if (item?.type === 'way' && Number.isSafeInteger(item.id)) observed.add(item.id);
    }
  }
  const absentWayIds = missingWayIds.filter((id) => !observed.has(id));
  const presentUnacceptedWayIds = missingWayIds.filter((id) => observed.has(id));
  return {
    schoolId: 'pu',
    purpose: 'offline-candidate-audit',
    inputSha256: input.sha256,
    sourceAuthenticated: false,
    freshnessVerified: false,
    attribution: '© OpenStreetMap contributors',
    licenseUrl: 'https://www.openstreetmap.org/copyright',
    candidateWayCount: candidateWayIds.length,
    acceptedCount: footprints.length,
    missingWayIds,
    absentWayIds,
    presentUnacceptedWayIds,
    footprints,
    limitations: [
      'Local file provenance and freshness require independent verification.',
      'Missing candidates do not imply missing buildings.',
      'Present unaccepted candidates may reflect a snapshot-wide rejection; no individual rejection reason is inferred.',
      'OSM-tag heights are not site measurements; illustrative heights are not real.',
      'Outlines do not verify entrances, indoor floors or walking access.',
    ],
  };
}

export function formatOsmiumWayIds(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 128 ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
    throw new Error('Invalid Providence OSM way whitelist.');
  }
  return ids.map((id) => `w${id}\n`).join('');
}

async function loadValidator() {

  // Reuse the actual application validator, not a second geometry implementation.
  // esbuild is already a root devDependency; this bundles locally without network access.
  const { build } = await import('esbuild');
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['apps/web/src/app/map/providenceFootprints.ts'],
    alias: { '@campus/shared/src/providenceCampus': resolve(root, 'packages/shared/src/providenceCampus.ts') },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64');
  return import(moduleUrl);
}

async function main(args) {
  if (args.length !== 1) throw new Error('Usage: node scripts/audit-providence-osm.mjs <saved-full.json | --way-ids>');
  if (args[0] === '--way-ids') {
    const { PROVIDENCE_OSM_BUILDING_WAY_IDS } = await loadValidator();
    process.stdout.write(formatOsmiumWayIds(PROVIDENCE_OSM_BUILDING_WAY_IDS));
    return;
  }
  const input = await readSavedExport(args[0]);
  const { parseProvidenceOsmFullWayExport, PROVIDENCE_OSM_BUILDING_WAY_IDS } = await loadValidator();
  const report = buildAuditReport(input, parseProvidenceOsmFullWayExport, PROVIDENCE_OSM_BUILDING_WAY_IDS);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.acceptedCount) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : 'Offline audit failed.');
    process.exitCode = 1;
  });
}
