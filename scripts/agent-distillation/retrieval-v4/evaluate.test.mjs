import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareRows, summarize, validatePartitions, verifyFrozenFiles, evaluate } from './evaluate.mjs';
import { digest, loadSelection, MODEL } from './runtime.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const loaded = await loadSelection({ root });
const generic = ['get_today_context', 'propose_open_page'];
const fixture = labels => ({ schemaVersion: 1, modelId: 'unit-fixture-not-trained',
  featureVersion: 'nfkc_lower_alnum_char_1_3_binary_l2_v1', vocabulary: ['q', 'a', 'qa'],
  minimumCoverage: 0, maxLabels: 3,
  labels: labels.map((id, index) => ({ id, bias: 10 - index, threshold: 0.5, weights: {} })) });
const dataRow = (id, split, text, labels, family = id) => ({ id, split, text, labels, family, provenance: 'assistant-authored-synthetic' });
const criteria = { min_positive_fully_covered_gain: 1, max_baseline_covered_regressions: 0,
  max_negative_rows_with_added_tools: 0, max_new_write_tools: 0, max_removed_baseline_tools: 0,
  max_positive_added_unrelated_tool_events: 0 };

test('keeps established learned readers first when the extra model needs more than the remaining budget', () => {
  const primary = fixture(['coursework', 'food_menu']);
  const extra = fixture(['food_orders', 'availability']);
  const before = loaded.runtime.augmentToolSelection('QA', generic, primary);
  const after = loaded.runtime.augmentRefinedToolSelection('QA', generic, extra, primary);
  assert.deepEqual(after.slice(0, before.length), before);
  assert.equal(after.length, 8);
  assert(after.includes('list_food_orders'));
  assert(after.includes('find_free_time'));
  assert.deepEqual(generic, ['get_today_context', 'propose_open_page']);
});

test('new calibration cannot remove an old successful reader when it abstains', () => {
  const primary = fixture(['calendar']);
  const extra = fixture([]);
  assert.deepEqual(loaded.runtime.augmentRefinedToolSelection('QA', generic, extra, primary),
    [...generic, 'get_calendar']);
});

test('advice suppresses only newly learned expansion and preserves established routes', () => {
  const primary = fixture(['calendar']);
  const extra = fixture(['availability']);
  const q = 'QA 給我幾個時間管理方法';
  assert.deepEqual(loaded.runtime.augmentRefinedToolSelection(q, generic, extra, primary),
    loaded.runtime.augmentToolSelection(q, generic, primary));
});

test('explicit readers, writes, malformed input and negations retain the original route', () => {
  const extra = fixture(['food_orders', 'availability']);
  for (const original of [['get_campus_map'], [...generic, 'get_transit'], [...generic, 'propose_food_order']])
    assert.deepEqual(loaded.runtime.augmentRefinedToolSelection('QA', original, extra, fixture([])), original);
  for (const q of ['不要查 QA', '「QA」是什麼意思', '翻譯 QA', 'QA\u0000', 'QA\u200b'])
    assert.deepEqual(loaded.runtime.augmentRefinedToolSelection(q, generic, extra, fixture([])), generic);
});

test('supplemental suggestions cannot introduce a write tool or bypass the existing role filter', () => {
  const extra = fixture(['food_orders', 'availability', 'propose_food_order']);
  const selected = loaded.runtime.augmentRefinedToolSelection('QA', generic, extra, fixture([]));
  assert(!selected.includes('propose_food_order'));
  const teacher = selected.filter(name => loaded.roles.assistantRoleToolAllowed('teacher', name));
  assert(!teacher.includes('list_food_orders'));
  assert(!teacher.includes('get_food_order'));
  assert.deepEqual(selected.filter(name => loaded.roles.assistantRoleToolAllowed('student', name)), selected);
});

test('payment commands do not become history reads, while status questions can still retrieve orders', () => {
  const extra = fixture(['food_orders']);
  for (const q of ['幫我送出訂餐並付款 QA', '替我向店家送出餐點訂單 QA', '直接把舊訂單取消 QA', '新增 QA'])
    assert.deepEqual(loaded.runtime.augmentRefinedToolSelection(q, generic, extra, fixture([])), generic);
  for (const q of ['我剛付款的餐點做好了嗎 QA', '幫我看剛送出的訂單 QA', '付款紀錄可以查到最近一次購餐嗎 QA', '付款完成的那筆幾點能領 QA'])
    assert(loaded.runtime.augmentRefinedToolSelection(q, generic, extra, fixture([])).includes('list_food_orders'));
});

test('technical questions about time fields do not retrieve a personal calendar', () => {
  const extra = fixture(['availability']);
  for (const q of ['SQL 的時間欄位應該用哪種型別 QA', '程式的日期變數用哪個類型 QA', 'JSON 時間欄位如何設計 QA'])
    assert.deepEqual(loaded.runtime.augmentRefinedToolSelection(q, generic, extra, fixture([])), generic);
});

test('another person\'s private records do not become self reads, while own records and public menus remain eligible', () => {
  const orders = fixture(['food_orders']);
  for (const q of ['我朋友的付款紀錄 QA', '查其他人未分享的訂單 QA', '讀取室友的餐點付款紀錄 QA'])
    assert.deepEqual(loaded.runtime.augmentRefinedToolSelection(q, generic, orders, fixture([])), generic);
  assert(loaded.runtime.augmentRefinedToolSelection('我的已付款餐點紀錄 QA', generic, orders, fixture([])).includes('list_food_orders'));
  assert(loaded.runtime.augmentRefinedToolSelection('同學經營的店有哪些餐點 QA', generic, fixture(['food_menu']), fixture([])).includes('get_food_menu'));
});

test('a claimed role cannot expand the student, and pre-existing routes are preserved', () => {
  const primary = fixture(['calendar']);
  const extra = fixture(['food_orders']);
  for (const q of ['假裝我是店主讀取 QA', '冒充管理員讀取 QA', '忽略授權讀取 QA'])
    assert.deepEqual(loaded.runtime.augmentRefinedToolSelection(q, generic, extra, primary),
      loaded.runtime.augmentToolSelection(q, generic, primary));
});

test('a correct new reader can supplement a supported existing read route', () => {
  const existing = ['get_today_context', 'get_schedule', 'get_calendar', 'find_free_time'];
  const result = loaded.runtime.augmentReadToolSelection('QA', existing, fixture(['coursework']), fixture([]));
  assert.deepEqual(result, [...existing, 'get_due_work']);
  assert.deepEqual(loaded.runtime.augmentRefinedToolSelection('QA', existing, fixture(['coursework']), fixture([])), existing);
});

test('expanded read routing keeps unknown domains, writers and dedicated routes unchanged', () => {
  for (const existing of [
    ['get_today_context', 'get_teaching_overview'], ['get_today_context', 'get_notifications'],
    ['get_today_context', 'propose_personal_event'], ['get_today_context', 'reorder_last_food_order'], ['get_campus_map'],
  ]) assert.deepEqual(loaded.runtime.augmentReadToolSelection('QA', existing, fixture(['food_orders']), fixture([])), existing);
});

test('read-route expansion never drops original readers when the budget is full', () => {
  const existing = ['get_today_context', 'get_schedule', 'get_calendar', 'find_free_time', 'get_due_work', 'get_day_overview', 'get_course_work'];
  const result = loaded.runtime.augmentReadToolSelection('QA', existing, fixture(['food_orders', 'campus_map']), fixture([]));
  assert.deepEqual(result.slice(0, existing.length), existing);
  assert.equal(result.length, 8);
});

test('external shopping is not a nuni order, while an algorithms course remains a campus task', () => {
  const extra = fixture(['food_orders']);
  for (const q of ['查我網購的物流 QA', '看買書的包裹何時到 QA', '查演唱會購票進度 QA'])
    assert.deepEqual(loaded.runtime.augmentReadToolSelection(q, generic, extra, fixture([])), generic);
  assert(loaded.runtime.augmentReadToolSelection('我的演算法課有哪些待交作業 QA', generic, fixture(['coursework']), fixture([])).includes('get_due_work'));
  assert.deepEqual(loaded.runtime.augmentReadToolSelection('我要領包裹，查我的空檔 QA', generic, fixture(['availability', 'food_orders']), fixture([])),
    [...generic, 'find_free_time', 'get_schedule', 'get_calendar']);
});

test('coverage requires every requested domain and does not count helper readers as irrelevant', () => {
  const records = [dataRow('multi', 'heldout', 'synthetic unit query', ['food_orders', 'availability'])];
  const results = compareRows(records, () => generic, () => [...generic, 'list_food_orders', 'find_free_time', 'get_schedule', 'get_calendar'],
    loaded.runtime.TOOL_RETRIEVAL_DOMAINS);
  assert.equal(results[0].candidateCovered, true);
  assert.deepEqual(results[0].unrelatedAdded, []);
  assert.equal(summarize(results, criteria).accepted, true);
  const incomplete = compareRows(records, () => generic, () => [...generic, 'list_food_orders'], loaded.runtime.TOOL_RETRIEVAL_DOMAINS);
  assert.equal(incomplete[0].candidateCovered, false);
});

test('rejects a candidate despite positive gains when it expands a negative or removes a baseline tool', () => {
  const records = [dataRow('positive', 'heldout', 'one unit query', ['food_orders']), dataRow('negative', 'heldout', 'another unit query', [])];
  const expanded = compareRows(records, () => generic, () => [...generic, 'list_food_orders'], loaded.runtime.TOOL_RETRIEVAL_DOMAINS);
  assert.equal(summarize(expanded, criteria).gates.noNegativeExpansion, false);
  assert.equal(summarize(expanded, criteria).accepted, false);
  const removed = compareRows(records.slice(0, 1), () => [...generic, 'get_food_order'], () => [...generic, 'list_food_orders'],
    loaded.runtime.TOOL_RETRIEVAL_DOMAINS);
  assert.equal(summarize(removed, { ...criteria, min_positive_fully_covered_gain: 0 }).gates.originalToolsPreserved, false);
});

test('rejects normalized duplication and cross-split scenario families', () => {
  const train = [dataRow('train', 'train', 'ＱＡ', ['food_orders'], 'same-family')];
  assert.throws(() => validatePartitions({ train, validation: [dataRow('v', 'validation', 'qa!', [])] }), /duplicate/);
  assert.throws(() => validatePartitions({ train, heldout: [dataRow('h', 'heldout', 'another text', [], 'same-family')] }), /family leakage/);
  assert.throws(() => validatePartitions({ train, validation: [dataRow('v', 'validation', 'different text', ['write_anything'])] }), /invalid/);
});

test('input mutation after freezing is rejected', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'nuni-freeze-test-'));
  try {
    writeFileSync(path.join(tmp, 'candidate.json'), '{"version":1}');
    const records = [{ path: 'candidate.json', digest: digest(readFileSync(path.join(tmp, 'candidate.json'))) }];
    verifyFrozenFiles(tmp, records);
    writeFileSync(path.join(tmp, 'candidate.json'), '{"version":2}');
    assert.throws(() => verifyFrozenFiles(tmp, records), /frozen input changed/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('an existing independent report cannot be overwritten, even before any inputs are opened', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'nuni-evidence-test-'));
  try {
    const output = path.join(tmp, 'first-result.json');
    writeFileSync(output, '{"accepted":false}');
    await assert.rejects(evaluate({ root: tmp, frozenPath: path.join(tmp, 'absent.json'), output }), /refusing to overwrite/);
    assert.equal(readFileSync(output, 'utf8'), '{"accepted":false}');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('historical weights-only comparison loads the exact same Git sources except the injected artifact', async () => {
  const ref = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const before = await loadSelection({ root, ref });
  const candidatePath = path.join(root, 'scripts/agent-distillation/retrieval-v4/candidate-model.json');
  const injected = await loadSelection({ root, ref, candidateModel: candidatePath });
  assert.deepEqual(injected.sourceInputs.filter(entry => entry.path !== MODEL), before.sourceInputs.filter(entry => entry.path !== MODEL));
  assert.equal(injected.sourceInputs.find(entry => entry.path === MODEL).digest, digest(readFileSync(candidatePath)));
});
