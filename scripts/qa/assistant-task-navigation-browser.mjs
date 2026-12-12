import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

// Actual AssistantThread, task plan, cards, sidebar and theme. Data and handler
// counters are synthetic; this is not a signed-in backend or Figma pixel test.
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = process.cwd();
const web = path.join(root, 'apps/web');
const fixture = await mkdtemp(path.join(os.tmpdir(), 'assistant-task-navigation-'));
const output = path.join(root, 'docs/design/evidence/assistant-task-navigation-20261212');
const dist = path.join(fixture, 'dist');
const publicDesignAssets = new Set([
  '/design/nuni/65c9ea6f7078d68e.svg', // Existing microphone icon.
  '/design/nuni/93c4274d17bfa772.svg', // Existing empty-conversation mark.
]);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const report = {
  sourceHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  evidence: 'original components with synthetic data; no production API or high-fidelity Figma acceptance',
  runtime: { node: process.version }, cases: [], sourceSha256: {}, browserErrors: [], unexpectedRequests: [],
};
await mkdir(output, { recursive: true });
await writeFile(path.join(fixture, 'link.tsx'), `import React from 'react'; export const useLinkStatus=()=>({pending:false}); export default function Link({children,...props}){return <a {...props}>{children}</a>;}`);
await writeFile(path.join(fixture, 'entry.tsx'), `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AssistantThread } from ${JSON.stringify(path.join(web, 'src/features/nuni/assistant/AssistantThread'))};
import { AssistantWorkspaceContext } from ${JSON.stringify(path.join(web, 'src/components/AssistantWorkspaceContext'))};
import { createAssistantCalendarReceipt } from ${JSON.stringify(path.join(root, 'packages/shared/src/assistantExecution'))};
import workspaceStyles from ${JSON.stringify(path.join(web, 'src/components/AssistantWorkspace.module.css'))};
import ${JSON.stringify(path.join(web, 'src/app/globals.css'))};
const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get('theme') || 'light';
document.documentElement.dataset.reducedMotion = 'true';
if (params.get('text') === '200') {
  for (const [name,value] of Object.entries({'--font-body-size':'32px','--font-body-sm-size':'28px','--font-h2-size':'36px'})) document.documentElement.style.setProperty(name,value);
}
window.__taskCalls = { ask:0, confirm:0, cancel:0, reconcile:0, retry:0 };
const call = (name) => () => { window.__taskCalls[name]++; };
const card = (id,title,startTime,endTime) => ({
  mutationId:id, schoolId:'pu', token:'synthetic-'+id, tool:'propose_personal_event',destination:'個人行事曆',
  args:{title,date:'2026-12-12',startTime,endTime,allDay:false},
});
const first=card('calendar-first','資料庫正規化練習','19:00','19:30');
const second=card('calendar-second','專題進度與跨課程討論紀錄','20:00','20:30');
const verified = (value) => ({status:'verified',local:'ready',receipt:createAssistantCalendarReceipt({
  schoolId:value.schoolId,mutationId:value.mutationId,event:value.args,storage:'synced',revision:1,verifiedAt:'2026-12-12T11:00:00.000Z',
  record:{...value.args,id:value.mutationId,batchId:value.mutationId,kind:'events',schoolId:'pu',academicYear:'',semester:'',
    importedAt:'2026-12-12T10:59:00.000Z',source:{type:'paste',line:1,rawText:'',name:'助理確認'}},
})});
const mode=params.get('mode') || 'mixed';
const cards=mode==='readonly'||mode==='empty'?[]:[first,second];
const states=mode==='warning'
  ? {'calendar-first':{...verified(first),verificationWarning:'安排追蹤仍待核對'},'calendar-second':{...verified(second),local:'unavailable'}}
  : {'calendar-first':verified(first),'calendar-second':{status:'unknown',message:'原操作結果尚未回覆'}};
const plan={version:1,steps:[
  {id:'read-notices',label:'查校園公告',serviceId:'announcements',dependsOn:[],status:'completed',summary:'已讀取本次公告來源',href:'/announcements?schoolId=pu'},
  ...(cards.length?[{id:'plan-calendar',label:'安排作業準備時間',serviceId:'calendar',dependsOn:[],status:'ready',summary:'逐項核對兩筆準備時段',cardIds:cards.map(card=>card.mutationId)}]:[
    {id:'read-transit',label:'查公車資訊',serviceId:'bus',dependsOn:[],status:'partial',summary:'部分路線目前無法讀取',href:'/bus?schoolId=pu'},
  ]),
]};
const turns=mode==='empty'?[]:[{question:'查校園公告，並安排這週作業準備時間',reply:{answer:'請從這次任務逐項核對。',steps:[],cards,taskPlan:plan}}];
function App(){
  const [question,setQuestion]=useState('尚未送出的草稿');
  const [scope,setScope]=useState('conversation-one');
  const [consent,setConsent]=useState(true);
  return <>
    <header className="fixtureHeader"><span>合成資料元件驗證</span><button id="change-scope" onClick={()=>setScope('conversation-two')}>切換驗證對話</button></header>
    <main className={workspaceStyles.wsPageMain}>
      <div className={workspaceStyles.wsPageStage}>
        <section className={workspaceStyles.wsPanel+' '+workspaceStyles.wsPagePanel} aria-label="助理工作區">
          <AssistantWorkspaceContext.Provider value={{open:true,hasStarted:true,paused:false,draft:question,setDraft:setQuestion,
            openWorkspace:()=>{},requestEntry:()=>false,minimize:()=>{},scopeKey:'qa-owner:pu',identityKey:'qa-owner',presentation:'workspace',guest:false}}>
            <div className={workspaceStyles.wsBody} data-assistant-scroll-root tabIndex={0} role="group" aria-label="助理工作內容">
              <AssistantThread inline schoolId="pu" ready fallback={false} consent={consent} onConsent={setConsent}
                question={question} onQuestion={setQuestion} turns={turns} states={states} pending={false} asking={false}
                onStopAsk={()=>{}} error="" recoverableQuestion="" onRecoverQuestion={()=>{}}
                onAsk={call('ask')} onConfirm={call('confirm')} onCancel={call('cancel')} onReconcile={call('reconcile')} onTaskRetry={call('retry')}
                conversationNavigation={{activeId:scope,items:[{id:scope,title:'安排這週作業'}],blockedReason:'',onCreate:()=>setScope('conversation-two'),onSelect:()=>{}}}/>
            </div>
          </AssistantWorkspaceContext.Provider>
        </section>
      </div>
    </main>
  </>;
}
createRoot(document.getElementById('root')).render(<App/>);
`);
let browser, server;
try {
  const bundle = await build({
    absWorkingDir: root, entryPoints: [path.join(fixture, 'entry.tsx')], outdir: dist,
    bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic', target: 'es2022', metafile: true,
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    nodePaths: [path.join(root, 'node_modules')],
    alias: { 'next/link': path.join(fixture, 'link.tsx'), '@': path.join(web, 'src'), '@campus/shared': path.join(root, 'packages/shared') },
    loader: { '.module.css': 'local-css', '.png': 'dataurl', '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl' },
  });
  for (const relative of Object.keys(bundle.metafile.inputs)) {
    if (relative.startsWith('(disabled):') || relative.startsWith('<')) continue;
    const file = path.resolve(root, relative);
    if (file.startsWith(root + path.sep) && !file.includes(`${path.sep}node_modules${path.sep}`)) report.sourceSha256[path.relative(root, file)] = sha256(await readFile(file));
  }
  report.sourceSha256['scripts/qa/assistant-task-navigation-browser.mjs'] = sha256(await readFile(path.join(root, 'scripts/qa/assistant-task-navigation-browser.mjs')));
  await writeFile(path.join(dist, 'index.html'), `<!doctype html><html lang="zh-Hant"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>助理任務導覽元件驗證</title><link rel="stylesheet" href="/entry.css"><style>body{margin:0;background:var(--bg);font-family:var(--font-ui)}.fixtureHeader{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;font-size:14px}.fixtureHeader button{min-height:44px}main{--assistant-stage-top:64px}</style></head><body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>`);
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const publicDesign = publicDesignAssets.has(url.pathname);
      const base = publicDesign ? path.join(web, 'public') : dist;
      const file = path.resolve(base, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
      if (!file.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
      const bytes = await readFile(file);
      if (publicDesign) report.sourceSha256[path.relative(root, file)] = sha256(bytes);
      res.setHeader('Content-Type', file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8');
      res.end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  report.runtime.chromium = browser.version();
  const scenarios = [
    { name: '320-light', width: 320, theme: 'light', mode: 'mixed' },
    { name: '320-dark-warning', width: 320, theme: 'dark', mode: 'warning' },
    { name: '390-light', width: 390, theme: 'light', mode: 'mixed' },
    { name: '1280-light', width: 1280, theme: 'light', mode: 'mixed' },
    { name: '1280-dark-warning', width: 1280, theme: 'dark', mode: 'warning' },
    { name: '320-dark-text200', width: 320, theme: 'dark', mode: 'mixed', text: '200' },
    { name: '390-dark-readonly', width: 390, theme: 'dark', mode: 'readonly' },
    { name: '1280-light-empty', width: 1280, theme: 'light', mode: 'empty' },
  ];
  for (const scenario of scenarios) {
    const page = await browser.newPage({ viewport: { width: scenario.width, height: 900 }, colorScheme: scenario.theme, reducedMotion: 'reduce' });
    const checks = [];
    const check = (name, condition) => { assert.ok(condition, `${scenario.name}: ${name}`); checks.push(name); };
    page.on('pageerror', (error) => report.browserErrors.push({ case: scenario.name, message: error.message, stack: error.stack }));
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (!url.startsWith(origin + '/')) { report.unexpectedRequests.push(url); await route.abort(); } else await route.continue();
    });
    await page.goto(origin + '/?' + new URLSearchParams({ theme: scenario.theme, mode: scenario.mode, text: scenario.text || '' }), { waitUntil: 'networkidle' });
    await page.getByRole('textbox', { name: '問題' }).waitFor();
    check('original public design images loaded', await page.locator('img').evaluateAll((images) => images.every((image) => image.complete && image.naturalWidth > 0)));
    check('no document horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check('unsent draft retained', await page.getByRole('textbox', { name: '問題' }).inputValue() === '尚未送出的草稿');
    const summary = page.locator('summary').filter({ hasText: /^本次任務$/ });
    if (scenario.mode === 'empty') {
      check('empty conversation has no invented tasks', await summary.count() === 0);
    } else {
      await summary.focus();
      if (!(await summary.evaluate((node) => node.parentElement.open))) await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      const nav = page.getByRole('navigation', { name: '本次任務' });
      const firstRead = nav.getByRole('button', { name: '查校園公告，已完成' });
      check('keyboard reaches real read task', await firstRead.evaluate((node) => document.activeElement === node));
      const scrollBeforeRead = await page.evaluate(() => scrollY);
      await page.keyboard.press('Enter');
      check('read task focuses its own original step', await page.evaluate(() => document.activeElement?.getAttribute('data-assistant-task-step-index') === '0'));
      check('read navigation leaves outer scroll unchanged', await page.evaluate(() => scrollY) === scrollBeforeRead);
      check('navigation does not open source URL', page.url().startsWith(origin + '/?'));
      if (scenario.mode !== 'readonly') {
        const firstStatus = scenario.mode === 'warning' ? '待核對' : '已完成';
        check('sidebar reflects receipt/readiness status', await nav.getByRole('button', { name: `資料庫正規化練習，${firstStatus}` }).count() === 1);
        check('unavailable or unknown action stays unresolved', await nav.getByRole('button', { name: '專題進度與跨課程討論紀錄，待核對' }).count() === 1);
        if (scenario.mode === 'warning') {
          const chips = page.locator('[data-card-phase]:not(article)');
          check('warning and unavailable card chips agree with pending tasks', await chips.evaluateAll((nodes) => nodes.length === 2 && nodes.every((node) => node.getAttribute('data-card-phase') === 'pending' && node.textContent === '待核對')));
          check('warning page has no completed or checking card chip', await page.locator('[data-card-phase="done"], [data-card-phase="checking"]').count() === 0);
        }
        await summary.focus();
        for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
        const secondCard = nav.getByRole('button', { name: '專題進度與跨課程討論紀錄，待核對' });
        check('keyboard reaches the second card separately', await secondCard.evaluate((node) => document.activeElement === node));
        const before = await page.evaluate(() => ({ outer: scrollY, inner: document.querySelector('[data-assistant-scroll-root]').scrollTop }));
        await page.keyboard.press('Enter');
        const focused = await page.evaluate(() => {
          const node = document.activeElement;
          const scroller = document.querySelector('[data-assistant-scroll-root]');
          return { card: node?.getAttribute('data-assistant-card-index'), turn: node?.closest('[data-assistant-turn-index]')?.getAttribute('data-assistant-turn-index'),
            outer: scrollY, inner: scroller.scrollTop, top: node.getBoundingClientRect().top, rootTop: scroller.getBoundingClientRect().top,
            rootBottom: scroller.getBoundingClientRect().bottom, outline: getComputedStyle(node).outlineWidth };
        });
        check('second card receives focus in the correct turn', focused.card === '1' && focused.turn === '0');
        check('card navigation leaves outer scroll unchanged', focused.outer === before.outer);
        check('focused card is visible in real workspace', focused.top >= focused.rootTop && focused.top < focused.rootBottom);
        check('keyboard focus remains visible', parseFloat(focused.outline) >= 2);
        check('current task selection is indicated', await secondCard.getAttribute('aria-current') === 'true');
      } else {
        check('read-only partial result appears without an action card', await nav.getByRole('button', { name: '查公車資訊，部分完成' }).count() === 1);
      }
      check('no workspace horizontal overflow', await page.locator('[data-assistant-scroll-root]').evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
    }
    check('no confirmation/retry/send ran from navigation', await page.evaluate(() => Object.values(window.__taskCalls).every((count) => count === 0)));
    check('draft survives task navigation', await page.getByRole('textbox', { name: '問題' }).inputValue() === '尚未送出的草稿');
    await page.screenshot({ path: path.join(output, scenario.name + '.png'), fullPage: true });
    if (scenario.mode !== 'empty') {
      await page.locator('#change-scope').click();
      check('scope replacement clears selected indices', await page.getByRole('navigation', { name: '本次任務' }).locator('[aria-current]').count() === 0);
    }
    report.cases.push({ ...scenario, checks, screenshot: scenario.name + '.png' });
    await page.close();
  }
  assert.equal(report.browserErrors.length, 0, 'Unexpected browser exception');
  assert.equal(report.unexpectedRequests.length, 0, 'Unexpected external request');
  report.ok = true;
} catch (error) {
  report.ok = false;
  report.failure = error.stack || String(error);
  throw error;
} finally {
  await writeFile(path.join(output, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(fixture, { recursive: true, force: true });
}
console.log(JSON.stringify({ ok: report.ok, sourceHead: report.sourceHead, cases: report.cases.length, checks: report.cases.reduce((sum, item) => sum + item.checks.length, 0), output }));
