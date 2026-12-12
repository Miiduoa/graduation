import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/unified-coursework');
const boundary = path.join(directory, 'boundaries.tsx');
await mkdir(output, { recursive: true });
const result = await build({
  absWorkingDir: root, entryPoints: [path.join(directory, 'fixture.tsx')], outdir: output,
  bundle: true, metafile: true, minify: true, platform: 'browser', format: 'esm', jsx: 'automatic', target: 'es2022',
  tsconfig: path.join(root, 'apps/web/tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  alias: { 'next/link': boundary, 'next/navigation': boundary,
    '@': path.join(root, 'apps/web/src'), '@campus/shared': path.join(root, 'packages/shared') },
  plugins: [{ name: 'catalog-auth-navigation-and-chrome', setup(builder) {
    builder.onResolve({ filter: /(?:^|\/)(?:AuthGuard|SelectedSchoolProvider|AppHeader|AppFrame|SiteShell)$/ },
      ({ importer, path: specifier }) => importer === boundary &&
        specifier === '../../../apps/web/src/components/SelectedSchoolProvider'
        ? undefined : { path: boundary });
  } }],
  loader: { '.module.css': 'local-css', '.png': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
});
await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>共用課務跨頁驗收</title><link rel="stylesheet" href="/fixture.css"></head>
<body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`);
const paths = [...new Set([
  ...Object.keys(result.metafile.inputs).filter(name => !name.includes('node_modules/') &&
    !name.startsWith('(disabled):') && !name.startsWith('<')),
  'scripts/qa/unified-coursework/build.mjs', 'scripts/qa/unified-coursework/check.py',
  'package.json', 'apps/web/package.json', 'pnpm-lock.yaml',
])].sort();
const files = {};
for (const name of paths) files[name] = createHash('sha256').update(await readFile(path.resolve(root, name))).digest('hex');
const manifest = { sourceHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  sourceDigest: createHash('sha256').update(JSON.stringify(files)).digest('hex'), files,
  scope: 'Production HomePage, useTodaySnapshot, NuniSessionProvider, classroom, workload picker, calendar and TronClass workspace. Synthetic catalog, Firebase state, Next navigation, site chrome and local API responses. No production backend or real school account.' };
await writeFile(path.join(output, 'source-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ output, sourceDigest: manifest.sourceDigest, files: paths.length }));
