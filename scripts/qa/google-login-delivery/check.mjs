import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.NUNI_PLAYWRIGHT_MODULE ?? '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../artifacts/google-login-delivery');
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const filename = ['fixture.js', 'fixture.css'].find(file => pathname === '/' + file) ?? 'index.html';
    response.setHeader('Content-Type', filename.endsWith('.js') ? 'application/javascript' : filename.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8');
    response.end(await readFile(path.join(output, filename)));
  } catch { response.writeHead(500); response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.NUNI_CHROMIUM ?? '/tmp/nuni-chromium/chromium',
  headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const results = [], errors = [];
async function page(context, query) {
  const tab = await context.newPage();
  tab.on('pageerror', error => errors.push(error.message));
  await tab.goto(origin + '/?' + query);
  await tab.getByRole('heading', { name: '帳號登入', exact: true }).waitFor();
  return tab;
}
const calls = tab => tab.evaluate(() => window.googleDeliveryFixture.calls());
const held = tab => tab.evaluate(async () => (await navigator.locks.query()).held.map(lock => lock.name));
async function record(tab, name) {
  const layout = await tab.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    smallestButton: Math.min(...[...document.querySelectorAll('button, a.btn')].map(node => node.getBoundingClientRect().height)) }));
  assert(layout.scrollWidth <= layout.width + 1, `${name}: horizontal overflow`);
  assert(layout.smallestButton >= 44, `${name}: small touch target`);
  await tab.screenshot({ path: path.join(output, name + '.png'), fullPage: true });
  results.push({ name, layout, requests: await calls(tab) });
}
async function fillCampus(tab) {
  await tab.getByLabel('TronClass 帳號', { exact: true }).fill('synthetic.student');
  await tab.getByLabel('密碼', { exact: true }).fill('synthetic-fixture-only');
  const boxes = tab.getByRole('checkbox');
  for (let i = 0; i < await boxes.count(); i++) await boxes.nth(i).check();
  await tab.getByRole('button', { name: '使用 TronClass 帳號登入', exact: true }).click();
}
try {
  for (const variant of [{ name: '1440-light', width: 1440, query: '' }, { name: '320-dark', width: 320, query: '&theme=dark' },
    { name: '390-text200', width: 390, query: '&text=200' }]) {
    const context = await browser.newContext({ viewport: { width: variant.width, height: 900 }, reducedMotion: 'reduce' });
    const tab = await page(context, 'scenario=hold-body' + variant.query);
    const cancel = tab.getByRole('button', { name: '取消等待' });
    await cancel.waitFor();
    await tab.waitForFunction(() => window.googleDeliveryFixture.calls().length === 1);
    assert.deepEqual(await held(tab), ['nuni-campus-account-login']);
    assert.deepEqual((await calls(tab))[0].keys, ['browserFlow', 'state']);
    await record(tab, variant.name + '-working');
    await cancel.focus(); await tab.keyboard.press('Enter');
    await tab.getByRole('alert').waitFor();
    assert((await calls(tab))[0].aborted);
    assert.deepEqual(await held(tab), ['nuni-campus-account-login']);
    await record(tab, variant.name + '-cancelled-keyboard');
    await tab.evaluate(() => window.googleDeliveryFixture.release());
    await tab.waitForFunction(async () => (await navigator.locks.query()).held.length === 0);
    assert.equal(new URL(tab.url()).pathname, '/');
    assert.equal((await calls(tab)).length, 1);
    results.push({ name: variant.name + '-late-body-no-navigation', requests: 1 });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const google = await page(context, 'scenario=hold-body');
    await google.waitForFunction(() => window.googleDeliveryFixture.calls().length === 1);
    const school = await page(context, 'mode=campus'); await fillCampus(school);
    await school.getByRole('alert').filter({ hasText: '另一個視窗正在處理校園登入' }).waitFor();
    assert.equal((await calls(school)).length, 0);
    assert.deepEqual(await held(school), ['nuni-campus-account-login']);
    await record(school, 'cross-tab-google-blocks-campus');
    const browserFlow = (await calls(google))[0].browserFlow;
    await google.evaluate(() => window.googleDeliveryFixture.release());
    await google.waitForURL(url => url.pathname === '/food');
    assert.equal(new URL(google.url()).search + new URL(google.url()).hash, '?campus=pu#order');
    await school.reload(); await fillCampus(school); await school.getByRole('alert').waitFor();
    assert.equal((await calls(school)).length, 1);
    assert.equal((await calls(school))[0].browserFlow, browserFlow);
    results.push({ name: 'cross-tab-same-flow-after-google-navigation', sharedFlow: true });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 900 } });
    const school = await page(context, 'mode=campus&scenario=campus-hold'); await fillCampus(school);
    await school.waitForFunction(() => window.googleDeliveryFixture.calls().length === 1);
    const google = await page(context, 'scenario=hold-body');
    await google.getByRole('alert').filter({ hasText: '另一個視窗正在處理登入' }).waitFor();
    assert.equal((await calls(google)).length, 0);
    await record(google, 'cross-tab-campus-blocks-google');
    await school.evaluate(() => window.googleDeliveryFixture.release());
    await school.getByRole('alert').waitFor();
    await google.waitForFunction(async () => (await navigator.locks.query()).held.length === 0);
    assert.equal((await calls(google)).length, 0);
    results.push({ name: 'blocked-google-never-retries-after-campus-unlocks', requests: 0 });
    await context.close();
  }
  for (const scenario of ['signed-in', 'pending-logout', 'expired']) {
    const context = await browser.newContext({ viewport: { width: 320, height: 900 } });
    const tab = await page(context, 'scenario=' + scenario);
    await tab.getByRole('alert').waitFor();
    assert.equal((await calls(tab)).length, scenario === 'expired' ? 1 : 0);
    assert.equal(await tab.getByRole('link', { name: '返回原任務' }).getAttribute('href'), '/food?campus=pu#order');
    await record(tab, '320-' + scenario);
    await context.close();
  }
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'browser-results.json'), JSON.stringify({ synthetic: true, passed: true,
    realBrowserAPIs: ['Web Locks across same-origin tabs', 'localStorage', 'keyboard focus', 'location navigation'], results, errors }, null, 2));
  console.log(`Passed ${results.length} Google delivery browser checks.`);
} catch (error) {
  for (const context of browser.contexts()) for (const tab of context.pages()) {
    await writeFile(path.join(output, 'failed-page.txt'), await tab.locator('body').innerText());
    await tab.screenshot({ path: path.join(output, 'failed-page.png'), fullPage: true });
  }
  await writeFile(path.join(output, 'browser-results.json'), JSON.stringify({ synthetic: true, passed: false, error: String(error), results, errors }, null, 2));
  throw error;
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
