import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const fixture = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(fixture, '../..');
const output = path.resolve(process.env.TRONCLASS_BROWSER_OUTPUT || path.join(root, 'tmp/tronclass-native-browser'));
const dist = path.join(output, 'dist');
await mkdir(dist, { recursive: true });
const adapter = path.join(fixture, 'adapters.tsx');
const bundle = await build({
  absWorkingDir: root,
  entryPoints: [path.join(fixture, 'entry.tsx')],
  outdir: dist,
  bundle: true,
  metafile: true,
  platform: 'browser',
  format: 'esm',
  jsx: 'automatic',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: {
    '@/components/SiteShell': adapter,
    '@/components/AppHeader': adapter,
    '@/components/AuthGuard': adapter,
    '@/features/nuni/Session': adapter,
    'next/link': adapter,
    'next/navigation': adapter,
    '@': path.join(root, 'apps/web/src'),
    '@campus/shared': path.join(root, 'packages/shared'),
  },
  loader: { '.module.css': 'local-css', '.png': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
});
await writeFile(path.join(dist, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>校方課程介面驗收</title><link rel="stylesheet" href="/entry.css"></head>
<body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>`);
const sourcePaths = [...new Set([
  ...Object.keys(bundle.metafile.inputs).filter(name => !name.includes('node_modules/')),
  'scripts/tronclass-native-browser/build.mjs', 'scripts/tronclass-native-browser/run.py',
  'package.json', 'apps/web/package.json', 'pnpm-lock.yaml',
])].sort();
const sourceFiles = {};
for (const name of sourcePaths) sourceFiles[name] = createHash('sha256').update(await readFile(path.resolve(root, name))).digest('hex');
const metadata = {
  sourceHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  sourceDigest: createHash('sha256').update(JSON.stringify(sourceFiles)).digest('hex'),
  sourceFiles,
  generatedAt: new Date().toISOString(),
  browserValidated: false,
};
await writeFile(path.join(output, 'build.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify({ output, sourceHead: metadata.sourceHead, sourceDigest: metadata.sourceDigest }));
