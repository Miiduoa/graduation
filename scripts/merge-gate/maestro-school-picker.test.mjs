import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const flow = readFileSync(new URL('../../apps/mobile/.maestro/helpers/select-pu.yaml', import.meta.url), 'utf8');
const steps = flow.split(/\n(?=- )/);
const probes = steps.filter(step => step.startsWith('- repeat:'));

test('picker lookup probes both directions without aborting or moving a visible target', () => {
  assert.equal(probes.length, 4);
  assert.doesNotMatch(flow, /^\s*- scrollUntilVisible:/m);
  for (const [index, step] of probes.entries()) {
    assert.match(step, /times: 4\b/);
    assert.match(step, /when:\n\s+notVisible:\n\s+id: school-picker-open/);
    assert.match(step, new RegExp('direction: ' + (index % 2 === 0 ? 'UP' : 'DOWN')));
    assert.match(step, /waitForAnimationToEnd/);
    if (index >= 2) assert.match(step, /text: '目前瀏覽靜宜大學，選擇其他學校'/);
    else assert.doesNotMatch(step, /text:/);
  }
});

test('lookup still requires real picker, enabled tap and exact selected school', () => {
  const wait = steps.findIndex(step => /^- extendedWaitUntil:\n\s+visible:\n\s+id: school-picker-open/m.test(step));
  const tap = steps.findIndex(step => /^- tapOn:\n\s+id: school-picker-open\n\s+enabled: true/m.test(step));
  const selection = steps.findIndex(step => /^- tapOn:\n\s+id: school-picker-option-pu/m.test(step));
  const end = steps.at(-1);
  assert.ok(wait > steps.indexOf(probes[1]) && tap > wait);
  assert.ok(selection > tap && steps.indexOf(probes[2]) > selection);
  assert.match(end, /^- assertVisible:\n\s+id: school-picker-open\n\s+text: '目前瀏覽靜宜大學，選擇其他學校'/);
  assert.doesNotMatch(end, /optional:/);
});
