/** Load the real Web selector with Node's TypeScript transform, without stubs. */
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SELECTOR = 'apps/web/src/lib/nuni/assistantV2/tools.ts';
export const RUNTIME = 'apps/web/src/lib/nuni/assistantV2/toolRetrieval.ts';
export const MODEL = 'apps/web/src/lib/nuni/assistantV2/toolRetrievalModel.json';
export const REFINEMENT_MODEL = 'apps/web/src/lib/nuni/assistantV2/toolRetrievalRefinementModel.json';
export const digest = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const blob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

export function gitBytes(root, ref, filename) {
  if (!/^[a-f0-9]{40}$/.test(ref)) throw new Error('baseline must be an exact commit SHA');
  return execFileSync('git', ['show', `${ref}:${filename}`], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
  });
}

export async function loadSelection({ root, ref = null, candidateModel = null }) {
  root = path.resolve(root);
  const scope = randomUUID();
  const sourceInputs = new Map();
  const sourceCache = new Map();
  const relative = filename => {
    const value = path.relative(root, filename).split(path.sep).join('/');
    if (!value || value === '..' || value.startsWith('../') || path.isAbsolute(value))
      throw new Error('runtime import escaped the repository');
    return value;
  };
  const read = filename => {
    const name = relative(filename);
    if (!sourceCache.has(name)) {
      const bytes = name === MODEL && candidateModel ? readFileSync(candidateModel) :
        ref ? gitBytes(root, ref, name) : readFileSync(filename);
      sourceCache.set(name, bytes);
      sourceInputs.set(name, { path: name, digest: digest(bytes), gitBlobSha: blob(bytes) });
    }
    return sourceCache.get(name);
  };
  const scoped = filename => {
    const url = pathToFileURL(filename);
    url.searchParams.set('nuni_retrieval_scope', scope);
    return url.href;
  };
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('file:') && new URL(specifier).searchParams.get('nuni_retrieval_scope') === scope)
        return { url: specifier, shortCircuit: true };
      if (!context.parentURL?.startsWith('file:') ||
          new URL(context.parentURL).searchParams.get('nuni_retrieval_scope') !== scope)
        return nextResolve(specifier, context);
      if (specifier.startsWith('node:')) return nextResolve(specifier, context);
      let target;
      if (specifier.startsWith('.')) target = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      else if (specifier.startsWith('@campus/shared/')) target = path.join(root, 'packages/shared', specifier.slice('@campus/shared/'.length));
      else if (specifier.startsWith('@/')) target = path.join(root, 'apps/web/src', specifier.slice(2));
      else throw new Error(`external package is outside this evaluator: ${specifier}`);
      const filename = [target, `${target}.ts`, `${target}.tsx`, `${target}.json`, path.join(target, 'index.ts')]
        .find(value => existsSync(value) && /\.(?:[cm]?js|ts|json)$/.test(value));
      if (!filename) throw new Error(`runtime dependency unavailable: ${specifier}`);
      relative(filename);
      return { url: scoped(filename), shortCircuit: true };
    },
    load(url, context, nextLoad) {
      if (!url.startsWith('file:') || new URL(url).searchParams.get('nuni_retrieval_scope') !== scope)
        return nextLoad(url, context);
      const filename = fileURLToPath(url);
      const bytes = read(filename);
      const source = filename.endsWith('.json') ? `export default ${bytes.toString('utf8')};` :
        filename.endsWith('.ts') ? stripTypeScriptTypes(bytes.toString('utf8'), { mode: 'transform', sourceUrl: url }) :
          bytes.toString('utf8');
      return { format: 'module', source, shortCircuit: true };
    },
  });
  try {
    const selector = await import(scoped(path.join(root, SELECTOR)));
    const runtime = await import(scoped(path.join(root, RUNTIME)));
    const roles = await import(scoped(path.join(root, 'packages/shared/src/assistantRoleProfiles.ts')));
    if (typeof selector.selectTools !== 'function' || typeof runtime.scoreToolLabels !== 'function')
      throw new Error('real selector exports unavailable');
    return { selector, runtime, roles, sourceInputs: [...sourceInputs.values()].sort((a, b) => a.path.localeCompare(b.path)) };
  } finally { hooks.deregister(); }
}
