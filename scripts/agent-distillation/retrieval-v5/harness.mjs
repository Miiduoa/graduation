/** Bundle the real Web tool selection and assistant runner for offline comparison.
 *
 * A system is either the working tree or an exact Git commit, optionally with its
 * student model replaced by a stub. Nothing here calls a language model, the
 * network or live data: the runner gets the repository test fixture and a stub
 * model that records the tools of its first call.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, version as esbuildVersion } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../../..');
export const assistantDir = 'apps/web/src/lib/nuni/assistantV2';
export const routerPath = assistantDir + '/toolRouter.ts';
export const routerModelPath = assistantDir + '/toolRouterModel.json';
export const previousStudentPath = assistantDir + '/toolRetrieval.ts';
export const sha256 = (value) => 'sha256:' + createHash('sha256').update(value).digest('hex');
export { esbuildVersion };

const isNodeModule = (filename) => /(?:^|[\\/])node_modules(?:[\\/]|$)/.test(filename);
const loaders = { '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx',
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'jsx', '.json': 'json' };

/** Student replacements. `identity` leaves the rule layer alone; `sentinel` marks the rows
 * where the candidate consults its router, the question it hands over, the labels it must
 * skip and the readers the earlier retriever suggested for it to review. */
const STUBS = {
  [routerPath]: {
    identity: 'export const TOOL_ROUTER_DOMAINS = {};\n' +
      'export const augmentWithToolRouter = (_question, existing) => [...existing];\n',
    sentinel: 'export const TOOL_ROUTER_DOMAINS = {};\n' +
      'export const augmentWithToolRouter = (question, existing, skip = [], suggested = []) =>\n' +
      "  [...existing, '__eligible__', '__question__:' + question, ...skip.map((label) => '__skip__:' + label),\n" +
      "    ...suggested.map((name) => '__suggested__:' + name)];\n",
  },
  [previousStudentPath]: {
    // Every export a rule layer imports from it, at the accepted commit or after #1072 applied the refinement.
    identity: 'export const TOOL_RETRIEVAL_DOMAINS = {};\n' +
      'export const TOOL_RETRIEVAL_RUNTIME = Object.freeze({ purpose: \'read-tool-selection\' });\n' +
      'export const withinLearnedReadBoundary = () => true;\n' +
      'export const augmentToolSelection = (_question, existing) => [...existing];\n' +
      'export const augmentReadToolSelection = (_question, existing) => [...existing];\n',
  },
};

const ENTRY = `
import { run } from './runner';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW, FIXTURE_SECRET } from './fixtures';
import { personalSlotSelect, scheduleIntent, selectTools, studyPlanSelect } from './tools';
import { withoutDeclinedPlanning } from './planningIntent';
export { personalSlotSelect, scheduleIntent, selectTools, studyPlanSelect, withoutDeclinedPlanning };

/** One assistant turn with a stub model; reports what the model was offered. */
export async function probe(question: string) {
  const fixture = fixtureAdapter(false);
  const adapter = Object.assign(fixture.adapter, { simulation: false });
  let advertised: string[] | null = null;
  let modelCalls = 0;
  let promptBytes = 0;
  const model = async (input: { messages: unknown[]; tools?: unknown[] }) => {
    modelCalls++;
    if (advertised === null) {
      advertised = (input.tools || []).map((tool) => (tool as { function: { name: string } }).function.name);
      promptBytes = Buffer.byteLength(JSON.stringify({ messages: input.messages, tools: input.tools }));
    }
    return {
      message: { role: 'assistant', content: '評估用占位回覆' },
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      finishReason: 'stop',
    };
  };
  try {
    const out = (await run({
      question, history: [], binding: fixtureBinding,
      adapter, model: model as never, secret: FIXTURE_SECRET, writes: true,
      signal: new AbortController().signal, now: FIXTURE_NOW, log: () => {},
    } as never)) as Record<string, unknown>;
    const steps = (Array.isArray(out.steps) ? out.steps : []) as { name: string; status: string }[];
    return {
      ok: true, advertised: advertised || [], modelCalls, promptBytes,
      steps: steps.map((step) => [step.name, step.status]),
      stopReason: String(out.stopReason || ''),
      cards: (Array.isArray(out.cards) ? out.cards : []).map((card) => String((card as { tool?: string }).tool || '')),
    };
  } catch (error) {
    const failure = error as { code?: string; message?: string };
    return { ok: false, error: String(failure?.code || failure?.message || error), advertised: [],
      modelCalls, promptBytes, steps: [], stopReason: '', cards: [] };
  }
}
`;

const ROUTER_ENTRY = `
export { TOOL_ROUTER_DOMAINS, TOOL_ROUTER_FEATURE_VERSION, requestView, toolRouterFeatures,
  scoreToolRouterLabels, scoreToolRouterNeed, routeToolLabels, augmentWithToolRouter } from './toolRouter';
`;

const git = (args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024 });

async function bundle({ contents, ref, student, outfile }) {
  const inputs = {};
  const result = await build({
    absWorkingDir: root,
    stdin: { contents, resolveDir: path.join(root, assistantDir), loader: 'ts', sourcefile: 'retrieval-v5-entry.ts' },
    outfile, metafile: true, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent',
    alias: { '@campus/shared': path.join(root, 'packages/shared') },
    plugins: [{ name: 'pinned-repository-sources', setup(builder) {
      builder.onLoad({ filter: /.*/ }, async (args) => {
        if (isNodeModule(args.path)) return undefined;
        const relative = path.relative(root, args.path).split(path.sep).join('/');
        if (!relative || relative.startsWith('..')) throw new Error('source input is outside the repository: ' + args.path);
        const loader = loaders[path.extname(args.path)];
        if (!loader) throw new Error('unsupported repository source: ' + relative);
        const stub = student === 'real' ? undefined : STUBS[relative]?.[student];
        let bytes;
        if (stub !== undefined) bytes = Buffer.from(stub);
        else if (ref) {
          try { bytes = git(['show', ref + ':' + relative]); }
          catch { throw new Error('source is missing at ' + ref + ': ' + relative); }
        } else bytes = await readFile(args.path);
        inputs[relative] = stub !== undefined ? 'stub:' + student : sha256(bytes);
        return { contents: bytes, loader };
      });
    } }],
  });
  const excludedNodeModuleInputs = Object.keys(result.metafile.inputs).filter(isNodeModule).length;
  // Sources load in no fixed order; sort them so a fingerprint of the inputs is reproducible.
  const sorted = Object.fromEntries(Object.entries(inputs).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
  return { module: await import(pathToFileURL(outfile).href), inputs: sorted, excludedNodeModuleInputs };
}

/** `ref` is an exact commit or null for the working tree; `student` is real, identity or sentinel. */
export async function loadSystem({ ref = null, student = 'real', outfile }) {
  if (ref !== null && !/^[a-f0-9]{40}$/.test(ref)) throw new Error('ref must be an exact 40-character commit');
  return bundle({ contents: ENTRY, ref, student, outfile });
}

/** The candidate student runtime on its own, for scoring and parity checks. */
export async function loadRouter({ outfile }) {
  return bundle({ contents: ROUTER_ENTRY, ref: null, student: 'real', outfile });
}

export async function readJsonl(file) {
  return (await readFile(file, 'utf8')).split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}
