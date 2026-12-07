import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/assistant-plan-revision');
await mkdir(output, { recursive: true });
const modules = {
  session: `import {useSyncExternalStore} from 'react'; const subscribe=callback=>{window.addEventListener('qa-account',callback);return()=>window.removeEventListener('qa-account',callback)}; export function useNuniSession(){const key=useSyncExternalStore(subscribe,()=>window.__agentQA.account+(window.__agentQA.operator?'|operator':''));const [account,operator]=key.split('|');return {loading:false,pendingLogout:false,error:null,session:{context:(account==='qa-agent'?'a':'b').repeat(43),platformAccountId:account,isPlatformOperator:operator==='operator'}};} export const useOptionalNuniSession=useNuniSession;`,
  campus: `import {useSyncExternalStore} from 'react'; const subscribe=callback=>{window.addEventListener('qa-school',callback);return()=>window.removeEventListener('qa-school',callback)}; export const useCampusBrowseContext=()=>({status:'ready',schoolId:useSyncExternalStore(subscribe,()=>window.__agentQA.school)});`,
  navigation: `
    import {useMemo,useSyncExternalStore} from 'react';
    const subscribe=callback=>{
      window.addEventListener('popstate',callback);
      return()=>window.removeEventListener('popstate',callback);
    };
    const readLocation=()=>window.location.href;
    const navigate=(method,href)=>{
      const target=new URL(href,window.location.href);
      if(target.origin!==window.location.origin)throw new Error('Fixture navigation must stay on its local origin');
      window.history[method](null,'',target.href);
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    const router={
      push:href=>navigate('pushState',href),
      replace:href=>navigate('replaceState',href),
      back:()=>window.history.back(),
      forward:()=>window.history.forward(),
      refresh:()=>window.location.reload(),
      prefetch:()=>{},
    };
    export const useRouter=()=>router;
    export function usePathname(){
      return new URL(useSyncExternalStore(subscribe,readLocation)).pathname;
    }
    export function useSearchParams(){
      const href=useSyncExternalStore(subscribe,readLocation);
      return useMemo(()=>new URLSearchParams(new URL(href).search),[href]);
    }
  `,
  link: `import {createElement} from 'react'; export const useLinkStatus=()=>({pending:false}); export default function Link({children,prefetch,replace,scroll,...props}){return createElement('a',props,children)}`,
  // 本校成員角色：測試帳號在兩個測試校園都是管理員（提供「校務與課務」情境），不連 Firebase。
  schoolRole: `export function useSchoolRoleState(uid,schoolId){return uid&&schoolId?{status:'ready',role:'admin',retry(){}}:{status:'ready',role:null,retry(){}};} export function useAppealReviewAssignmentState(){return {assigned:false,pending:false};}`,
  shell: `import {createElement} from 'react'; export function SiteShell({children,title}){return createElement('main',null,createElement('h1',null,title),children)}`,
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
  minify: true,
  jsx: 'automatic',
  loader: { '.png': 'file' },
  tsconfig: path.join(root, 'apps/web/tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  plugins: [{ name: 'fixed-assistant-boundaries', setup(builder) {
    const alias = (filter, name) => builder.onResolve({ filter }, () => ({ path: name, namespace: 'fixture' }));
    alias(/^@\/lib\/useCampusBrowseContext$/, 'campus');
    alias(/^@\/components\/SiteShell$/, 'shell');
    alias(/^next\/navigation$/, 'navigation');
    alias(/^next\/link$/, 'link');
    builder.onResolve({ filter: /^\.\/useSchoolRole$/ }, ({ importer }) => importer.endsWith('/lib/useAssistantWorkContexts.ts')
      ? { path: 'schoolRole', namespace: 'fixture' } : undefined);
    builder.onResolve({ filter: /^\.\/Session$/ }, ({ importer }) => importer.endsWith('/features/nuni/Assistant.tsx')
      ? { path: 'session', namespace: 'fixture' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({
      contents: modules[name], loader: 'js', resolveDir: root,
    }));
  } }],
});
await writeFile(path.join(output, 'bundle-meta.json'), JSON.stringify(result.metafile, null, 2));
await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>助理修改預覽｜固定假資料瀏覽器驗證</title><link rel="stylesheet" href="fixture.css">
<style>body{margin:0;font-family:system-ui,sans-serif}main{padding:16px;max-width:1040px;margin:auto}.fixture-banner{padding:12px;background:#fff5cf;color:#3b331a;overflow-wrap:anywhere}.fixture-banner select{max-width:100%;min-height:44px}button:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #174ea6;outline-offset:2px}</style>
</head><body><div id="root"></div><script type="module" src="fixture.js"></script></body></html>`);
console.log(`Built actual Assistant with fixed API fixture: ${output}/index.html`);
