import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const report = JSON.parse(readFileSync(path.join(here, 'reports/web-contract.json'), 'utf8'));

test('web contract source fingerprints are path records with sha256-prefixed digests', () => {
  assert.equal(report.format, 'nuni-native-web-contract-audit-v1');
  assert.ok(Array.isArray(report.sourceInputs));
  assert.ok(report.sourceInputs.length > 0);
  const paths = new Set();
  for (const item of report.sourceInputs) {
    assert.deepEqual(Object.keys(item).sort(), ['digest', 'path']);
    assert.equal(typeof item.path, 'string');
    assert.match(item.path, /^(apps|packages|backend)\//);
    assert.match(item.digest, /^sha256:[a-f0-9]{64}$/);
    assert.equal(paths.has(item.path), false);
    paths.add(item.path);
  }
  assert.ok(paths.has('apps/web/src/features/social/api.ts'));
  assert.ok(paths.has('packages/shared/src/courseAccessClient.ts'));
  assert.ok(paths.has('packages/shared/src/courseAccess.ts'));
  assert.ok(paths.has('packages/shared/src/puAuth.ts'));
});
