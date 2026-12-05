import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
if (process.argv.length !== 3) throw new Error('Provide one local output directory');
const output = path.resolve(process.argv[2]);
const webRequire = createRequire(path.join(root, 'apps/web/package.json'));
await mkdir(output, { recursive: true });
const replaced = new Set();
const result = await build({
  absWorkingDir: root,
  entryPoints: [path.join(directory, 'fixture.tsx')],
  outdir: output,
  bundle: true,
  metafile: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  tsconfig: path.join(root, 'apps/web/tsconfig.json'),
  alias: { '@campus/shared': path.join(root, 'packages/shared') },
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  loader: { '.png': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
  plugins: [{
    name: 'campus-login-fixture-boundaries',
    setup(builder) {
      // Resolve the actual Web React runtime to avoid duplicate React copies.
      builder.onResolve({ filter: /^(?:react|react-dom)(?:\/.*)?$/ }, args => ({
        path: webRequire.resolve(args.path),
      }));
      builder.onResolve({ filter: /^next\/link$/ }, args => {
        replaced.add(args.path);
        return { path: path.join(directory, 'link.tsx') };
      });
    },
  }],
});
const productInputs = Object.keys(result.metafile.inputs).filter(file =>
  !file.includes('node_modules/') && !file.startsWith('<') && !file.startsWith('(disabled):'));
for (const required of [
  'apps/web/src/app/auth/platform/campus/CampusAccountEntry.tsx',
  'apps/web/src/features/nuni/Session.tsx',
  'apps/web/src/lib/accountDestination.ts',
]) {
  if (!productInputs.includes(required)) throw new Error(`Missing actual product input: ${required}`);
}
if (JSON.stringify([...replaced]) !== '["next/link"]') throw new Error('Unexpected fixture boundaries');
const inputs = [...new Set([
  ...productInputs,
  ...['build.mjs', 'check.py', 'test_check.py', 'README.md'].map(file =>
    path.relative(root, path.join(directory, file))),
  'package.json', 'apps/web/package.json', 'apps/web/tsconfig.json', 'pnpm-lock.yaml',
])].sort();
const files = await Promise.all(inputs.map(async file => ({
  path: file,
  digest: `sha256:${createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')}`,
})));
const evidence = {
  gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  nodeVersion: process.version,
  kind: 'actual-components-synthetic-http',
  realSchoolRequests: false,
  substitutedProductImports: [...replaced],
  files,
  scope: 'Actual CampusAccountEntry, NuniSessionProvider, destination validation and product CSS. '
    + 'Loopback synthetic session/start/complete HTTP only; no real BFF, school authentication, '
    + 'production feature enablement or official student-card validation. One named late-response '
    + 'case deliberately delays fetch resolution and ignores its AbortSignal at the fixture boundary.',
};
await writeFile(path.join(output, 'source-sha256.json'), JSON.stringify(evidence, null, 2) + '\n');
await writeFile(path.join(output, 'bundle-meta.json'), JSON.stringify(result.metafile, null, 2) + '\n');
await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>校園登入隔離驗收</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div>
<script type="module" src="/fixture.js"></script></body></html>`);
process.stdout.write(`Built actual campus login components with ${files.length} source fingerprints.\n`);
