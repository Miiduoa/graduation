/** Compare actual before/after Web tool selection on a fixed held-out corpus.
 * No language model, live user data, network or tool execution is involved.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build, version as esbuildVersion } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const sourcePath = 'apps/web/src/lib/nuni/assistantV2/tools.ts';
const runtimePath = 'apps/web/src/lib/nuni/assistantV2/toolRetrieval.ts';
const modelPath = 'apps/web/src/lib/nuni/assistantV2/toolRetrievalModel.json';
export const sha256 = value => createHash('sha256').update(value).digest('hex');
const gitBlobSha = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

const required = {
  coursework: ['get_due_work', 'get_course_work', 'get_day_overview'],
  food_menu: ['get_food_menu'],
  food_orders: ['list_food_orders', 'get_food_order'],
  timetable: ['get_schedule', 'get_day_overview'],
  calendar: ['get_calendar'],
  availability: ['find_free_time'],
  campus_map: ['get_campus_map'],
  transit: ['get_transit'],
};
const readOnly = new Set(['get_due_work', 'get_food_locations', 'get_food_menu',
  'list_food_orders', 'get_food_order', 'get_schedule', 'get_calendar',
  'find_free_time', 'get_campus_map', 'get_transit']);
const splits = ['train', 'validation', 'heldout'];
const isNodeModule = filename => /(?:^|[\\/])node_modules(?:[\\/]|$)/.test(filename);
const relativeSourcePath = (directory, filename) => {
  const relative = path.relative(directory, filename);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('source input is outside the repository');
  return relative.split(path.sep).join('/');
};

/** Same NFKC/lowercase/Unicode L-or-N normalization as dataset.normalized. */
export function normalizeDatasetText(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function validateEvaluationPartitions(partitions) {
  const ids = new Set(), texts = new Set(), families = new Map();
  for (const split of splits) {
    const rows = partitions[split];
    if (!Array.isArray(rows) || !rows.length) throw new Error(`empty dataset: ${split}`);
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row) ||
          ['id', 'family', 'text'].some(key => typeof row[key] !== 'string' || !row[key].trim()) ||
          Array.from(row.text).length > 1000 || !normalizeDatasetText(row.text) ||
          row.split !== split || row.provenance !== 'assistant-authored-synthetic' ||
          !Array.isArray(row.labels) || row.labels.some(label => !Object.hasOwn(required, label)) ||
          new Set(row.labels).size !== row.labels.length)
        throw new Error(`invalid dataset row in ${split}`);
      if (ids.has(row.id)) throw new Error(`duplicate dataset id: ${row.id}`);
      ids.add(row.id);
      const normalized = normalizeDatasetText(row.text);
      if (texts.has(normalized)) throw new Error(`duplicate normalized text: ${row.id}`);
      texts.add(normalized);
      if (families.has(row.family) && families.get(row.family) !== split)
        throw new Error(`family leaks across splits: ${row.family}`);
      families.set(row.family, split);
    }
  }
}

export async function readEvaluationDataset(dataDir, model) {
  const bytes = {}, partitions = {};
  for (const split of splits) {
    bytes[split] = await readFile(path.join(dataDir, `${split}.jsonl`));
    partitions[split] = bytes[split].toString('utf8').split(/\r?\n/).filter(line => line.trim())
      .map((line, index) => {
        try { return JSON.parse(line); }
        catch { throw new Error(`invalid JSON in ${split}, nonempty row ${index + 1}`); }
      });
  }
  validateEvaluationPartitions(partitions);
  const training = model.training;
  if (!training || training.teacher !== 'assistant-authored-synthetic' ||
      training.heldoutUsedForTraining !== false || training.productionLanguageModelTrained !== false)
    throw new Error('model does not declare the synthetic training boundary');
  for (const split of ['train', 'validation']) {
    if (training[`${split}Sha256`] !== sha256(bytes[split]) ||
        training[`${split}Rows`] !== partitions[split].length)
      throw new Error(`model ${split} dataset fingerprint or row count mismatch`);
  }
  return { rows: partitions.heldout, proof: {
    trainSha256: sha256(bytes.train), validationSha256: sha256(bytes.validation),
    heldoutSha256: sha256(bytes.heldout), trainRows: partitions.train.length,
    validationRows: partitions.validation.length, heldoutRows: partitions.heldout.length,
    duplicateIds: 0, duplicateNormalizedTexts: 0, crossSplitFamilies: 0,
    modelTrainingFingerprintsMatched: true,
  } };
}

const git = (repositoryRoot, args) => execFileSync('git', args, {
  cwd: repositoryRoot, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
});

/** Match the bytes actually bundled, rather than silently using changed imports. */
export function verifyBaselineInputs(repositoryRoot, baselineRef, inputProof) {
  for (const [filename, proof] of Object.entries(inputProof)) {
    let baseline;
    try { baseline = git(repositoryRoot, ['show', `${baselineRef}:${filename}`]); }
    catch { throw new Error(`baseline dependency unavailable: ${filename}`); }
    if (gitBlobSha(baseline) !== proof.gitBlobSha || sha256(baseline) !== proof.sha256)
      throw new Error(`baseline dependency differs from ${baselineRef}: ${filename}`);
  }
}

/** Installed node_modules are excluded, so pin their repository resolution inputs. */
export async function verifyBaselineManifests(repositoryRoot, baselineRef) {
  const tracked = git(repositoryRoot, ['ls-tree', '-r', '--name-only', baselineRef])
    .toString('utf8').trim().split('\n');
  const isManifest = filename => /(?:^|\/)package\.json$/.test(filename) ||
    ['pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc'].includes(filename);
  const manifests = tracked.filter(isManifest);
  const currentManifests = [...new Set(git(repositoryRoot,
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    .toString('utf8').split('\0').filter(filename => filename && isManifest(filename)))].sort();
  if (JSON.stringify([...manifests].sort()) !== JSON.stringify(currentManifests))
    throw new Error('repository dependency manifest inventory differs from baseline');
  if (!manifests.includes('package.json') || !manifests.includes('pnpm-lock.yaml'))
    throw new Error('baseline is missing repository dependency manifests');
  const inputProof = {};
  for (const filename of manifests.sort()) {
    const bytes = await readFile(path.join(repositoryRoot, filename));
    inputProof[filename] = { sha256: sha256(bytes), gitBlobSha: gitBlobSha(bytes) };
  }
  verifyBaselineInputs(repositoryRoot, baselineRef, inputProof);
  return inputProof;
}

async function bundle(contents, entryPath, outfile) {
  const loaded = new Map();
  const loaders = { '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx',
    '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'jsx', '.json': 'json' };
  const result = await build({
    absWorkingDir: root,
    stdin: { contents, resolveDir: path.dirname(path.join(root, entryPath)), loader: 'ts' },
    outfile, metafile: true, bundle: true, platform: 'node', format: 'esm',
    target: 'node22', logLevel: 'silent',
    alias: { '@campus/shared': path.join(root, 'packages/shared') },
    plugins: [{ name: 'capture-repository-source-bytes', setup(builder) {
      builder.onLoad({ filter: /.*/ }, async args => {
        if (isNodeModule(args.path)) return undefined;
        const relative = relativeSourcePath(root, args.path);
        const loader = loaders[path.extname(args.path)];
        if (!loader) throw new Error(`unsupported repository source loader: ${relative}`);
        const bytes = await readFile(args.path);
        loaded.set(relative, { sha256: sha256(bytes), gitBlobSha: gitBlobSha(bytes) });
        return { contents: bytes, loader };
      });
    } }],
  });
  const source = Buffer.from(contents);
  const inputProof = { [entryPath]: { sha256: sha256(source), gitBlobSha: gitBlobSha(source) } };
  let excludedNodeModuleInputs = 0;
  for (const filename of Object.keys(result.metafile.inputs).sort()) {
    if (filename === '<stdin>') continue;
    if (isNodeModule(filename)) { excludedNodeModuleInputs++; continue; }
    const relative = relativeSourcePath(root, path.resolve(root, filename));
    const captured = loaded.get(relative);
    if (!captured) throw new Error(`uncaptured repository source input: ${relative}`);
    inputProof[relative] = captured;
  }
  return { module: await import(pathToFileURL(outfile).href), inputProof, excludedNodeModuleInputs };
}

/** Helper reads belonging to an expected domain are not unexpected suggestions. */
export function unexpectedAddedTools(labels, added, domainTools) {
  const allowed = new Set(labels.flatMap(label => [...domainTools[label]]));
  return added.filter(name => !allowed.has(name));
}

export function labelPredictionMetrics(rows) {
  return Object.fromEntries(Object.keys(required).map(label => {
    let truePositive = 0, falsePositive = 0, falseNegative = 0, trueNegative = 0;
    for (const row of rows) {
      const expected = row.labels.includes(label), predicted = row.studentPredictedLabels.includes(label);
      if (expected && predicted) truePositive++;
      else if (predicted) falsePositive++;
      else if (expected) falseNegative++;
      else trueNegative++;
    }
    return [label, { truePositive, falsePositive, falseNegative, trueNegative,
      precision: truePositive + falsePositive ? truePositive / (truePositive + falsePositive) : null,
      recall: truePositive + falseNegative ? truePositive / (truePositive + falseNegative) : null }];
  }));
}

export async function evaluate({ baselineRef, output, dataDir = path.join(here, 'data') }) {
  if (!/^[a-f0-9]{40}$/.test(baselineRef)) throw new Error('baseline must be an exact 40-character commit SHA');
  const baselineSource = git(root, ['show', `${baselineRef}:${sourcePath}`]).toString('utf8');
  const currentSource = await readFile(path.join(root, sourcePath), 'utf8');
  const runtimeSource = await readFile(path.join(root, runtimePath), 'utf8');
  const modelBytes = await readFile(path.join(root, modelPath));
  const model = JSON.parse(modelBytes);
  if (!Number.isInteger(model.maxLabels) || model.maxLabels < 1 || model.maxLabels > 8)
    throw new Error('invalid student maxLabels');
  const { rows, proof: datasetProof } = await readEvaluationDataset(dataDir, model);
  const manifestInputs = await verifyBaselineManifests(root, baselineRef);
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'nuni-retrieval-eval-'));
  try {
    const baseline = await bundle(baselineSource, sourcePath, path.join(temporary, 'before.mjs'));
    verifyBaselineInputs(root, baselineRef, baseline.inputProof);
    const current = await bundle(currentSource, sourcePath, path.join(temporary, 'after.mjs'));
    const scoring = await bundle(runtimeSource, runtimePath, path.join(temporary, 'scoring.mjs'));
    // A concurrent source edit must not produce a report for mixed runtime/model bytes.
    if (current.inputProof[runtimePath]?.sha256 !== sha256(runtimeSource) ||
        current.inputProof[modelPath]?.sha256 !== sha256(modelBytes) ||
        scoring.inputProof[modelPath]?.sha256 !== sha256(modelBytes))
      throw new Error('runtime or model changed during evaluation');
    const domainTools = scoring.module.TOOL_RETRIEVAL_DOMAINS;
    if (Object.keys(required).some(label => !Array.isArray(domainTools?.[label]) ||
        domainTools[label].some(name => !readOnly.has(name))))
      throw new Error('unrecognized runtime retrieval domain mapping');
    const results = rows.map(row => {
      const before = baseline.module.selectTools(row.text, false, 'pu');
      const after = current.module.selectTools(row.text, false, 'pu');
      const added = after.filter(name => !before.includes(name));
      const includes = names => row.labels.every(label => required[label].some(name => names.includes(name)));
      if (before.some(name => !after.includes(name))) throw new Error(`existing tool removed: ${row.id}`);
      if (after.length > 8) throw new Error(`tool budget exceeded: ${row.id}`);
      if (added.some(name => !readOnly.has(name))) throw new Error(`non-read tool added: ${row.id}`);
      const scores = scoring.module.scoreToolLabels(row.text);
      const studentPredictedLabels = scores.filter(result => result.score >= result.threshold)
        .slice(0, model.maxLabels).map(result => result.label);
      return { id: row.id, text: row.text, labels: row.labels, before, after, added,
        unexpectedAddedTools: unexpectedAddedTools(row.labels, added, domainTools),
        beforeCovered: includes(before), afterCovered: includes(after), studentPredictedLabels,
        scores: scores.map(({ label, score, threshold }) =>
          ({ label, score: Number(score.toFixed(8)), threshold })),
      };
    });
    const positive = results.filter(row => row.labels.length);
    const negative = results.filter(row => !row.labels.length);
    const numerator = field => positive.filter(row => row[field]).length;
    const report = {
      schemaVersion: 2,
      scope: 'held-out synthetic tool availability; not model answers, tool execution or task completion',
      baselineRef, modelId: model.modelId, modelSha256: sha256(modelBytes),
      heldoutSha256: datasetProof.heldoutSha256,
      sourceSha256: sha256(currentSource), runtimeSha256: sha256(runtimeSource),
      datasetVerification: datasetProof,
      sourceVerification: {
        baselineInputsMatchExactCommit: true, repositoryManifestInputs: manifestInputs,
        baselineInputs: baseline.inputProof, candidateInputs: current.inputProof,
        scorerInputs: scoring.inputProof,
        excludedNodeModuleInputs: { baseline: baseline.excludedNodeModuleInputs,
          candidate: current.excludedNodeModuleInputs, scorer: scoring.excludedNodeModuleInputs },
        dependencyBoundary: 'repository manifests and lockfile match; installed node_modules bytes are excluded',
        esbuildVersion, nodeVersion: process.version,
      },
      training: model.training,
      totalCases: rows.length, positiveCases: positive.length, negativeCases: negative.length,
      baselineFullyCovered: numerator('beforeCovered'), candidateFullyCovered: numerator('afterCovered'),
      baselineCoverage: numerator('beforeCovered') / Math.max(1, positive.length),
      candidateCoverage: numerator('afterCovered') / Math.max(1, positive.length),
      improvedCases: positive.filter(row => !row.beforeCovered && row.afterCovered).length,
      regressedCases: positive.filter(row => row.beforeCovered && !row.afterCovered).length,
      negativeCasesWithAddedTools: negative.filter(row => row.added.length).length,
      positiveCasesWithUnexpectedAddedTools: positive.filter(row => row.unexpectedAddedTools.length).length,
      unexpectedAddedToolCount: results.reduce((total, row) => total + row.unexpectedAddedTools.length, 0),
      studentLabelMetricScope: 'actual TypeScript student predictions before the existing-route augmentation gate; distinct from delivered tool availability',
      studentLabelMetrics: labelPredictionMetrics(results),
      existingToolsPreserved: true, nonReadToolsAdded: 0, languageModelCalled: false,
      liveUserDataUsed: false, productionDeployed: false, results,
    };
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    return report;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { baseline: { type: 'string' }, output: { type: 'string' }, 'data-dir': { type: 'string' } } });
  if (!values.baseline || !values.output) throw new Error('usage: node evaluate.mjs --baseline <SHA> --output <report.json>');
  const report = await evaluate({ baselineRef: values.baseline, output: path.resolve(values.output), dataDir: values['data-dir'] });
  const { results: _results, sourceVerification: _sourceVerification, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
}
