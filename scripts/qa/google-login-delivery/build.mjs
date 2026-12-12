import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, '../../..');
const output = path.join(root, 'artifacts/google-login-delivery');
await mkdir(output, { recursive: true });
const replacements = new Set();
const bundle = await build({ absWorkingDir: root, entryPoints: [path.join(directory, 'fixture.tsx')], outdir: output,
  bundle: true, metafile: true, platform: 'browser', format: 'esm', jsx: 'automatic', target: 'es2022', minify: true,
  tsconfig: path.join(root, 'apps/web/tsconfig.json'), alias: { '@campus/shared': path.join(root, 'packages/shared') },
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  loader: { '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
  plugins: [{ name: 'google-delivery-infrastructure-boundaries', setup(builder) {
    builder.onResolve({ filter: /^(?:next\/link|.*features\/nuni\/Session)$/ }, args => {
      replacements.add(args.path); return { path: path.join(directory, 'boundaries.tsx') };
    });
  } }],
});
const files = await Promise.all(Object.keys(bundle.metafile.inputs).filter(file => !file.includes('node_modules/') &&
  !file.startsWith('<') && !file.startsWith('(disabled):')).sort().map(async file => ({ path: file,
  sha256: createHash('sha256').update(await readFile(path.join(root, file))).digest('hex') })));
await writeFile(path.join(output, 'source-sha256.json'), JSON.stringify({ synthetic: true, files,
  replacedImportBoundaries: [...replacements].sort(),
  scope: 'Actual Google completion and campus entry, shared coordination, real Chromium Web Locks/localStorage. Synthetic session and fetch only; no production auth or writes.' }, null, 2));
await writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登入交付驗收</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
console.log(`Built Google delivery fixture from ${files.length} source files.`);
