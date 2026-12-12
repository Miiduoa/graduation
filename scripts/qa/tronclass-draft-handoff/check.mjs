import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.NUNI_PLAYWRIGHT_MODULE ??
  '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const output = path.join(root, 'artifacts/tronclass-draft-handoff');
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
browser.on('disconnected', () => undefined);
const results = [];
const attachment = name => ({ name, mimeType: 'text/plain', buffer: Buffer.from('local fixture attachment') });
async function editorReady(rootLocator, expected = '') {
  const input = rootLocator.getByRole('textbox', { name: '作業內容', exact: true });
  await input.waitFor();
  await input.evaluate(element => new Promise(resolve => {
    if (!element.disabled) return resolve();
    const observer = new MutationObserver(() => { if (!element.disabled) { observer.disconnect(); resolve(); } });
    observer.observe(element, { attributes: true });
  }));
  if (expected) await input.page().waitForFunction(({ selector, expected }) =>
    document.querySelector(selector)?.value === expected, { selector: await input.getAttribute('id').then(id => `[id="${id}"]`), expected });
  return input;
}
async function inspect(page, name) {
  const overflow = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  assert.ok(overflow.scrollWidth <= overflow.width + 1, `${name}: horizontal overflow ${JSON.stringify(overflow)}`);
  const calls = await page.evaluate(() => window.handoffFixture.calls);
  assert.ok(!calls.some(action => /submit|upload|cancel/.test(action ?? '')), `${name}: automatic write`);
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
  return { name, overflow, calls };
}
try {
  for (const variant of [{ name: '320-light', width: 320, height: 844, query: '' },
    { name: '390-dark', width: 390, height: 844, query: '?theme=dark' },
    { name: '1440-text200', width: 1440, height: 1100, query: '?text=200' }]) {
    const page = await browser.newPage({ viewport: { width: variant.width, height: variant.height } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/ai-assistant' + variant.query);
    const source = page.locator('#source-editor');
    await (await editorReady(source)).fill('這是從助理帶入的期末報告。');
    await source.locator('input[type=file]').setInputFiles(attachment('期末報告.txt'));
    await source.getByRole('button', { name: '預覽繳交內容', exact: true }).click();
    await source.getByRole('heading', { name: '預覽作業草稿', exact: true }).waitFor();
    results.push(await inspect(page, variant.name + '-preview'));
    await source.getByRole('button', { name: '返回修改草稿', exact: true }).click();
    assert.equal(await (await editorReady(source)).inputValue(), '這是從助理帶入的期末報告。');
    const proceed = source.getByRole('button', { name: '帶著草稿繼續處理', exact: true });
    await proceed.focus(); await page.keyboard.press('Enter');
    const destination = page.locator('#destination-workspace');
    await editorReady(destination, '這是從助理帶入的期末報告。');
    assert.equal(await destination.getByRole('list', { name: '準備的附件' }).getByText('期末報告.txt', { exact: true }).count(), 1);
    results.push(await inspect(page, variant.name + '-continued'));
    assert.deepEqual(errors, []);
    await page.close();
  }
  for (const choice of ['original', 'incoming']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/tronclass?campus=pu&courseId=12&homeworkId=51&mode=conflict');
    const destination = page.locator('#destination-workspace');
    await (await editorReady(destination)).fill('原本頁面的草稿。');
    await destination.locator('input[type=file]').setInputFiles(attachment('原草稿.txt'));
    await page.getByRole('button', { name: '測試：開啟作業準備', exact: true }).click();
    const source = page.locator('#source-editor');
    await (await editorReady(source)).fill('從助理帶入的不同草稿。');
    await source.locator('input[type=file]').setInputFiles(attachment('帶入草稿.txt'));
    await source.getByRole('button', { name: '帶著草稿繼續處理', exact: true }).click();
    await destination.getByRole('heading', { name: '選擇要接續的草稿', exact: true }).waitFor();
    results.push(await inspect(page, `conflict-${choice}`));
    await destination.getByRole('button', { name: '返回作業準備', exact: true }).click();
    await editorReady(source, '從助理帶入的不同草稿。');
    assert.equal(await source.getByRole('list', { name: '準備的附件' }).getByText('帶入草稿.txt', { exact: true }).count(), 1);
    await source.getByRole('button', { name: '帶著草稿繼續處理', exact: true }).click();
    await destination.getByRole('button', { name: choice === 'original' ? '保留原草稿' : '使用帶入草稿', exact: true }).click();
    await editorReady(destination, choice === 'original' ? '原本頁面的草稿。' : '從助理帶入的不同草稿。');
    assert.equal(await destination.getByRole('list', { name: '準備的附件' })
      .getByText(choice === 'original' ? '原草稿.txt' : '帶入草稿.txt', { exact: true }).count(), 1);
    results.push(await inspect(page, `conflict-${choice}-selected`));
    assert.deepEqual(errors, []);
    await page.close();
  }
  await writeFile(path.join(output, 'browser-results.json'), JSON.stringify({ synthetic: true, passed: true,
    screenshots: results.length, results }, null, 2));
  console.log(`Passed ${results.length} handoff browser states.`);
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) {
    await writeFile(path.join(output, 'failed-page.txt'), await page.locator('body').innerText());
    await page.screenshot({ path: path.join(output, 'failed-page.png'), fullPage: true });
  }
  await writeFile(path.join(output, 'browser-results.json'), JSON.stringify({ synthetic: true, passed: false,
    error: String(error), results }, null, 2));
  throw error;
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
