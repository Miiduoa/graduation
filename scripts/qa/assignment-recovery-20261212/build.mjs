import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/assignment-recovery-20261212');
await mkdir(output, { recursive: true });
const modules = {
  session: `export const useNuniSession=()=>window.__recoveryQA.auth(); export const useOptionalNuniSession=useNuniSession; export const browserRequest=(...args)=>window.__recoveryQA.courseRequest(...args); export const browserUpload=(...args)=>window.__recoveryQA.upload(...args);`,
  school: `export const useOptionalSelectedSchool=()=>({selectedSchoolId:window.__recoveryQA.schoolId,loading:false,requestedUnavailable:false});`,
  link: `import {createElement} from 'react'; export default function Link({children,prefetch,replace,scroll,...props}){return createElement('a',props,children)}`,
  navigation: `export const useSearchParams=()=>new URLSearchParams(location.search); export const usePathname=()=>location.pathname; export const useRouter=()=>({push:href=>location.assign(href),replace:href=>location.replace(href)});`,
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
  tsconfig: path.join(root, 'apps/web/tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  loader: { '.woff2': 'dataurl', '.png': 'dataurl' },
  plugins: [
    {
      name: 'recovery-fixture-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^(?:\.\/Session|@\/features\/nuni\/Session)$/ }, () => ({
          path: 'session',
          namespace: 'fixture',
        }));
        builder.onResolve({ filter: /^@\/components\/SelectedSchoolProvider$/ }, () => ({
          path: 'school',
          namespace: 'fixture',
        }));
        builder.onResolve({ filter: /^next\/link$/ }, () => ({
          path: 'link',
          namespace: 'fixture',
        }));
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
          path: 'navigation',
          namespace: 'fixture',
        }));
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
  `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>原作業核對驗收</title><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;font-family:"Noto Sans CJK TC",system-ui,sans-serif}main{max-width:960px;margin:auto;padding:20px}.fixture-controls{padding:12px;display:flex;gap:8px;flex-wrap:wrap;background:#fff5cf;color:#3b331a}.fixture-controls button{min-height:44px;background:white;color:#3b331a;border:1px solid #756d54}h1{font-size:1.25rem;line-height:1.5}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`,
);
const files = [
  ...new Set([
    ...Object.keys(result.metafile.inputs).filter(
      (name) =>
        !name.startsWith('fixture:') &&
        !name.startsWith('(disabled):') &&
        !name.startsWith('<') &&
        !name.includes('node_modules/'),
    ),
    'scripts/qa/assignment-recovery-20261212/build.mjs',
    'scripts/qa/assignment-recovery-20261212/check.py',
    'pnpm-lock.yaml',
  ]),
].sort();
const hashes = {};
for (const name of files)
  hashes[name] = createHash('sha256')
    .update(await readFile(path.join(root, name)))
    .digest('hex');
const sourceDigest = createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
await writeFile(
  path.join(output, 'source-manifest.json'),
  JSON.stringify({ sourceDigest, files: hashes }, null, 2) + '\n',
);
console.log(JSON.stringify({ output, sourceDigest, files: files.length }));
