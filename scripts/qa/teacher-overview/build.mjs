import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/teacher-overview');
const boundary = path.join(directory, 'boundaries.tsx');
await mkdir(output, { recursive: true });
const replaced = new Set();
const result = await build({ absWorkingDir: root, entryPoints: [path.join(directory, 'fixture.tsx')], outdir: output,
  bundle: true, metafile: true, platform: 'browser', format: 'esm', target: 'es2022', jsx: 'automatic', minify: true,
  tsconfig: path.join(root, 'apps/web/tsconfig.json'), alias: { '@campus/shared': path.join(root, 'packages/shared') },
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  loader: { '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
  plugins: [{ name: 'teacher-infrastructure-boundaries', setup(builder) {
    builder.onResolve({ filter: /^(?:next\/link|firebase\/firestore|.*\/(?:firebase|AuthGuard|SiteShell|SelectedSchoolProvider|SchoolAccountRequired|SchoolScopePlaceholder))$/ }, args => {
      replaced.add(args.path); return { path: boundary };
    });
  } }],
});
const files = await Promise.all(Object.keys(result.metafile.inputs).filter(file => !file.includes('node_modules/') &&
  !file.startsWith('<') && !file.startsWith('(disabled):')).sort().map(async file => ({ path: file,
  sha256: createHash('sha256').update(await readFile(path.join(root, file))).digest('hex') })));
const regressionOnlyFiles = await Promise.all(['apps/web/src/app/teacher/appeals/page.tsx',
  'apps/web/src/app/teacher/appeals/page.test.tsx'].map(async file => ({ path: file,
  sha256: createHash('sha256').update(await readFile(path.join(root, file))).digest('hex') })));
await writeFile(path.join(output, 'source-sha256.json'), JSON.stringify({ synthetic: true, files,
  regressionOnlyFiles,
  replacedImportBoundaries: [...replaced].sort(),
  scope: 'Actual teacher page, overview reader, role watcher and scope hooks. Synthetic Firebase transport/auth and shared shell boundaries. No production data or writes.' }, null, 2));
await writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Teacher overview fixture</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
console.log(`Built teacher overview from ${files.length} source files.`);
