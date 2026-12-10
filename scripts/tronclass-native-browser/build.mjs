import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const fixture = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(fixture, '../..');
const journey = process.env.TRONCLASS_BROWSER_JOURNEY === '1';
const output = path.resolve(process.env.TRONCLASS_BROWSER_OUTPUT || path.join(root,
  journey ? 'tmp/tronclass-coursework-browser' : 'tmp/tronclass-native-browser'));
const dist = path.join(output, 'dist');
await mkdir(dist, { recursive: true });
const adapter = path.join(fixture, journey ? 'journey-adapters.tsx' : 'adapters.tsx');
const bundle = await build({
  absWorkingDir: root,
  entryPoints: { entry: path.join(fixture, journey ? 'journey-entry.tsx' : 'entry.tsx') },
  outdir: dist,
  bundle: true,
  metafile: true,
  platform: 'browser',
  format: 'esm',
  jsx: 'automatic',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  alias: {
    '@/components/SiteShell': adapter,
    '@/components/AppHeader': adapter,
    '@/components/AuthGuard': adapter,
    ...(!journey ? { '@/features/nuni/Session': adapter } : {}),
    'next/link': adapter,
    'next/navigation': adapter,
    '@': path.join(root, 'apps/web/src'),
    '@campus/shared': path.join(root, 'packages/shared'),
  },
  plugins: journey ? [{
    name: 'journey-provider-and-shell-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /(?:^|\/)(?:AuthGuard|SelectedSchoolProvider|AppHeader|AppFrame|SiteShell)$/ },
        () => ({ path: adapter }));
    },
  }] : [],
  loader: { '.module.css': 'local-css', '.png': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
});
await writeFile(path.join(dist, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>校方課程介面驗收</title><link rel="stylesheet" href="/entry.css"></head>
<body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>`);
const sourcePaths = [...new Set([
  ...Object.keys(bundle.metafile.inputs).filter(name => !name.includes('node_modules/') && !name.startsWith('(disabled):') && !name.startsWith('<')),
  'scripts/tronclass-native-browser/build.mjs', 'scripts/tronclass-native-browser/run.py',
  'scripts/tronclass-native-browser/README.md',
  ...(journey ? ['scripts/tronclass-native-browser/journey.py'] : []),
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
  scope: journey
    ? 'Production HomePage, useTodaySnapshot, NuniSessionProvider/HTTP transport, UnifiedWorkspaceList, native course workspace and calendar. Synthetic school catalog, Firebase sign-in state, Next navigation and site chrome. Local synthetic API responses only; not Next router or backend verification.'
    : 'Production native school course workspace; synthetic session, Next navigation, site chrome and local API responses.',
};
await writeFile(path.join(output, 'build.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify({ output, sourceHead: metadata.sourceHead, sourceDigest: metadata.sourceDigest }));
