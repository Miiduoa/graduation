import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'fixtures');
const provenance = JSON.parse(await readFile(path.join(fixture, 'provenance.json'), 'utf8'));
for (const [name, expected] of Object.entries(provenance.fixtureSha256)) {
  const actual = createHash('sha256').update(await readFile(path.join(fixture, name))).digest('hex');
  if (actual !== expected) throw new Error(`Pinned test fixture changed: ${name}`);
}
const outfile = path.join(here, `.compiled-${process.pid}.mjs`);
try {
  await build({
    entryPoints: [path.join(here, 'service.test.ts')], outfile, bundle: true,
    platform: 'node', format: 'esm', packages: 'external', sourcemap: 'inline',
    plugins: [{ name: 'pinned-upstream', setup(build) {
      build.onResolve({ filter: /\.\.\/domain-error$/ }, () => ({ path: path.join(fixture, 'domain-error.ts') }));
      build.onResolve({ filter: /\.\.\/food\/(food-utils|food-merchant-workspace-service)$/ }, ({ path: value }) => ({ path: path.join(fixture, `${value.split('/').at(-1)}.ts`) }));
      build.onResolve({ filter: /^@campus\/contracts$/ }, () => ({ path: 'unused-workspace-projections', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
        const notUsed = () => { throw new Error('Workspace display helpers are outside this service test'); };
        export const foodMerchantSourceLine = notUsed;
        export const humanizeFoodMerchantMode = notUsed;
        export const resolveFoodMerchantMode = notUsed;
      ` }));
    } }],
  });
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', outfile], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally {
  await unlink(outfile).catch(() => {});
}
