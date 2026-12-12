import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { log } from 'node:console';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/profile-design');
const boundary = path.join(directory, 'boundaries.tsx');
const replaced = new Set();
await mkdir(output, { recursive: true });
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
    name: 'profile-fixture-infrastructure',
    setup(builder) {
      builder.onResolve({ filter: /^firebase\/firestore$/ }, (args) => {
        if (!args.importer.endsWith('/app/profile/page.tsx')) return;
        replaced.add('profile-page:firebase/firestore');
        return { path: boundary };
      });
      builder.onResolve({ filter: /^(?:next\/(?:link|navigation)|.*\/(?:AuthGuard|SelectedSchoolProvider|Session|privateMessages|campusIntentClient|usePersonalTodayRecords|firebase|community\/myPosts))$/ }, (args) => {
        replaced.add(args.path);
        return { path: boundary };
      });
    },
  }],
});
await cp(path.join(root, 'apps/web/public/design'), path.join(output, 'design'), { recursive: true });
await cp(path.join(root, 'apps/web/public/icons'), path.join(output, 'icons'), { recursive: true });
const inputs = [...new Set([
  ...Object.keys(result.metafile.inputs).filter(file => !file.includes('node_modules/') && !file.startsWith('<') && !file.startsWith('(disabled):')),
  'scripts/qa/profile-design/build.mjs', 'pnpm-lock.yaml', 'apps/web/package.json',
])].sort();
const files = await Promise.all(inputs.map(async file => ({
  path: file,
  sha256: createHash('sha256').update(await readFile(path.join(root, file))).digest('hex'),
})));
await writeFile(path.join(output, 'source-sha256.json'), JSON.stringify({
  gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  synthetic: true,
  replacedImportBoundaries: [...replaced].sort(),
  files,
  scope: 'Actual profile, account disclosures, shell, links and styles. Synthetic auth, school, profile, posts, memberships and workspaces; Next routing replaced by a local destination receipt. No production reads or writes, native-device or deployment claim.',
}, null, 2));
await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>nuni 我的介面驗收｜合成資料</title><link rel="stylesheet" href="/fixture.css"></head>
<body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`);
log(`Built actual profile with ${files.length} source hashes and isolated data boundaries.`);
