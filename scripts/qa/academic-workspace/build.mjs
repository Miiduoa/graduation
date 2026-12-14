import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import console from 'node:console';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const baseline = process.argv.includes('--baseline');
const BASE_REF = 'fefe000a438f47af10456973fc4d0f219e2e00d7';
const artifactRoot = path.join(root, 'artifacts/academic-workspace');
const output = path.join(artifactRoot, baseline ? 'baseline' : 'after');
const gitHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const refIndex = process.argv.indexOf('--baseline-ref');
const sourceRevision = refIndex === -1 ? (baseline ? BASE_REF : gitHead) : process.argv[refIndex + 1];
if (refIndex !== -1 && (!baseline || !/^[a-f0-9]{40}$/.test(sourceRevision ?? ''))) {
  throw new Error('--baseline-ref requires --baseline and a full commit SHA');
}
const boundary = path.join(directory, 'boundaries.tsx');
const replaced = new Set();
const historicalSources = new Map();
await mkdir(output, { recursive: true });
// Capture files belong to this fixture; keep generated evidence out of the patch.
await writeFile(path.join(artifactRoot, '.gitignore'), '*\n');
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
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
  plugins: [{
    name: 'academic-data-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /^(?:next\/(?:link|navigation)|.*\/(?:AuthGuard|SelectedSchoolProvider|Session|SchoolLmsReadonlyProvider|TronClassConnectProvider|useTronClassCoursework|usePersonalTodayRecords))$/ }, args => {
        replaced.add(args.path);
        return { path: boundary };
      });
      if (baseline) builder.onLoad({ filter: /\.(?:tsx?|css)$/ }, args => {
        const relative = path.relative(root, args.path);
        if (!relative.startsWith('apps/web/src/') && !relative.startsWith('packages/shared/')) return;
        const contents = execFileSync('git', ['show', `${sourceRevision}:${relative}`], { cwd: root, encoding: 'utf8' });
        historicalSources.set(relative, contents);
        return {
          contents,
          loader: relative.endsWith('.module.css') ? 'local-css' : relative.endsWith('.css') ? 'css' : relative.endsWith('.tsx') ? 'tsx' : 'ts',
          resolveDir: path.dirname(args.path),
        };
      });
    },
  }],
});
await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>nuni 課務元件驗收｜合成資料</title><link rel="stylesheet" href="/fixture.css">
<style>body{margin:0;background:var(--bg);font-family:"Noto Sans CJK TC",system-ui,sans-serif}.fixture-workspace{box-sizing:border-box;max-width:var(--page-width,1200px);margin:0 auto;padding:var(--page-padding-block,32px) var(--page-padding-inline,24px)}button,input,select{font-family:inherit}</style>
</head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`);
await writeFile(path.join(output, 'bundle-meta.json'), JSON.stringify(result.metafile, null, 2) + '\n');
const files = {};
for (const name of [...new Set([
  ...Object.keys(result.metafile.inputs).filter(name => !name.includes('node_modules/') && !name.startsWith('<') && !name.startsWith('(disabled):')),
  'scripts/qa/academic-workspace/build.mjs', 'scripts/qa/academic-workspace/check.py',
])].sort()) {
  const contents = historicalSources.get(name) ?? await readFile(path.join(root, name));
  files[name] = createHash('sha256').update(contents).digest('hex').slice(0, 8);
}
const sourceDigest = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 8);
await writeFile(path.join(output, 'source-manifest.json'), JSON.stringify({
  gitHead, sourceRevision, mode: baseline ? 'git-commit-baseline' : 'working-tree', sourceDigest, files,
  replacedImportBoundaries: [...replaced].sort(),
  scope: 'Actual WorkspaceList, AcademicWorkspace, StudyAgenda, CourseMaterialSearch, CourseUI and CSS; synthetic account, course, task and material sources. Local-only router, no production API requests or writes. SiteShell, sidebarFooter, the Next server and production accounts are not exercised.',
}, null, 2) + '\n');
console.log(JSON.stringify({ output, gitHead, sourceRevision, sourceDigest, files: Object.keys(files).length, baseline }));
