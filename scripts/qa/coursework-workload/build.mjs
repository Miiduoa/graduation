import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/coursework-workload');
await mkdir(output, { recursive: true });
const modules = {
  session: 'export const useNuniSession = () => ({session:null});',
  imports: 'export const usePersonalImportScope = () => ({scope:null,loading:false});',
  link: `import {createElement} from 'react'; export default function Link({children,prefetch,replace,scroll,...props}){return createElement('a',props,children)}`,
};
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
  loader: { '.png': 'dataurl', '.woff2': 'dataurl' },
  tsconfig: path.join(root, 'apps/web/tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  plugins: [{ name: 'workload-fixture-boundaries', setup(builder) {
    builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'fixture' }));
    builder.onResolve({ filter: /^@\/lib\/usePersonalImports$/ }, () => ({ path: 'imports', namespace: 'fixture' }));
    builder.onResolve({ filter: /^\.\/Session$/ }, ({ importer }) => importer.endsWith('/features/nuni/StudyWorkloadPlanner.tsx')
      ? { path: 'session', namespace: 'fixture' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({
      contents: modules[name], loader: 'js', resolveDir: root,
    }));
  } }],
});
await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>課業安排接續驗收</title><link rel="stylesheet" href="fixture.css">
<style>body{margin:0;font-family:system-ui,sans-serif}main{max-width:1040px;margin:auto;padding:16px}.fixture-controls{padding:12px;background:#fff5cf;color:#3b331a;display:flex;gap:8px;flex-wrap:wrap;align-items:center}.fixture-controls button{min-height:44px;background:#fff;color:#3b331a;border:1px solid #756d54}button:focus-visible{outline:3px solid #1d4ed8;outline-offset:2px}</style>
</head><body><div id="root"></div><script type="module" src="fixture.js"></script></body></html>`);
const files = [...new Set([
  ...Object.keys(result.metafile.inputs).filter(name => !name.startsWith('fixture:') &&
    !name.startsWith('(disabled):') && !name.startsWith('<') && !name.includes('node_modules/')),
  'scripts/qa/coursework-workload/build.mjs', 'scripts/qa/coursework-workload/check.py', 'pnpm-lock.yaml',
])].sort();
const hashes = {};
for (const name of files) hashes[name] = createHash('sha256').update(await readFile(path.resolve(root, name))).digest('hex');
const sourceDigest = createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
await writeFile(path.join(output, 'source-manifest.json'), JSON.stringify({ sourceDigest, files: hashes }, null, 2) + '\n');
console.log(JSON.stringify({ output, sourceDigest, files: files.length }));
