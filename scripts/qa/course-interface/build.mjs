import { build, version as esbuildVersion } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/ui-workflow-clarity/course-proof');
await mkdir(path.join(output, 'icons'), { recursive: true });
const replacements = new Set();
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
  loader: { '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
  plugins: [{
    name: 'course-proof-data-boundaries',
    setup(builder) {
      builder.onResolve({
        filter: /^(?:next\/(?:link|navigation)|.*\/(?:AuthGuard|SelectedSchoolProvider|Session|privateMessages|campusIntentClient|usePersonalTodayRecords|firebase|courseWork))$/,
      }, (args) => {
        replacements.add(args.path);
        return { path: path.join(directory, 'boundaries.tsx') };
      });
    },
  }],
});

await copyFile(path.join(root, 'apps/web/public/icons/mark.svg'), path.join(output, 'icons/mark.svg'));
await writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>課程介面驗收｜合成資料</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');

const sourceFiles = [...new Set([
  ...Object.keys(result.metafile.inputs).filter((file) =>
    !file.includes('node_modules/') && !file.startsWith('<') && !file.startsWith('(disabled):')),
  'scripts/qa/course-interface/build.mjs',
  'scripts/qa/course-interface/check.py',
  'scripts/qa/course-interface/README.md',
  'apps/web/public/icons/mark.svg',
  'package.json',
  'apps/web/package.json',
  'pnpm-lock.yaml',
])].sort();
const files = await Promise.all(sourceFiles.map(async (file) => ({
  path: file,
  sha256: createHash('sha256').update(await readFile(path.resolve(root, file))).digest('hex'),
})));
const bundles = await Promise.all(['fixture.js', 'fixture.css', 'index.html', 'icons/mark.svg'].map(async (file) => ({
  path: file,
  sha256: createHash('sha256').update(await readFile(path.join(output, file))).digest('hex'),
})));
await writeFile(path.join(output, 'source-sha256.json'), JSON.stringify({
  gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  synthetic: true,
  runtime: { node: process.version, esbuild: esbuildVersion },
  replacements: [...replacements].sort(),
  files,
  bundles,
  scope: 'Actual CoursePage, SiteShell, AppFrame and CSS; explicit synthetic auth, school, course and network boundaries. No production API writes.',
}, null, 2));
console.log(`Built actual CoursePage fixture; ${files.length} source hashes, ${bundles.length} output hashes, ${replacements.size} explicit boundaries.`);
