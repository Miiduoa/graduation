import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';

const flow = readFileSync(new URL('../../apps/mobile/.maestro/helpers/select-pu.yaml', import.meta.url), 'utf8');
const steps = flow.split(/\n(?=- )/);
const probes = steps.filter(step => step.startsWith('- repeat:'));

// 訪客登入頁在四分頁殼層裡，底部分頁列佔住畫面下緣。不帶起點的 swipe 從
// y≈0.9 起手會按在分頁列上而不捲動，所以登入頁的探測都要從捲動區內起手。
function assertLandingSwipe(step, direction) {
  assert.match(step, new RegExp('- swipe:\\n\\s+from:\\n\\s+id: login-landing-scroll\\n\\s+direction: ' + direction));
  assert.doesNotMatch(step, /- swipe:\n\s+direction:/);
}
// 抬起控制的那一下要在分頁列上方起手。
const LANDING_LIFT = /^- swipe:\n\s+start: 50%, 78%\n\s+end: 50%, 58%/m;

test('picker lookup probes both directions without aborting or moving a visible target', () => {
  assert.equal(probes.length, 4);
  assert.doesNotMatch(flow, /^\s*- scrollUntilVisible:/m);
  for (const [index, step] of probes.entries()) {
    assert.match(step, /times: 4\b/);
    assert.match(step, /when:\n\s+notVisible:\n\s+id: school-picker-open/);
    assertLandingSwipe(step, index % 2 === 0 ? 'UP' : 'DOWN');
    assert.match(step, /waitForAnimationToEnd/);
    if (index >= 2) assert.match(step, /text: '目前瀏覽靜宜大學，選擇其他學校'/);
    else assert.doesNotMatch(step, /text:/);
  }
});

test('lookup still requires real picker, enabled tap and exact selected school', () => {
  const wait = steps.findIndex(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/m.test(step));
  const open = steps.findIndex(step =>
    /^- retry:/.test(step)
    && /id: school-picker-open\n\s+enabled: true/.test(step)
    && /retryTapIfNoChange: true/.test(step)
    && /id: school-picker-search/.test(step),
  );
  const selection = steps.findIndex(step => /^- tapOn:\n\s+id: school-picker-option-pu/m.test(step));
  const end = steps.at(-1);
  assert.ok(wait > steps.indexOf(probes[1]) && open > wait);
  const lift = steps.findIndex(step => LANDING_LIFT.test(step));
  assert.ok(lift > wait && lift < open);
  assert.ok(steps.slice(lift + 1, open).some(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/m.test(step)));
  assert.match(steps[open], /maxRetries: 2/);
  assert.match(steps[open], /when:\n\s+notVisible:\n\s+id: school-picker-search/);
  assert.ok(selection > open && steps.indexOf(probes[2]) > selection);
  assert.match(end, /^- assertVisible:\n\s+id: school-picker-open\n\s+text: '目前瀏覽靜宜大學，選擇其他學校'/);
  assert.doesNotMatch(end, /optional:/);
});

test('signed-in settings uses the same guarded bidirectional lookup before mandatory campus assertions', () => {
  const settings = readFileSync(new URL('../../apps/mobile/.maestro/flows/08_settings.yaml', import.meta.url), 'utf8');
  const start = settings.indexOf('# Campus browsing stays on this screen');
  const end = settings.indexOf('- scrollUntilVisible:', start);
  assert.ok(start >= 0 && end > start);
  const lookup = settings.slice(start, end);
  const settingsProbes = lookup.split(/\n(?=- )/).filter(step => step.startsWith('- repeat:'));
  assert.equal(settingsProbes.length, 2);
  for (const [index, step] of settingsProbes.entries()) {
    assert.match(step, /times: 4\b/);
    assert.match(step, /notVisible:\n\s+id: school-picker-open/);
    assert.match(step, new RegExp('direction: ' + (index === 0 ? 'UP' : 'DOWN')));
  }
  assert.doesNotMatch(lookup, /scrollUntilVisible:|optional:/);
  assert.match(lookup, /extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/);
  assert.match(lookup, /assertVisible:\n\s+id: school-picker-open\n\s+text: '目前瀏覽靜宜大學，選擇其他學校'/);
});

test('guest map lookup probes both directions without centering the picker off screen', () => {
  const map = readFileSync(new URL('../../apps/mobile/.maestro/flows/05_map.yaml', import.meta.url), 'utf8');
  const start = map.indexOf('# Choose this flow');
  const end = map.indexOf('select-nthu.yaml');
  assert.ok(start >= 0 && end > start);
  const lookup = map.slice(start, end);
  const probes = lookup.split(/\n(?=- )/).filter(step => step.startsWith('- repeat:'));
  assert.equal(probes.length, 2);
  for (const [index, step] of probes.entries()) {
    assert.match(step, /times: 4\b/);
    assert.match(step, /when:\n\s+notVisible:\n\s+id: school-picker-open/);
    assertLandingSwipe(step, index === 0 ? 'UP' : 'DOWN');
    assert.match(step, /waitForAnimationToEnd/);
  }
  assert.doesNotMatch(lookup, /centerElement: true/);
  assert.doesNotMatch(lookup, /scrollUntilVisible:|optional:/);
  assert.match(lookup, /extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/);
});

test('NTHU school picker is lifted out of the home-indicator band before tap', () => {
  const helper = readFileSync(new URL('../../apps/mobile/.maestro/helpers/select-nthu.yaml', import.meta.url), 'utf8');
  const steps = helper.split(/\n(?=- )/);
  const wait = steps.findIndex(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/m.test(step));
  const tap = steps.findIndex(step => /^- tapOn:\n\s+id: school-picker-open\n\s+enabled: true/m.test(step));
  const lift = steps.findIndex(step => LANDING_LIFT.test(step));
  assert.ok(lift >= 0 && wait > lift && tap > wait);
  assert.match(steps[tap], /retryTapIfNoChange: true/);
  assert.match(helper, /id: school-picker-search/);
  assert.doesNotMatch(helper, /optional:/);
});

test('data export lookup anchors on the signed-in account before target-aware scrolling', () => {
  const settings = readFileSync(new URL('../../apps/mobile/.maestro/flows/08_settings.yaml', import.meta.url), 'utf8');
  const start = settings.indexOf('# The account assertion above');
  // 2026.12 (M47/M48): 匯出我的資料 sits in 設定 › 隱私與資料 › 申請匯出與刪除資料.
  // The lookup still starts from the account anchor and ends at the export tap.
  const end = settings.indexOf('      - tapOn:\n          id: settings-export-data', start);
  assert.ok(start >= 0 && end > start);
  const lookup = settings.slice(start, end);
  const anchor = lookup.indexOf('id: settings-current-account');
  const privacy = lookup.indexOf('id: settings-privacy', anchor);
  const rights = lookup.indexOf('id: privacy-data-rights', privacy);
  const target = lookup.indexOf('id: settings-export-data\n                direction: DOWN', rights);
  assert.ok(anchor >= 0 && privacy > anchor && rights > privacy && target > rights);
  assert.match(lookup, /scrollUntilVisible:\n\s+element:\n\s+id: settings-privacy\n\s+direction: DOWN/);
  assert.match(lookup, /extendedWaitUntil:\n\s+visible:\n\s+id: data-rights/);
  assert.match(lookup, /when:\n\s+notVisible:\n\s+id: settings-export-data/);
  assert.match(lookup, /scrollUntilVisible:\n\s+element:\n\s+id: settings-current-account\n\s+direction: UP/);
  assert.match(lookup, /assertVisible:\n\s+id: settings-current-account/);
  assert.match(lookup, /scrollUntilVisible:\n\s+element:\n\s+id: settings-export-data\n\s+direction: DOWN/);
  assert.doesNotMatch(lookup, /centerElement:|optional:|direction: (?:UP|DOWN)\n\s+- waitForAnimationToEnd/);
  assert.match(lookup, /assertVisible:\n\s+id: settings-export-data/);
  assert.match(lookup, /assertVisible: '匯出我的資料'/);
  const after = settings.slice(end);
  assert.match(after, /tapOn:\n\s+id: settings-export-data/);
  assert.match(after, /extendedWaitUntil:\n\s+visible:\n\s+id: data-export-screen/);
  for (const id of ['data-export-screen', 'data-export-instructions', 'data-export-scope']) {
    assert.match(after, new RegExp('^- assertVisible:\\n\\s+id: ' + id + '$', 'm'));
  }
  assert.match(after, /assertVisible: '選擇內容，將資料保存到自己的裝置。'/);
  assert.match(after, /assertNotVisible:\n\s+id: settings-export-data/);
  assert.doesNotMatch(after, /optional:/);
});

test('guest map returns toward the map shortcut after campus selection without dropping source and return assertions', () => {
  const map = readFileSync(new URL('../../apps/mobile/.maestro/flows/05_map.yaml', import.meta.url), 'utf8');
  const after = map.slice(map.indexOf('- runFlow: ../helpers/select-nthu.yaml'));
  const landing = readFileSync(new URL('../../apps/mobile/src/screens/LoginLandingScreen.tsx', import.meta.url), 'utf8');
  assert.match(landing, /SchoolBrowsingControl variant="masthead"[\s\S]+testID="login-landing-scroll"[\s\S]+testID=\{`public-\$\{route\}/);
  assert.match(after, /scrollUntilVisible:\n\s+element:\n\s+id: public-Map\n\s+direction: DOWN/);
  assert.match(after, /- assertVisible:\n\s+id: public-Map/);
  assert.match(after, /- tapOn:\n\s+id: public-Map/);
  assert.match(after, /- extendedWaitUntil:\n\s+visible:\n\s+id: campus-map-screen/);
  assert.match(after, /校區位置\|尚無這所學校的地點資料\|校方地點資料暫時讀不到\|目前無法讀取校園地點/);
  assert.match(after, /- tapOn:\n\s+text: '返回'/);
  assert.match(after, /- extendedWaitUntil:\n\s+visible:\n\s+id: login-landing/);
  assert.doesNotMatch(after, /optional:/);
});
