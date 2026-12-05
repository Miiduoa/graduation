/** Rebuild the frozen three-case product probe with the actual Web V2 runner.
 * From any directory: node /path/to/capture_web_probe.cjs --output web-probe.jsonl
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const esbuild = require('esbuild');
const frozen = require('./results/web/web-probe-expectations.json');

const repo = path.resolve(__dirname, '../../..');
const sourceDir = 'apps/web/src/lib/nuni/assistantV2';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function frozenSource(filename) {
  const digest = frozen.inputs[filename].replace(/^sha256:/, '');
  try {
    const bytes = await fs.readFile(path.join(repo, filename));
    if (sha256(bytes) === digest) return bytes;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const bytes = execFileSync('git', ['-C', repo, 'show', frozen.sourceCommit + ':' + filename]);
  assert.equal(sha256(bytes), digest, filename);
  return bytes;
}

async function loadRunner() {
  const loaded = new Set();
  const bundle = await esbuild.build({
    stdin: {
      contents: [
        "export {run} from './runner';",
        "export {selectTools, validateTool} from './tools';",
        "export {fixtureAdapter, fixtureBinding, FIXTURE_NOW, FIXTURE_SECRET} from './fixtures';",
      ].join('\n'),
      loader: 'ts',
    },
    bundle: true, platform: 'node', target: 'node22', format: 'esm', write: false,
    plugins: [{
      name: 'frozen-runner',
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path: specifier, importer }) => {
          if (specifier.startsWith('node:')) return { path: specifier, external: true };
          let source;
          if (specifier.startsWith('@campus/shared/')) {
            source = 'packages/shared/' + specifier.slice('@campus/shared/'.length);
          } else if (specifier.startsWith('@/')) {
            source = 'apps/web/src/' + specifier.slice(2);
          } else {
            const parent = importer === '<stdin>' ? sourceDir : path.posix.dirname(importer);
            source = path.posix.join(parent, specifier);
          }
          const resolved = [source, source + '.ts', source + '.json', source + '/index.ts']
            .find(name => Object.hasOwn(frozen.inputs, name));
          if (!resolved) throw Error('Unrecorded runner import: ' + specifier);
          return { path: resolved, namespace: 'git' };
        });
        build.onLoad({ filter: /.*/, namespace: 'git' }, async ({ path: filename }) => {
          const contents = await frozenSource(filename);
          loaded.add(filename);
          return { contents, loader: filename.endsWith('.json') ? 'json' : 'ts' };
        });
      },
    }],
  });
  assert.deepEqual([...loaded].sort(), Object.keys(frozen.inputs).sort());
  const source = Buffer.from(bundle.outputFiles[0].contents).toString('base64');
  return import('data:text/javascript;base64,' + source);
}

async function capture(runtime, expected) {
  const { id, question, acceptableCalls } = expected;
  const fixture = runtime.fixtureAdapter();
  const adapter = { ...fixture.adapter, simulation: false };
  const binding = runtime.fixtureBinding;
  const calls = [];
  const result = await runtime.run({
    question, history: [], binding, adapter, secret: runtime.FIXTURE_SECRET,
    now: runtime.FIXTURE_NOW, writes: false, signal: new AbortController().signal, log: () => {},
    model: async ({ messages, tools, tool_choice, max_completion_tokens }) => {
      calls.push({ messages: structuredClone(messages), tools: structuredClone(tools), tool_choice, max_completion_tokens });
      return {
        message: { role: 'assistant', content: '探針已擷取提示。' },
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        finishReason: 'stop',
      };
    },
  });
  assert.deepEqual(fixture.writes, []);
  assert.deepEqual(fixture.orderCalls, []);
  assert.equal(result.modelCalls, 1, id);
  assert.equal(calls.length, 1, id);
  assert.deepEqual(result.steps, expected.runnerSteps, id);
  const [{ messages, tools, tool_choice, max_completion_tokens }] = calls;
  assert.deepEqual(runtime.selectTools(question, false, binding.schoolId), expected.selected, id);
  assert.deepEqual(tools.map(tool => tool.function.name), expected.advertised, id);
  assert.equal(tool_choice, expected.tool_choice, id);
  assert.equal(max_completion_tokens, expected.max_completion_tokens, id);
  for (const call of acceptableCalls) runtime.validateTool(call.name, call.arguments);
  return { id, messages, tools };
}

async function main() {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  if (!values.output) throw Error('Usage: node capture_web_probe.cjs --output <new-file.jsonl>');
  const runtime = await loadRunner();
  globalThis.fetch = () => { throw Error('External requests are forbidden in this fixture'); };
  const lines = [];
  for (const entry of frozen.cases) lines.push(JSON.stringify(await capture(runtime, entry)));
  const jsonl = lines.join('\n') + '\n';
  assert.equal(sha256(jsonl), frozen.caseSha256, 'Captured prompt or tools changed');
  const output = path.resolve(values.output);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, jsonl, { flag: 'wx' });
  console.log(JSON.stringify({ output, cases: lines.length, sourceCommit: frozen.sourceCommit, sha256: frozen.caseSha256 }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
