/** What the campus-map skip condition of selectTools() changes on the calibration data.
 *
 *   node map-skip-study.mjs [--ref COMMIT] [--output FILE]
 *
 * The first version of the condition skipped the map reader whenever the request counted as a campus
 * lookup. The final one also asks that the rule layer lists the campus entry and that the runner reads
 * the map entry itself (see README, 選擇流程). This script bundles tools.ts twice, once as it is and once
 * with the earlier condition put back, and counts the difference on validation.jsonl and shift.jsonl.
 * It never reads the held-out set. `--ref` takes every source from that exact commit instead of the
 * working tree, so the count can be repeated on the commit the acceptance was measured on.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { gold } from './evaluate.mjs';
import { assistantDir, readJsonl, root } from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const toolsPath = assistantDir + '/tools.ts';
const FINAL = "  const routed: ToolRouterLabel[] = requested.includes('get_campus_info') && existing.includes('get_campus_info') &&\n" +
  "    campusInfoPrelude(question) === 'directions' ? ['campus_map'] : [];";
const EARLIER = "  const routed: ToolRouterLabel[] = requested.includes('get_campus_info') ? ['campus_map'] : [];";
// The predicates selectTools() decides with, read from the same bundle.
const EXPOSE = '\nexport { selectRuleTools as __rule, requestedToolDomains as __requested };\n';
const ENTRY = "export { selectTools, campusInfoPrelude, studyPlanSelect, scheduleIntent, personalSlotSelect, __rule, __requested } from './tools';\n" +
  "export { withoutDeclinedPlanning } from './planningIntent';\n";
const loaders = { '.ts': 'ts', '.tsx': 'tsx', '.js': 'js', '.mjs': 'js', '.json': 'json' };

async function load({ ref, earlier, outfile }) {
  await build({
    absWorkingDir: root,
    stdin: { contents: ENTRY, resolveDir: path.join(root, assistantDir), loader: 'ts' },
    outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent',
    alias: { '@campus/shared': path.join(root, 'packages/shared') },
    plugins: [{ name: 'sources', setup(builder) {
      builder.onLoad({ filter: /.*/ }, async (args) => {
        if (/(?:^|[\\/])node_modules(?:[\\/]|$)/.test(args.path)) return undefined;
        const relative = path.relative(root, args.path).split(path.sep).join('/');
        let contents = ref
          ? execFileSync('git', ['show', ref + ':' + relative], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString()
          : await readFile(args.path, 'utf8');
        if (relative === toolsPath) {
          if (!contents.includes(FINAL)) throw new Error('the final skip condition is not in ' + toolsPath);
          contents = (earlier ? contents.replace(FINAL, EARLIER) : contents) + EXPOSE;
        }
        return { contents, loader: loaders[path.extname(args.path)] };
      });
    } }],
  });
  return import(pathToFileURL(outfile).href);
}

const { values } = parseArgs({ options: { ref: { type: 'string' }, output: { type: 'string' } } });
if (values.ref !== undefined && !/^[a-f0-9]{40}$/.test(values.ref)) throw new Error('--ref must be an exact 40-character commit');
const scratch = await mkdtemp(path.join(os.tmpdir(), 'nuni-map-skip-'));
try {
  const now = await load({ ref: values.ref, earlier: false, outfile: path.join(scratch, 'final.mjs') });
  const before = await load({ ref: values.ref, earlier: true, outfile: path.join(scratch, 'earlier.mjs') });
  const same = (left, right) => left.length === right.length && left.every((name, index) => name === right[index]);
  const empty = () => ({ rows: 0, reachTheRouter: 0, skippedByEarlierCondition: 0, skippedByFinalCondition: 0, noLongerSkipped: 0,
    gainedMapReader: 0, gainedWhereRequired: 0, gainedWhereOptional: 0, gainedWhereNotNeeded: 0, lostAnyTool: 0, otherDifferences: 0 });
  const result = { format: 'nuni-retrieval-v5-map-skip-study-v1', sources: values.ref ?? 'working tree', heldoutUsed: false, files: {}, total: empty() };
  for (const file of ['data/validation.jsonl', 'data/shift.jsonl']) {
    const count = empty();
    for (const row of await readJsonl(path.join(here, file))) {
      count.rows += 1;
      const question = now.withoutDeclinedPlanning(row.text);
      const existing = now.__rule(question, false, 'pu');
      const requested = now.__requested(question, true, 'pu').map(([, name]) => name);
      const earlier = before.selectTools(row.text, false, 'pu');
      const final = now.selectTools(row.text, false, 'pu');
      const reaches = existing.includes('get_today_context') && !now.studyPlanSelect(question) && !now.scheduleIntent(question) &&
        !now.personalSlotSelect(question) && !requested.includes('get_notifications');
      const skippedBefore = reaches && requested.includes('get_campus_info');
      const skippedNow = skippedBefore && existing.includes('get_campus_info') && now.campusInfoPrelude(question) === 'directions';
      if (reaches) count.reachTheRouter += 1;
      if (skippedBefore) count.skippedByEarlierCondition += 1;
      if (skippedNow) count.skippedByFinalCondition += 1;
      if (!skippedBefore || skippedNow) { if (!same(earlier, final)) count.otherDifferences += 1; continue; }
      count.noLongerSkipped += 1;
      if (earlier.some((name) => !final.includes(name))) count.lostAnyTool += 1;
      if (final.includes('get_campus_map') && !earlier.includes('get_campus_map')) {
        count.gainedMapReader += 1;
        const { required, optional } = gold(row);
        if (required.includes('campus_map')) count.gainedWhereRequired += 1;
        else if (optional.includes('campus_map')) count.gainedWhereOptional += 1;
        else count.gainedWhereNotNeeded += 1;
      } else if (!same(earlier, final)) count.otherDifferences += 1;
    }
    result.files[file] = count;
    for (const key of Object.keys(count)) result.total[key] += count[key];
  }
  const text = JSON.stringify(result, null, 1) + '\n';
  if (values.output) await writeFile(path.resolve(values.output), text);
  process.stdout.write(text);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
