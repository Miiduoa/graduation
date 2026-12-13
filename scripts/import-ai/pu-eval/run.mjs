// 課表截圖辨識評測：產生樣本 → 在 Chromium 跑 Web 匯入實際使用的 OCR 與解析 → 比對標準答案。
// 用法：node scripts/import-ai/pu-eval/run.mjs [--only id,id] [--json out.json]
// 真實截圖：放 real/<name>.png 與 real/<name>.json（{"rows":[{title,dayOfWeek,startPeriod,endPeriod,location?,teacher?}]}）。
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { SAMPLES } from './samples.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const out = process.env.PU_EVAL_OUT || join(tmpdir(), 'pu-eval');
mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const debugPsm = args.includes('--debug') ? args[args.indexOf('--debug') + 1] : null;
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const { chromium } = createRequire(join(root, 'apps/web/package.json'))('playwright');

execFileSync(join(root, 'node_modules/esbuild/bin/esbuild'), [
  join(here, 'entry.ts'), '--bundle', '--format=iife', `--outfile=${join(out, 'bundle.js')}`,
  `--alias:@campus/shared=${join(root, 'packages/shared')}`, '--log-level=warning',
  '--define:process.env.NODE_ENV="production"',
], { stdio: 'inherit' });

const types = { '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.html': 'text/html', '.gz': 'application/gzip', '.wasm': 'application/wasm' };
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://x');
  const file = url.pathname.startsWith('/ocr/')
    ? join(root, 'apps/web/public', url.pathname)
    : url.pathname.startsWith('/real/') ? join(here, url.pathname) : join(out, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(file)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
writeFileSync(join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><script src="/bundle.js"></script>');
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const cases = [];
for (const sample of SAMPLES.filter((s) => !only || only.includes(s.id))) {
  const page = await browser.newPage({ viewport: sample.viewport, deviceScaleFactor: sample.deviceScaleFactor ?? 1 });
  await page.setContent(`<!doctype html><meta charset="utf-8">${sample.html}`);
  const name = `${sample.id}.${sample.jpeg ? 'jpg' : 'png'}`;
  let shot = await page.screenshot({ fullPage: true, ...(sample.jpeg ? { type: 'jpeg', quality: sample.jpeg } : {}) });
  if (sample.scale) {
    await page.setContent(`<body style="margin:0"><img id=i src="data:image/png;base64,${shot.toString('base64')}">`);
    const size = await page.$eval('#i', (img) => [img.naturalWidth, img.naturalHeight]);
    await page.setViewportSize({ width: Math.round(size[0] * sample.scale), height: Math.round(size[1] * sample.scale) });
    await page.$eval('#i', (img, s) => { img.style.width = `${img.naturalWidth * s}px`; }, sample.scale);
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));
    shot = await page.screenshot({ ...(sample.jpeg ? { type: 'jpeg', quality: sample.jpeg } : {}) });
  }
  writeFileSync(join(out, name), shot);
  await page.close();
  cases.push({ id: sample.id, url: `/${name}`, name, gold: sample.gold, real: false });
}
const realDir = join(here, 'real');
if (existsSync(realDir)) {
  for (const file of readdirSync(realDir).filter((f) => /\.(png|jpe?g)$/i.test(f))) {
    const answer = join(realDir, file.replace(/\.\w+$/, '.json'));
    if (!existsSync(answer)) continue;
    cases.push({ id: `real:${file}`, url: `/real/${file}`, name: file, gold: JSON.parse(readFileSync(answer, 'utf8')).rows, real: true });
  }
}

const norm = (value) => String(value ?? '').normalize('NFKC').replace(/[\s()（）【】[\]「」]/g, '').toLowerCase();
const BUILDINGS = { PH: '主顧', AK: '任垣', SP: '伯鐸', JA: '靜安', TG: '格倫', SF: '方濟', SY: '思源', ST: '體育館' };
const roomKeys = (value) => {
  const text = norm(value);
  const keys = new Set([text]);
  for (const [code, name] of Object.entries(BUILDINGS)) {
    const match = new RegExp(`${code.toLowerCase()}(\\d{2,4})`).exec(text);
    if (match) keys.add(name + match[1]);
    const local = new RegExp(`${name}(\\d{2,4})`).exec(text);
    if (local) keys.add(name + local[1]);
  }
  return keys;
};
const sameRoom = (actual, expected) => {
  const a = roomKeys(actual), b = roomKeys(expected);
  return [...b].some((key) => key && [...a].some((other) => other && (other === key || other.includes(key))));
};
const key = (row) => [norm(row.title), row.dayOfWeek, row.startPeriod, row.endPeriod].join('|');
function score(gold, rows) {
  const pool = rows.map((row) => ({ row, used: false }));
  let time = 0, full = 0, rooms = 0, roomTotal = 0, teachers = 0, teacherTotal = 0;
  for (const expected of gold) {
    const hit = pool.find((entry) => !entry.used && key(entry.row) === key(expected));
    if (expected.location) roomTotal++;
    if (expected.teacher) teacherTotal++;
    if (!hit) continue;
    hit.used = true;
    time++;
    const roomOk = !expected.location || sameRoom(hit.row.location, expected.location);
    const teacherOk = !expected.teacher || norm(hit.row.teacher) === norm(expected.teacher);
    if (expected.location && roomOk) rooms++;
    if (expected.teacher && teacherOk) teachers++;
    if (roomOk) full++;
  }
  return { gold: gold.length, predicted: rows.length, time, full, rooms, roomTotal, teachers, teacherTotal, extra: pool.filter((e) => !e.used && e.row.dayOfWeek).length };
}

const page = await browser.newPage();
await page.goto(base + '/');
const results = [];
for (const item of cases) {
  const result = await page.evaluate(([url, name]) => window.runSample(url, name), [item.url, item.name]);
  const s = score(item.gold, result.rows);
  if (debugPsm) {
    const debug = await page.evaluate(([url, psm]) => window.debugSample(url, psm), [item.url, debugPsm]);
    const stem = join(out, 'debug-' + item.name.replace(/\.\w+$/, ''));
    writeFileSync(stem + '.png', Buffer.from(debug.png.split(',')[1], 'base64'));
    writeFileSync(stem + '.tsv', debug.tsv);
    writeFileSync(stem + '.tables.json', JSON.stringify(debug.tables));
    writeFileSync(stem + '.blocks.json', JSON.stringify(debug.blocks));
  }
  results.push({ ...item, ...s, ms: Math.round(result.ms), error: result.error, text: result.text, rows: result.rows });
  console.log(`${item.id.padEnd(26)} 課程+時間 ${s.time}/${s.gold}  含教室 ${s.full}/${s.gold}  多出 ${s.extra}  ${(result.ms / 1000).toFixed(1)}s${result.error ? '  ' + result.error : ''}`);
}
const sum = (field) => results.reduce((total, r) => total + r[field], 0);
const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : '–') + '%';
const goldTotal = sum('gold');
console.log('---');
console.log(`課程＋星期＋節次正確：${sum('time')}/${goldTotal} = ${pct(sum('time'), goldTotal)}`);
console.log(`整筆（含教室）正確：  ${sum('full')}/${goldTotal} = ${pct(sum('full'), goldTotal)}`);
console.log(`教室正確（對上的課）：${sum('rooms')}/${sum('roomTotal')}；教師：${sum('teachers')}/${sum('teacherTotal')}`);
console.log(`多出的錯誤列：${sum('extra')}（預測共 ${sum('predicted')} 列）`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 2));
await browser.close();
server.close();
