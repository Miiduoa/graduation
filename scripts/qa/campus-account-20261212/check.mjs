import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { build } = require('esbuild');
const { chromium } = require(process.env.NUNI_PLAYWRIGHT_MODULE || 'playwright');
const fixture = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(fixture, '../../..');
const output = path.resolve(process.argv[2] || '/tmp/nuni-campus-login-browser');
await mkdir(output, { recursive: true });
const bundle = await mkdtemp(path.join(tmpdir(), 'nuni-campus-login-'));
await build({
  entryPoints: [path.join(fixture, 'fixture.tsx')], bundle: true, outdir: bundle,
  absWorkingDir: path.join(root, 'apps/web'), jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
  loader: { '.png': 'file', '.svg': 'file' },
  alias: {
    '@': path.join(root, 'apps/web/src'), '@campus/shared': path.join(root, 'packages/shared'),
    '@/features/nuni/Session': path.join(fixture, 'session.tsx'),
    'next/link': path.join(root, 'docs/design/evidence/figma-assignment-20261212/browser/link.tsx'),
  },
});
const html = '<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>學校帳號驗收</title><link rel="stylesheet" href="/fixture.css"><body><div id="root"></div><script src="/fixture.js"></script></body></html>';
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(html); return; }
  if (!/^\/[a-zA-Z0-9.-]+\.(js|css|png|svg)$/.test(pathname)) { response.writeHead(404); response.end(); return; }
  response.setHeader('Content-Type', ({ '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' })[path.extname(pathname)]);
  response.end(await readFile(path.join(bundle, pathname.slice(1))));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.NUNI_CHROMIUM_EXECUTABLE,
  headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader'],
});
const errors = [], results = [];
try {
  for (const width of [320, 390, 1440]) {
    for (const colorScheme of ['light', 'dark']) {
      for (const view of ['form', 'unknown', 'conflict', 'closed']) {
        const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme, reducedMotion: 'reduce' });
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(`${url}/?view=${view}`);
        await page.getByRole('heading', { name: '學校帳號', exact: true }).waitFor();
        if (view === 'closed') {
          await page.getByRole('status').waitFor();
          assert.equal(await page.getByLabel('密碼', { exact: true }).count(), 0);
          assert.equal(await page.evaluate(() => window.__campusLoginProbe.requests), 0);
        } else {
          await page.getByLabel('TronClass 帳號', { exact: true }).waitFor();
          assert(await page.getByRole('button', { name: '使用 TronClass 帳號登入', exact: true }).isDisabled());
          assert.deepEqual(await page.getByRole('checkbox').evaluateAll((nodes) => nodes.map((node) => node.checked)), [false, false, false]);
          if (view !== 'form') {
            await page.getByLabel('TronClass 帳號', { exact: true }).fill('synthetic.student');
            await page.getByLabel('密碼', { exact: true }).fill('synthetic-fixture-only');
            // Continue from the password using the keyboard, including all explicit confirmations.
            let confirmations = 0, reachedSubmit = false;
            for (let step = 0; step < 18; step += 1) {
              await page.keyboard.press('Tab');
              const focused = await page.evaluate(() => ({
                tag: document.activeElement?.tagName,
                type: document.activeElement?.getAttribute('type'),
                text: document.activeElement?.textContent,
              }));
              if (focused.type === 'checkbox') { await page.keyboard.press('Space'); confirmations += 1; }
              if (focused.type === 'submit') { reachedSubmit = true; break; }
            }
            assert.equal(confirmations, 3);
            assert(reachedSubmit);
            await page.keyboard.press('Enter');
            await page.getByRole('alert').waitFor();
            assert.equal(await page.evaluate(() => window.__campusLoginProbe.requests), 1);
            assert.equal(await page.getByRole('form').count(), 0);
            assert.equal(await page.getByLabel('密碼', { exact: true }).count(), 0);
            assert.deepEqual(await page.evaluate(() => Object.keys(window.__campusLoginProbe.accountConsent).sort()), ['adultConfirmed', 'policyVersion', 'termsAccepted']);
            if (view === 'conflict') {
              await page.getByRole('heading', { name: '確認帳號歸屬' }).waitFor();
              assert.equal(await page.getByRole('link', { name: '聯絡支援' }).getAttribute('href'), '/support');
              const retry = await page.getByRole('link', { name: '返回登入' }).getAttribute('href');
              assert.equal(new URL(retry, url).searchParams.get('returnUrl'), '/tronclass?campus=pu#assignments');
            } else {
              await page.getByRole('heading', { name: '暫時無法確認帳號' }).waitFor();
              assert.equal(await page.getByRole('link', { name: '返回原任務' }).getAttribute('href'), '/tronclass?campus=pu#assignments');
            }
          }
        }
        const layout = await page.evaluate(() => ({
          fits: document.documentElement.scrollWidth <= innerWidth,
          smallestButton: Math.min(...[...document.querySelectorAll('button, a.btn')].map((node) => node.getBoundingClientRect().height)),
        }));
        assert(layout.fits, `${width} ${colorScheme} ${view}: horizontal overflow`);
        assert(layout.smallestButton >= 44, `${width} ${view}: touch target too small`);
        await page.screenshot({ path: path.join(output, `${view}-${width}-${colorScheme}.png`), fullPage: true });
        if (view === 'unknown') {
          await page.getByRole('button', { name: '重新確認帳號' }).click();
          await page.getByRole('form').waitFor();
          assert.deepEqual(await page.evaluate(() => [window.__campusLoginProbe.requests, window.__campusLoginProbe.refresh]), [1, 1]);
          assert.equal(await page.getByLabel('TronClass 帳號', { exact: true }).inputValue(), '');
          assert.deepEqual(await page.getByRole('checkbox').evaluateAll((nodes) => nodes.map((node) => node.checked)), [false, false, false]);
        }
        results.push({ width, colorScheme, view, ...layout, externalWrites: 0 });
        await page.close();
      }
    }
  }
  assert.deepEqual(errors, []);
  const sources = {};
  for (const relative of [
    'apps/web/src/app/auth/platform/campus/CampusAccountEntry.tsx',
    'apps/web/src/app/auth/platform/campus/CampusAccountEntry.module.css',
    'apps/web/src/components/legal/AccountConsent.tsx',
  ]) sources[relative] = createHash('sha256').update(await readFile(path.join(root, relative))).digest('hex');
  await writeFile(path.join(output, 'report.json'), JSON.stringify({
    date: '2026-12-12', source: 'actual components and CSS', authentication: 'synthetic localhost-only boundary',
    results, errors, sources,
  }, null, 2));
  console.log(JSON.stringify({ passed: results.length, report: path.join(output, 'report.json') }));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
