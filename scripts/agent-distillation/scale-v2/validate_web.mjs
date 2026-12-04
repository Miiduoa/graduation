/** Check synthetic training/evaluation calls against the real Web validator.
 * Never invokes a tool executor or reads a user's data.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build, version as esbuildVersion } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const sourceDigest = value => `sha256:${sha256(value)}`;
const recordedSourceInputs = inputs => Object.entries(inputs).map(([filePath, digest]) => ({ path: filePath, digest }));
const canonical = value => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};
const { values } = parseArgs({ options: {
  'corpus-manifest': { type: 'string' }, heldout: { type: 'string' },
  'heldout-manifest': { type: 'string' }, output: { type: 'string' },
} });
if (!values.output || (!values['corpus-manifest'] && !values.heldout))
  throw new Error('Provide --output and at least one corpus or heldout input');
if (Boolean(values.heldout) !== Boolean(values['heldout-manifest']))
  throw new Error('Heldout data and its frozen manifest must be provided together');

const temporary = await mkdtemp(path.join(tmpdir(), 'nuni-training-contract-'));
const sourceInputs = {};
const inputs = {};
let trajectories = 0, heldoutCases = 0, calls = 0, expectedCalls = 0, declaredSchemas = 0;
const names = {};
try {
  const outfile = path.join(temporary, 'validator.mjs');
  await build({
    absWorkingDir: root, stdin: {
      contents: 'export { schemas, validateTool } from "./apps/web/src/lib/nuni/assistantV2/tools.ts";',
      loader: 'ts', resolveDir: root,
    }, outfile, bundle: true, format: 'esm', platform: 'node', target: 'node22',
    logLevel: 'silent', alias: { '@campus/shared': path.join(root, 'packages/shared') },
    plugins: [{ name: 'bind-validator-inputs', setup(builder) {
      builder.onLoad({ filter: /\.(ts|tsx|js|mjs|json)$/ }, async args => {
        const relative = path.relative(root, args.path).split(path.sep).join('/');
        if (relative.startsWith('../') || relative.includes('/node_modules/') || relative.startsWith('node_modules/'))
          throw new Error('Validator must use only repository source inputs');
        const bytes = await readFile(args.path);
        sourceInputs[relative] = sourceDigest(bytes);
        const extension = path.extname(args.path).slice(1);
        return { contents: bytes, loader: extension === 'mjs' ? 'js' : extension };
      });
    } }],
  });
  const { schemas, validateTool } = await import(pathToFileURL(outfile).href);
  const nativePath = 'backend/ai-server/training/native_read_tools.json';
  const nativeBytes = await readFile(path.join(root, nativePath));
  const nativeSchemas = JSON.parse(nativeBytes);
  const nativeNames = new Set(nativeSchemas.map(tool => tool.function.name));
  if (canonical(nativeSchemas) !== canonical(schemas([...nativeNames])))
    throw new Error('Native history catalog differs from actual Web schemas');
  sourceInputs[nativePath] = sourceDigest(nativeBytes);

  function validateRow(row, isHeldout) {
    if (row.provenance !== 'assistant-authored-synthetic') throw new Error('Untrusted data provenance');
    const declared = row.tools.map(tool => tool.function.name);
    if (!declared.length || new Set(declared).size !== declared.length)
      throw new Error('Invalid declared tool inventory');
    if (canonical(row.tools) !== canonical(schemas(declared)))
      throw new Error('Synthetic tool definitions differ from real advertised Web schemas');
    declaredSchemas += declared.length;
    function validateCall(name, args, expected = false) {
      // Current schemas are selected anew each turn. A completed historical
      // call can use a known reader no longer offered for the next decision.
      // This never makes that reader available to the candidate's next call.
      if ((expected || !isHeldout) && !declared.includes(name))
        throw new Error('Current call is not in the declared tool inventory');
      if (!nativeNames.has(name)) throw new Error('Historical call is outside the known native read catalog');
      const parsed = typeof args === 'string' ? JSON.parse(args) : args;
      validateTool(name, parsed);
      names[name] = (names[name] ?? 0) + 1;
      if (expected) expectedCalls += 1;
      else calls += 1;
    }
    for (const message of row.messages) {
      if (message.role === 'assistant')
        for (const call of message.tool_calls ?? []) validateCall(call.function.name, call.function.arguments);
    }
    if (isHeldout) {
      for (const call of row.expected.tool_calls) validateCall(call.name, call.arguments, true);
      heldoutCases += 1;
    } else trajectories += 1;
  }

  if (values['corpus-manifest']) {
    const manifestPath = path.resolve(values['corpus-manifest']);
    const bytes = await readFile(manifestPath);
    const manifest = JSON.parse(bytes);
    inputs.corpusManifestSha256 = sha256(bytes);
    inputs.corpusShards = {};
    for (const [relative, proof] of Object.entries(manifest.shards).sort(([a], [b]) => a.localeCompare(b))) {
      const shard = path.resolve(path.dirname(manifestPath), relative);
      if (!shard.startsWith(path.dirname(manifestPath) + path.sep))
        throw new Error('Shard path escapes data directory');
      const content = await readFile(shard);
      if (sha256(content) !== proof.sha256 || content.length !== proof.bytes)
        throw new Error(`Source shard fingerprint mismatch: ${relative}`);
      const rows = content.toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
      if (rows.length !== proof.trajectories) throw new Error('Source shard count mismatch');
      inputs.corpusShards[relative] = sha256(content);
      for (const row of rows) {
        try { validateRow(row, false); }
        catch (error) { throw new Error(`Invalid training trajectory ${row.trajectory_id}: ${error.message}`); }
      }
    }
  }
  if (values.heldout) {
    const content = await readFile(path.resolve(values.heldout));
    const manifestBytes = await readFile(path.resolve(values['heldout-manifest']));
    const manifest = JSON.parse(manifestBytes);
    if (sha256(content) !== manifest.sha256) throw new Error('Frozen heldout fingerprint mismatch');
    inputs.heldoutSha256 = sha256(content);
    inputs.heldoutManifestSha256 = sha256(manifestBytes);
    const rows = content.toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    if (rows.length !== manifest.rows) throw new Error('Frozen heldout count mismatch');
    for (const row of rows) {
      try { validateRow(row, true); }
      catch (error) { throw new Error(`Invalid heldout expectation ${row.id}: ${error.message}`); }
    }
  }
  for (const [relative, fingerprint] of Object.entries(sourceInputs))
    if (sourceDigest(await readFile(path.join(root, relative))) !== fingerprint)
      throw new Error('Web validator source changed during the audit');
  const report = {
    format: 'nuni-native-web-contract-audit-v1', scope: 'actual Web schema and argument validation only',
    trajectories, heldoutCases, historyToolCalls: calls, expectedToolCalls: expectedCalls,
    declaredSchemas, toolCallCounts: names, inputs, sourceInputs: recordedSourceInputs(sourceInputs),
    evaluatorSha256: sha256(await readFile(fileURLToPath(import.meta.url))),
    esbuildVersion, nodeVersion: process.version,
    liveToolsExecuted: false, resourceAuthorizationVerified: false, semanticResultsVerified: false,
  };
  await writeFile(path.resolve(values.output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ trajectories, heldoutCases, historyToolCalls: calls,
    expectedToolCalls: expectedCalls, sourceFiles: Object.keys(sourceInputs).length,
    liveToolsExecuted: false }));
} finally { await rm(temporary, { recursive: true, force: true }); }
