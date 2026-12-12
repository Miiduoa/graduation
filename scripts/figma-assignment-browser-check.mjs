import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { build } = require('esbuild');
const { chromium } = require(process.env.NUNI_PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(root, 'apps/web/public');
const fixture = path.join(root, 'docs/design/evidence/figma-assignment-20261212/browser');
const output = path.resolve(process.argv[2] || '/tmp/nuni-assignment-browser');
await mkdir(output, { recursive: true });
const bundle = await mkdtemp(path.join(tmpdir(), 'nuni-assignment-browser-'));
await build({
  entryPoints: [path.join(fixture, 'entry.tsx')], bundle: true, outdir: bundle,
  absWorkingDir: path.join(root, 'apps/web'), jsx: 'automatic', sourcemap: false,
  define: { 'process.env.NODE_ENV': '"development"' },
  loader: { '.png': 'file', '.svg': 'file' },
  alias: { '@': path.join(root, 'apps/web/src'), '@campus/shared': path.join(root, 'packages/shared'), 'next/link': path.join(fixture, 'link.tsx') },
});
const html = '<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>作業流程驗收</title><link rel="stylesheet" href="/entry.css"><body><div id="root"></div><script src="/entry.js"></script></body></html>';
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(html); return; }
  const parent = pathname.startsWith('/design/') ? publicRoot : bundle;
  const file = path.resolve(parent, '.' + pathname);
  if (!file.startsWith(parent + path.sep)) { response.writeHead(403); response.end(); return; }
  try {
    const resolved = await realpath(file);
    if (!resolved.startsWith(parent + path.sep)) throw new Error('Invalid fixture path');
    response.setHeader('Content-Type', ({ '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream');
    response.end(await readFile(file));
  } catch { response.writeHead(404); response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.NUNI_CHROMIUM_EXECUTABLE,
  headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader'],
});
const results = [], errors = [];
try {
  for (const width of [320, 390, 1440]) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme, reducedMotion: 'reduce' });
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(url + '/?view=compose');
      await page.getByRole('button', { name: '核對繳交內容' }).waitFor();
      const checks = await page.evaluate(() => {
        const button = [...document.querySelectorAll('button')].find(el => el.textContent === '核對繳交內容');
        return {
          fits: document.documentElement.scrollWidth <= innerWidth,
          buttonHeight: button.getBoundingClientRect().height,
          radius: getComputedStyle(button).borderRadius,
          imagesLoaded: [...document.querySelectorAll('img')].every(img => img.complete && img.naturalWidth > 0),
          fieldFont: getComputedStyle(document.querySelector('textarea')).fontSize,
        };
      });
      assert(checks.fits, `${width} ${colorScheme}: horizontal overflow`);
      assert(checks.buttonHeight >= 48, `Figma 48px control: ${JSON.stringify(checks)}`);
      assert.equal(checks.radius, '14px');
      assert(checks.imagesLoaded, 'Missing Figma assets');
      const input = page.getByLabel('繳交內容');
      await input.fill('第一段\n\n  保留縮排。');
      await input.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), '核對繳交內容');
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: '確認繳交這段原文' }).waitFor();
      assert.equal(await page.getByRole('region', { name: '待繳交原文' }).textContent(), '第一段\n\n  保留縮排。');
      assert.equal(await page.evaluate(() => window.__assignmentProbe.confirm), 0);
      await page.getByRole('button', { name: '確認繳交這段原文' }).click();
      await page.getByLabel('作業繳交回執').waitFor();
      assert.equal(await page.evaluate(() => window.__assignmentProbe.confirm), 1);
      assert.equal(await page.getByRole('button', { name: '確認繳交這段原文' }).count(), 0);
      const href = await page.getByRole('link', { name: '查看這份作業的繳交紀錄' }).getAttribute('href');
      assert(href.includes('cwa_22222222-2222-4222-8222-222222222222'));
      await page.screenshot({ path: path.join(output, `receipt-${width}-${colorScheme}.png`), fullPage: true });
      await page.goto(url + '/?view=unknown');
      await page.getByRole('button', { name: '重新核對原操作' }).waitFor();
      assert.equal(await page.getByRole('button', { name: '確認繳交這段原文' }).count(), 0);
      assert.equal(await page.getByRole('button', { name: '取消這筆提議' }).count(), 0);
      await page.getByRole('button', { name: '重新核對原操作' }).click();
      assert.deepEqual(await page.evaluate(() => [window.__assignmentProbe.confirm, window.__assignmentProbe.reconcile]), [0, 1]);
      results.push({ width, colorScheme, ...checks, keyboard: true, originalBodyPreserved: true, explicitConfirmation: true, reconcileOnly: true });
      await page.close();
    }
  }
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'report.json'), JSON.stringify({ date: '2026-12-12', components: 'actual product components and global CSS', transport: 'synthetic, no external write', results, errors }, null, 2));
  console.log(JSON.stringify({ passed: results.length, report: path.join(output, 'report.json') }));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
