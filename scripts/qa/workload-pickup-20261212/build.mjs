import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/workload-pickup-20261212');
await mkdir(output, { recursive: true });
const modules = {
  session: `export const useNuniSession = () => ({session:null}); export const useOptionalNuniSession = () => ({session:{platformAccountId:window.__workloadQA.accountId,context:window.__workloadQA.context,courseworkRevision:window.__workloadQA.loginRevision},loading:false,error:'',pendingLogout:false,refresh:async()=>{}});`,
  school: `export const useOptionalSelectedSchool = () => ({selectedSchoolId:window.__workloadQA.schoolId,loading:false,requestedUnavailable:false});`,
  imports: `export const usePersonalImportScope = () => ({scope:{owner:'platform:'+window.__workloadQA.accountId,schoolId:window.__workloadQA.schoolId},scopeKey:window.__workloadQA.accountId+':'+window.__workloadQA.schoolId,loading:false,canPrepareSchoolDraft:true});`,
  today: `export const usePersonalTodayRecords = () => ({context:{scope:{owner:'platform:'+window.__workloadQA.accountId,schoolId:window.__workloadQA.schoolId},loading:false,canPrepareSchoolDraft:true},imported:{records:window.__workloadQA.foodRecords,ready:true},manual:[],loaded:true,error:'',schoolId:window.__workloadQA.schoolId,retry:()=>window.__workloadQA.refreshFood()});`,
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
  plugins: [
    {
      name: 'workload-fixture-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^@\/lib\/usePersonalTodayRecords$/ }, () => ({
          path: 'today',
          namespace: 'fixture',
        }));
        builder.onResolve({ filter: /^next\/link$/ }, () => ({
          path: 'link',
          namespace: 'fixture',
        }));
        builder.onResolve({ filter: /^@\/lib\/usePersonalImports$/ }, () => ({
          path: 'imports',
          namespace: 'fixture',
        }));
        builder.onResolve({ filter: /^\.\/Session$/ }, ({ importer }) =>
          importer.endsWith('/features/nuni/StudyWorkloadPlanner.tsx')
            ? { path: 'session', namespace: 'fixture' }
            : undefined,
        );
        builder.onResolve({ filter: /^@\/features\/nuni\/Session$/ }, ({ importer }) =>
          importer.endsWith('/components/timetable/TronClassTimetable.tsx')
            ? { path: 'session', namespace: 'fixture' }
            : undefined,
        );
        builder.onResolve({ filter: /^@\/components\/SelectedSchoolProvider$/ }, ({ importer }) =>
          importer.endsWith('/components/timetable/TronClassTimetable.tsx')
            ? { path: 'school', namespace: 'fixture' }
            : undefined,
        );
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({
          contents: modules[name],
          loader: 'js',
          resolveDir: root,
        }));
      },
    },
  ],
});
await writeFile(
  path.join(output, 'index.html'),
  `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>課業安排接續驗收</title><link rel="stylesheet" href="fixture.css">
<style>body{margin:0;font-family:"Noto Sans CJK TC",system-ui,sans-serif}main{max-width:1200px;margin:auto;padding:20px}.fixture-controls{padding:12px;background:#fff5cf;color:#3b331a;display:flex;gap:8px;flex-wrap:wrap;align-items:center}.fixture-controls button{min-height:44px;background:#fff;color:#3b331a;border:1px solid #756d54}button:focus-visible{outline:3px solid #1d4ed8;outline-offset:2px}</style>
</head><body><div id="root"></div><script type="module" src="fixture.js"></script></body></html>`,
);
await cp(path.join(root, 'apps/web/public/design'), path.join(output, 'design'), {
  recursive: true,
});
const files = [
  ...new Set([
    ...Object.keys(result.metafile.inputs).filter(
      (name) =>
        !name.startsWith('fixture:') &&
        !name.startsWith('(disabled):') &&
        !name.startsWith('<') &&
        !name.includes('node_modules/'),
    ),
    'apps/web/public/design/workload/arrow.svg',
    'apps/web/public/design/services/services.svg',
    'scripts/qa/workload-pickup-20261212/build.mjs',
    'scripts/qa/workload-pickup-20261212/check.py',
    'pnpm-lock.yaml',
  ]),
].sort();
const hashes = {};
for (const name of files)
  hashes[name] = createHash('sha256')
    .update(await readFile(path.resolve(root, name)))
    .digest('hex');
const sourceDigest = createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
await writeFile(
  path.join(output, 'source-manifest.json'),
  JSON.stringify({ sourceDigest, files: hashes }, null, 2) + '\n',
);
console.log(JSON.stringify({ output, sourceDigest, files: files.length }));
