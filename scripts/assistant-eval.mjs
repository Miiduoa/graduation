#!/usr/bin/env node
/**
 * Scores the assistant against evals/assistant/cases.json.
 *
 *   pnpm eval:assistant            rules (what runs without a model)
 *   pnpm eval:assistant --model    also the model path (needs GROQ_API_KEY)
 *
 * Reports request-kind accuracy (web composer), intent accuracy and the number
 * of read questions routed to a write intent (must be 0). In GitHub Actions the
 * report is appended to the job summary. Exits 1 below the gates.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const args = new Set(process.argv.slice(2));
const GATES = { kind: 0.95, intent: 0.95 };

if (!existsSync(path.join(root, 'backend/functions/generated/shared/assistantRequestKind.js'))) {
  execFileSync(process.execPath, [path.join(root, 'scripts/build-functions-shared.cjs')], { stdio: 'inherit' });
}
const { cases } = JSON.parse(readFileSync(path.join(root, 'evals/assistant/cases.json'), 'utf8'));
const { assistantRequestKind } = await import(path.join(root, 'packages/shared/src/assistantRequestKind.ts'));
const { classifyIntent } = require(path.join(root, 'backend/functions/agent/classifyIntent.js'));
const { resolveIntent } = require(path.join(root, 'backend/functions/agent/modelIntent.js'));
const { getIntentWritePlan } = require(path.join(root, 'backend/functions/agent/intentWritePlan.js'));

const percent = (value) => `${(value * 100).toFixed(1)}%`;

async function scoreIntents(label, resolve) {
  const misses = [];
  const unsafe = [];
  let labelled = 0;
  const started = Date.now();
  for (const item of cases) {
    const name = (await resolve(item.q)).name;
    if (item.kind === 'read' && getIntentWritePlan(name)) unsafe.push(`${item.q} → ${name}`);
    if (!item.intent) continue;
    labelled += 1;
    if (name !== item.intent) misses.push(`${item.q}：預期 ${item.intent}，得到 ${name}`);
  }
  return {
    label,
    accuracy: (labelled - misses.length) / labelled,
    labelled,
    misses,
    unsafe,
    msPerCase: (Date.now() - started) / cases.length,
  };
}

const kindMisses = cases
  .filter((item) => assistantRequestKind(item.q) !== item.kind)
  .map((item) => `${item.q}：預期 ${item.kind}`);
const kindAccuracy = 1 - kindMisses.length / cases.length;

const runs = [
  await scoreIntents('規則（不含護欄）', async (q) => classifyIntent(q)),
  await scoreIntents('規則＋護欄（目前預設）', (q) => resolveIntent(q, { env: {} })),
];
if (args.has('--model')) {
  if (!process.env.GROQ_API_KEY) {
    console.error('--model needs GROQ_API_KEY.');
    process.exit(2);
  }
  const env = { ...process.env, ASSISTANT_INTENT_MODEL: 'groq' };
  runs.push(await scoreIntents('模型＋護欄（ASSISTANT_INTENT_MODEL=groq）', (q) => resolveIntent(q, { env })));
}

const lines = [
  '## 助理評測（evals/assistant/cases.json）',
  '',
  `題數：${cases.length}；標註意圖：${runs[0].labelled}`,
  '',
  '| 項目 | 正確率 | 查詢被導向寫入 | 每題耗時 |',
  '| --- | --- | --- | --- |',
  `| 讀／寫分類（意圖護欄） | ${percent(kindAccuracy)} | — | — |`,
  ...runs.map((run) =>
    `| 意圖：${run.label} | ${percent(run.accuracy)} | ${run.unsafe.length} | ${run.msPerCase.toFixed(1)} ms |`),
  '',
];
const details = [['讀／寫分類', kindMisses], ...runs.flatMap((run) => [
  [`${run.label}：答錯`, run.misses],
  [`${run.label}：查詢被導向寫入`, run.unsafe],
])].filter(([, items]) => items.length);
for (const [title, items] of details) {
  lines.push(`<details><summary>${title}（${items.length}）</summary>`, '', ...items.map((item) => `- ${item}`), '', '</details>', '');
}
const report = lines.join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);

const gated = runs.slice(1);
const failed = kindAccuracy < GATES.kind ||
  gated.some((run) => run.accuracy < GATES.intent || run.unsafe.length > 0);
if (failed && !args.has('--no-gate')) {
  console.error(`Below the gates (kind ≥ ${percent(GATES.kind)}, intent ≥ ${percent(GATES.intent)}, no read question routed to a write).`);
  process.exit(1);
}
