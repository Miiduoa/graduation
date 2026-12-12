import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/teacher-gradebook');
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
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: {
    '.module.css': 'local-css',
    '.woff2': 'dataurl',
    '.woff': 'dataurl',
    '.png': 'dataurl',
    '.svg': 'dataurl',
  },
});
const sourceFiles = {};
for (const filename of Object.keys(result.metafile.inputs).sort()) {
  if (filename.startsWith('<') || filename.includes('node_modules/')) continue;
  sourceFiles[filename] = createHash('sha256')
    .update(await readFile(path.join(root, filename)))
    .digest('hex');
}
await writeFile(
  path.join(output, 'build.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
      scope:
        'Actual gradebook workspace, shared fields, CSV serializer and stylesheet with synthetic authorized records. The source hashes include working tree changes; not production verification.',
      sourceFiles,
    },
    null,
    2,
  ),
);
await writeFile(
  path.join(output, 'index.html'),
  `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>教師成績簿驗收</title><link rel="stylesheet" href="/preview.css"><style>body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font-ui)}main{max-width:var(--page-width);padding:var(--page-padding-block) var(--page-padding-inline);margin:auto}h1{font-size:var(--page-title-size)}.fixture-status{font-size:12px;text-align:center;line-height:1.6;padding:8px;color:var(--muted)}</style></head><body><div class="fixture-status">成績簿元件驗收 · 隔離測試資料</div><main><h1>資料庫管理 · 成績簿</h1><div id="root"></div></main><script type="module" src="/preview.js"></script></body></html>`,
);
console.log(`Built gradebook fixture; ${Object.keys(sourceFiles).length} source hashes recorded.`);
