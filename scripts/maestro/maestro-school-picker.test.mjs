import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const flow = readFileSync(new URL('../../apps/mobile/.maestro/helpers/select-pu.yaml', import.meta.url), 'utf8');
const steps = flow.split(/\n(?=- )/);
const probes = steps.filter(step => step.startsWith('- repeat:'));

test('picker lookup waits in the sticky masthead without probing swipes or a home-indicator lift', () => {
  assert.equal(probes.length, 0);
  assert.doesNotMatch(flow, /^\s*- repeat:/m);
  assert.doesNotMatch(flow, /^\s*- scrollUntilVisible:/m);
  assert.doesNotMatch(flow, /centerElement: true/);
  assert.doesNotMatch(flow, /^\s*- swipe:/m);
  assert.doesNotMatch(flow, /start: 50%, 88%/);
  assert.doesNotMatch(flow, /end: 50%, 68%/);
  const wait = steps.findIndex(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/m.test(step));
  const open = steps.findIndex(step =>
    /^- retry:/.test(step)
    && /id: school-picker-open\n\s+enabled: true/.test(step),
  );
  assert.ok(wait >= 0 && open === wait + 1);
});

test('lookup still requires a visible enabled masthead picker, search retry, and exact selected school', () => {
  const wait = steps.findIndex(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/m.test(step));
  const open = steps.findIndex(step =>
    /^- retry:/.test(step)
    && /id: school-picker-open\n\s+enabled: true/.test(step)
    && /retryTapIfNoChange: true/.test(step)
    && /id: school-picker-search/.test(step),
  );
  const selection = steps.findIndex(step => /^- tapOn:\n\s+id: school-picker-option-pu/m.test(step));
  const searchGone = steps.findIndex(step => /^- extendedWaitUntil:\n\s+notVisible:\n\s+id: school-picker-search/m.test(step));
  const selectedWait = steps.findIndex(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open\n\s+text: '目前瀏覽靜宜大學，選擇其他學校'/m.test(step));
  const end = steps.at(-1);
  assert.ok(wait >= 0 && open === wait + 1);
  assert.equal(steps.findIndex(step => /^- swipe:\n\s+start: 50%, 88%\n\s+end: 50%, 68%/m.test(step)), -1);
  assert.match(steps[open], /maxRetries: 2/);
  assert.match(steps[open], /when:\n\s+notVisible:\n\s+id: school-picker-search/);
  assert.ok(selection > open && searchGone > selection && selectedWait > searchGone);
  assert.match(end, /^- assertVisible:\n\s+id: school-picker-open\n\s+text: '目前瀏覽靜宜大學，選擇其他學校'/);
  assert.doesNotMatch(end, /optional:/);
  assert.doesNotMatch(flow, /optional:/);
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

test('guest map waits for the masthead picker before selecting without probing swipes', () => {
  const map = readFileSync(new URL('../../apps/mobile/.maestro/flows/05_map.yaml', import.meta.url), 'utf8');
  const start = map.indexOf('# Choose this flow');
  const end = map.indexOf('select-nthu.yaml');
  assert.ok(start >= 0 && end > start);
  const lookup = map.slice(start, end);
  const probes = lookup.split(/\n(?=- )/).filter(step => step.startsWith('- repeat:'));
  assert.equal(probes.length, 0);
  assert.doesNotMatch(lookup, /^\s*- repeat:/m);
  assert.doesNotMatch(lookup, /centerElement: true/);
  assert.doesNotMatch(lookup, /scrollUntilVisible:|optional:/);
  assert.doesNotMatch(lookup, /^\s*- swipe:/m);
  assert.doesNotMatch(lookup, /start: 50%, 88%|end: 50%, 68%/);
  assert.match(lookup, /extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/);
});

test('NTHU school picker waits in the sticky masthead then taps without a home-indicator lift', () => {
  const helper = readFileSync(new URL('../../apps/mobile/.maestro/helpers/select-nthu.yaml', import.meta.url), 'utf8');
  const steps = helper.split(/\n(?=- )/);
  const wait = steps.findIndex(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/m.test(step));
  const tap = steps.findIndex(step => /^- tapOn:\n\s+id: school-picker-open\n\s+enabled: true/m.test(step));
  const lift = steps.findIndex(step => /^- swipe:\n\s+start: 50%, 88%\n\s+end: 50%, 68%/m.test(step));
  const selection = steps.findIndex(step => /^- tapOn:\n\s+id: school-picker-option-nthu/m.test(step));
  const searchGone = steps.findIndex(step => /^- extendedWaitUntil:\n\s+notVisible:\n\s+id: school-picker-search/m.test(step));
  const end = steps.at(-1);
  assert.equal(lift, -1);
  assert.doesNotMatch(helper, /^\s*- repeat:/m);
  assert.doesNotMatch(helper, /^\s*- scrollUntilVisible:/m);
  assert.doesNotMatch(helper, /centerElement: true/);
  assert.ok(wait >= 0 && tap === wait + 1);
  assert.match(steps[tap], /retryTapIfNoChange: true/);
  assert.match(helper, /id: school-picker-search/);
  assert.ok(selection > tap && searchGone > selection);
  assert.match(end, /^- assertVisible:\n\s+id: school-picker-open\n\s+text: '目前瀏覽國立清華大學，選擇其他學校'/);
  assert.doesNotMatch(end, /optional:/);
  assert.doesNotMatch(helper, /optional:/);
});

test('data export lookup anchors on the signed-in account before target-aware scrolling', () => {
  const settings = readFileSync(new URL('../../apps/mobile/.maestro/flows/08_settings.yaml', import.meta.url), 'utf8');
  const start = settings.indexOf('# The account assertion above');
  const end = settings.indexOf('      - tapOn:', start);
  assert.ok(start >= 0 && end > start);
  const lookup = settings.slice(start, end);
  const anchor = lookup.indexOf('id: settings-current-account');
  const target = lookup.indexOf('id: settings-export-data', anchor);
  assert.ok(anchor >= 0 && target > anchor);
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

test('guest map scrolls down toward the map shortcut after campus selection without dropping source and return assertions', () => {
  const map = readFileSync(new URL('../../apps/mobile/.maestro/flows/05_map.yaml', import.meta.url), 'utf8');
  const after = map.slice(map.indexOf('- runFlow: ../helpers/select-nthu.yaml'));
  assert.match(after, /scrollUntilVisible:\n\s+element:\n\s+id: public-Map\n\s+direction: DOWN/);
  assert.match(after, /- assertVisible:\n\s+id: public-Map/);
  assert.match(after, /- tapOn:\n\s+id: public-Map/);
  assert.match(after, /- extendedWaitUntil:\n\s+visible:\n\s+id: campus-map-screen/);
  assert.match(after, /校區位置\|尚未提供校園地點\|目前無法讀取校園地點/);
  assert.match(after, /- tapOn:\n\s+text: '返回'/);
  assert.match(after, /- extendedWaitUntil:\n\s+visible:\n\s+id: login-landing/);
  assert.doesNotMatch(after, /optional:/);
});
