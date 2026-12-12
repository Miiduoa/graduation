import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/teacher-review');
const boundaries = {
  link: `import {createElement} from 'react'; export const useLinkStatus=()=>({pending:false});
    export default function Link({children,prefetch,replace,scroll,transitionTypes,...props}) {return createElement('a',props,children);}`,
  navigation: `export const useSearchParams=()=>new URLSearchParams(location.search);
    export const usePathname=()=>location.pathname;
    export const useRouter=()=>({push:href=>location.assign(href),replace:href=>location.replace(href)});`,
  shell: `import {createElement} from 'react'; export const SiteShell=({children})=>createElement('main',null,children);`,
  header: `export const AppHeader=()=>null;`,
  login: `import {createElement} from 'react'; export const LoginLink=({children,returnPath})=>createElement('a',{href:'/login?returnUrl='+encodeURIComponent(returnPath)},children);`,
  campus: `export const useCampusNavigationSearch=()=> 'campus=pu'; export const campusServiceHref=(href)=>href;`,
  session: `import {NuniError} from '@campus/shared/src/nuni';
    const auth={session:{platformAccountId:'pa_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',context:'qa-teacher'},loading:false,error:'',pendingLogout:false,refresh:async()=>{},logout:async()=>{}};
    export const useNuniSession=()=>auth; export const useOptionalNuniSession=useNuniSession;
    export async function browserRequest(path,context,input){
      if(input!==undefined) throw new Error('Fixture writes are disabled');
      const response=await fetch('/fixture-api/'+path);
      const body=await response.json();
      if(!response.ok)throw new NuniError(response.status,body.error);
      return body;
    }
    export async function browserUpload(){throw new Error('Fixture uploads are disabled');}`,
};
await mkdir(output, { recursive: true });
const result = await build({
  absWorkingDir: root,
  entryPoints: [path.join(directory, 'fixture.tsx')],
  outfile: path.join(output, 'preview.js'),
  bundle: true,
  metafile: true,
  platform: 'browser',
  format: 'esm',
  jsx: 'automatic',
  target: 'es2022',
  alias: {
    '@': path.join(root, 'apps/web/src'),
    '@campus/shared': path.join(root, 'packages/shared'),
  },
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  loader: {
    '.module.css': 'local-css',
    '.woff2': 'dataurl',
    '.woff': 'dataurl',
    '.png': 'dataurl',
    '.svg': 'dataurl',
  },
  plugins: [
    {
      name: 'isolated-teacher-boundaries',
      setup(builder) {
        const alias = (filter, name) =>
          builder.onResolve({ filter }, () => ({ path: name, namespace: 'fixture' }));
        alias(/^next\/link$/, 'link');
        alias(/^next\/navigation$/, 'navigation');
        alias(/^@\/components\/SiteShell$/, 'shell');
        alias(/^@\/components\/AppHeader$/, 'header');
        alias(/^@\/components\/LoginLink$/, 'login');
        alias(/^@\/lib\/campusNavigation$/, 'campus');
        alias(/^(\.\/Session|@\/features\/nuni\/Session)$/, 'session');
        builder.onLoad({ filter: /./, namespace: 'fixture' }, ({ path: name }) => ({
          contents: boundaries[name],
          loader: 'js',
          resolveDir: root,
        }));
      },
    },
  ],
});
const sourceFiles = {};
for (const filename of Object.keys(result.metafile.inputs).sort()) {
  if (
    filename.startsWith('fixture:') ||
    filename.startsWith('<') ||
    filename.startsWith('(disabled):') ||
    filename.includes('node_modules/')
  )
    continue;
  sourceFiles[filename] = createHash('sha256')
    .update(await readFile(path.join(root, filename)))
    .digest('hex');
}
await writeFile(
  path.join(output, 'build.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      scope:
        'Real teacher review, assignment and quiz components, styles and API parsers with synthetic session/API and isolated shell. No production backend.',
      sourceFiles,
    },
    null,
    2,
  ),
);
await writeFile(
  path.join(output, 'index.html'),
  `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>教師批閱驗收</title><link rel="stylesheet" href="/preview.css"><style>body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font-ui)}main{max-width:var(--page-width);padding:var(--page-padding-block) var(--page-padding-inline);margin:auto}main>h1{font-size:var(--page-title-size)}.fixture-banner{font-size:12px;text-align:center;line-height:1.6;padding:8px;color:var(--muted)}</style></head><body><div class="fixture-banner">教師批閱元件驗收 · 隔離測試資料</div><div id="root"></div><script type="module" src="/preview.js"></script></body></html>`,
);
console.log(
  `Built teacher review fixture; ${Object.keys(sourceFiles).length} repository source hashes recorded.`,
);
