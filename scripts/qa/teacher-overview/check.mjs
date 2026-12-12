import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.NUNI_PLAYWRIGHT_MODULE ?? '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../artifacts/teacher-overview');
const server = createServer(async (request, response) => {
  try {
    const filename = ['fixture.js', 'fixture.css'].find(file => request.url?.split('?')[0] === '/' + file) ?? 'index.html';
    response.setHeader('Content-Type', filename.endsWith('.js') ? 'application/javascript' : filename.endsWith('.css') ? 'text/css' : 'text/html');
    response.end(await readFile(path.join(output, filename)));
  } catch { response.writeHead(500); response.end('fixture unavailable'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.NUNI_CHROMIUM ?? '/tmp/nuni-chromium/chromium',
  headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const results = [];
async function record(page, name) {
  const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.width + 1, `${name}: ${JSON.stringify(dimensions)}`);
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
  results.push({ name, dimensions, reads: await page.evaluate(() => window.teacherFixture.calls) });
}
try {
  for (const variant of [{ name: '1440-light', width: 1440, height: 1000, query: '' },
    { name: '320-dark', width: 320, height: 844, query: '?theme=dark' },
    { name: '390-text200', width: 390, height: 844, query: '?text=200' }]) {
    const page = await browser.newPage({ viewport: { width: variant.width, height: variant.height } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/teacher' + variant.query);
    const review = page.getByRole('link', { name: '資料庫管理・正規化練習：開始批改', exact: true });
    await review.waitFor();
    assert.equal(await review.getAttribute('href'), '/teacher/course/course-a?campus=pu&assignmentId=work-0');
    assert.equal(await page.getByRole('link', { name: '系統分析：查看這次點名' }).getAttribute('href'), '/teacher/course/course-b/attendance?campus=pu&sessionId=live-exact');
    assert.equal(await page.getByRole('link', { name: '資訊專題：開始點名' }).count(), 0);
    await review.focus(); await page.keyboard.press('Enter');
    assert.match(page.url(), /course-a\?campus=pu&assignmentId=work-0$/);
    results.push({ name: variant.name + '-keyboard-review', exactHref: new URL(page.url()).pathname + new URL(page.url()).search });
    await record(page, variant.name);
    await page.evaluate(() => window.teacherFixture.revoke());
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByText('正規化練習', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('link', { name: '資料庫管理：開始點名' }).count(), 0);
    await record(page, variant.name + '-role-revoked');
    assert.deepEqual(errors, []);
    await page.close();
  }
  for (const state of ['loading', 'error', 'empty', 'partial', 'platform']) {
    const page = await browser.newPage({ viewport: { width: 320, height: 844 } });
    await page.goto(origin + '/teacher?state=' + state);
    if (state === 'loading') await page.getByRole('status').waitFor();
    if (state === 'error') await page.getByRole('alert').waitFor();
    if (state === 'empty') await page.getByText('目前沒有可確認的授課課程。', { exact: true }).waitFor();
    if (state === 'partial') await page.getByText('部分授課資料尚未完整取得，請重新讀取。', { exact: true }).waitFor();
    if (state === 'platform') {
      await page.getByText('學校帳號登入', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.teacherFixture.calls), []);
    }
    if (['loading', 'error', 'platform'].includes(state)) assert.equal(await page.getByRole('table').count(), 0);
    await record(page, '320-' + state);
    await page.close();
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(origin + '/teacher');
  await page.getByRole('table').waitFor();
  await page.evaluate(() => window.teacherFixture.changeSchool('nthu'));
  await page.getByText('目前無法確認完整的授課課程。').waitFor();
  assert.equal(await page.getByText('正規化練習', { exact: true }).count(), 0);
  await record(page, '390-school-change');
  await page.evaluate(() => window.teacherFixture.changeAccount('cw_platform'));
  await page.getByText('學校帳號登入', { exact: true }).waitFor();
  assert.equal(await page.getByRole('table').count(), 0);
  await record(page, '390-account-change');
  await page.close();
  await writeFile(path.join(output, 'browser-results.json'), JSON.stringify({ synthetic: true, passed: true, results }, null, 2));
  console.log(`Passed ${results.length} teacher browser checks.`);
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) {
    await writeFile(path.join(output, 'failed-page.txt'), await page.locator('body').innerText());
    await page.screenshot({ path: path.join(output, 'failed-page.png'), fullPage: true });
  }
  await writeFile(path.join(output, 'browser-results.json'), JSON.stringify({ synthetic: true, passed: false, error: String(error), results }, null, 2));
  throw error;
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
