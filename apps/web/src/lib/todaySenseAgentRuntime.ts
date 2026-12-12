import {
  AGENT_MODEL_DELETED_TEXT,
  AGENT_MODEL_DELETE_INCOMPLETE_TEXT,
  AGENT_MODEL_DTYPE,
  AGENT_MODEL_ID,
  AGENT_TRANSFORMERS_CACHE,
  AGENT_TRANSFORMERS_HASH_CACHE,
  buildOrderPrompt,
  validateJudgement,
  type AgentJudgement,
} from '@campus/shared/src/todaySenseAgent';
import type { SenseCard } from '@campus/shared/src/todaySense';

export type AgentInfer = (cards: SenseCard[], now: Date) => Promise<AgentJudgement | null>;

export type AgentDownloadProgress = {
  loaded: number;
  total: number;
  progress: number;
};

export type AgentDownload = (options?: {
  signal?: AbortSignal;
  onProgress?: (info: AgentDownloadProgress) => void;
}) => Promise<boolean>;

type Generator = (
  prompt: string,
  options: { max_new_tokens: number; temperature: number; do_sample: boolean },
) => Promise<Array<{ generated_text?: string | Array<{ role?: string; content?: string }> }>>;

type TransformersModule = {
  env: {
    fetch: (input: string | URL, init?: RequestInit) => Promise<Response>;
    cacheKey: string;
  };
  pipeline: (
    task: string,
    model: string,
    options: {
      device: string;
      dtype: string;
      progress_callback?: (info: {
        status?: string;
        progress?: number;
        loaded?: number;
        total?: number;
      }) => void;
    },
  ) => Promise<Generator>;
};

let generatorPromise: Promise<Generator> | null = null;
let cleaning: Promise<ModelCleanup> | null = null;
let loadingController: AbortController | null = null;
const modelCacheNames = new Set([AGENT_TRANSFORMERS_CACHE, AGENT_TRANSFORMERS_HASH_CACHE]);
type ModelCleanup = { released: boolean; message: string };

export function hasWebGpu(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as Navigator & { gpu?: unknown }).gpu);
}

async function loadTransformers(): Promise<TransformersModule> {
  const specifier = '@huggingface/transformers';
  return (await import(/* @vite-ignore */ specifier)) as TransformersModule;
}

async function loadGenerator(options?: {
  signal?: AbortSignal;
  onProgress?: (info: AgentDownloadProgress) => void;
}): Promise<Generator> {
  const transformers = await loadTransformers();
  if (transformers.env.cacheKey) modelCacheNames.add(transformers.env.cacheKey);
  const previousFetch = transformers.env.fetch;
  transformers.env.fetch = (input, init) => {
    if (options?.signal?.aborted) {
      return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
    }
    return previousFetch(input, options?.signal ? { ...init, signal: options.signal } : init);
  };
  try {
    return await transformers.pipeline('text-generation', AGENT_MODEL_ID, {
      device: 'webgpu',
      dtype: AGENT_MODEL_DTYPE,
      progress_callback: (info) => {
        if (info.status !== 'progress' && info.status !== 'progress_total') return;
        options?.onProgress?.({
          loaded: Number(info.loaded) || 0,
          total: Number(info.total) || 0,
          progress: Number(info.progress) || 0,
        });
      },
    });
  } finally {
    transformers.env.fetch = previousFetch;
  }
}

function getGenerator(options?: Parameters<AgentDownload>[0]) {
  if (generatorPromise) return generatorPromise;
  const controller = new AbortController();
  loadingController = controller;
  const cancel = () => controller.abort();
  options?.signal?.addEventListener('abort', cancel, { once: true });
  generatorPromise = loadGenerator({ ...options, signal: controller.signal }).finally(() => {
    options?.signal?.removeEventListener('abort', cancel);
    if (loadingController === controller) loadingController = null;
  });
  return generatorPromise;
}

export const downloadTodaySenseModel: AgentDownload = async (options) => {
  if (cleaning || options?.signal?.aborted) return false;
  try {
    await getGenerator(options);
    if (cleaning || options?.signal?.aborted) {
      generatorPromise = null;
      return false;
    }
    return true;
  } catch {
    generatorPromise = null;
    return false;
  }
};

/** Enumerate this model only. Several models and WASM runtimes can share one cache. */
async function modelEntries() {
  const entries: Array<{ cache: Cache; request: Request }> = [];
  for (const name of await caches.keys()) {
    if (!modelCacheNames.has(name)) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const { pathname } = new URL(request.url);
      if (
        pathname.startsWith('/' + AGENT_MODEL_ID + '/') ||
        pathname.startsWith('/models/' + AGENT_MODEL_ID + '/')
      ) {
        entries.push({ cache, request });
      }
    }
  }
  return entries;
}

export async function inspectTodaySenseModelCache(): Promise<'present' | 'empty' | 'unavailable'> {
  try {
    return (await modelEntries()).length ? 'present' : 'empty';
  } catch {
    return 'unavailable';
  }
}

async function cleanModelCache(): Promise<ModelCleanup> {
  const pending = generatorPromise;
  loadingController?.abort();
  generatorPromise = null;
  try {
    // Allow any final cache writes from the cancelled download to settle before checking keys.
    await pending?.catch(() => undefined);
    const entries = await modelEntries();
    await Promise.all(entries.map(({ cache, request }) => cache.delete(request)));
    if ((await inspectTodaySenseModelCache()) === 'empty') {
      return { released: true, message: AGENT_MODEL_DELETED_TEXT };
    }
  } catch {
    // The browser can refuse access or individual deletions. Keep the recovery control available.
  }
  return { released: false, message: AGENT_MODEL_DELETE_INCOMPLETE_TEXT };
}

export function deleteTodaySenseModelCache(): Promise<ModelCleanup> {
  cleaning ??= cleanModelCache().finally(() => {
    cleaning = null;
  });
  return cleaning;
}

export const inferTodaySenseOrder: AgentInfer = async (cards, now) => {
  if (cleaning || cards.length < 2 || !hasWebGpu()) return null;
  try {
    const requested = getGenerator();
    const generator = await requested;
    if (cleaning) return null;
    const prompt = `<|im_start|>user\n${buildOrderPrompt(cards)}<|im_end|>\n<|im_start|>assistant\n`;
    const output = await generator(prompt, {
      max_new_tokens: 180,
      temperature: 0.2,
      do_sample: false,
    });
    if (cleaning || requested !== generatorPromise) return null;
    const first = output[0]?.generated_text;
    const raw =
      typeof first === 'string' ? first.slice(prompt.length) : first?.at(-1)?.content || '';
    const judged = validateJudgement(raw, cards, now);
    return judged.ok ? judged.value : null;
  } catch {
    generatorPromise = null;
    return null;
  }
};
