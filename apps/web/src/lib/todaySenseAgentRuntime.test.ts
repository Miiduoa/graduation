import { afterEach, expect, it, vi } from 'vitest';
import {
  AGENT_MODEL_ID,
  AGENT_TRANSFORMERS_CACHE,
  AGENT_TRANSFORMERS_HASH_CACHE,
} from '@campus/shared/src/todaySenseAgent';
import { deleteTodaySenseModelCache, inspectTodaySenseModelCache } from './todaySenseAgentRuntime';

const weights = 'https://huggingface.co/' + AGENT_MODEL_ID + '/resolve/main/onnx/model_q4f16.onnx';
const config = 'https://nuni.test/models/' + AGENT_MODEL_ID + '/config.json';
const other = 'https://huggingface.co/another/model/resolve/main/weights.onnx';

function bucket(urls: string[], removable = true) {
  const entries = new Set(urls);
  return {
    keys: async () => [...entries].map((url) => new Request(url)),
    delete: vi.fn(async (request: Request) => removable && entries.delete(request.url)),
    entries,
  };
}
function install(buckets: Record<string, ReturnType<typeof bucket>>) {
  vi.stubGlobal('caches', {
    keys: async () => Object.keys(buckets),
    open: async (name: string) => buckets[name],
  });
}
afterEach(() => vi.unstubAllGlobals());

it('removes only this model from shared file and hash caches, and reads back the result', async () => {
  const models = bucket([weights, config, other]);
  const hashes = bucket([weights, other]);
  const appCache = bucket([config]);
  install({
    [AGENT_TRANSFORMERS_CACHE]: models,
    [AGENT_TRANSFORMERS_HASH_CACHE]: hashes,
    application: appCache,
  });
  expect(await inspectTodaySenseModelCache()).toBe('present');
  const first = deleteTodaySenseModelCache();
  expect(deleteTodaySenseModelCache()).toBe(first);
  expect((await first).released).toBe(true);
  expect(await inspectTodaySenseModelCache()).toBe('empty');
  expect([...models.entries]).toEqual([other]);
  expect([...hashes.entries]).toEqual([other]);
  expect([...appCache.entries]).toEqual([config]);
});

it('retained entries or denied cache access cannot produce a deletion receipt', async () => {
  install({ [AGENT_TRANSFORMERS_CACHE]: bucket([weights], false) });
  expect((await deleteTodaySenseModelCache()).released).toBe(false);
  expect(await inspectTodaySenseModelCache()).toBe('present');
  vi.stubGlobal('caches', {
    keys: async () => {
      throw new Error('disabled');
    },
  });
  expect(await inspectTodaySenseModelCache()).toBe('unavailable');
  expect((await deleteTodaySenseModelCache()).released).toBe(false);
});

it('cancels a pending model download before clearing its cache', async () => {
  install({ [AGENT_TRANSFORMERS_CACHE]: bucket([weights, other]) });
  let started!: () => void;
  const busy = new Promise<void>((resolve) => {
    started = resolve;
  });
  const env = {
    cacheKey: AGENT_TRANSFORMERS_CACHE,
    fetch: async (_: string, options?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        started();
        options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
          once: true,
        });
      }),
  };
  vi.doMock('@huggingface/transformers', () => ({ env, pipeline: () => env.fetch(weights) }));
  try {
    const { downloadTodaySenseModel, deleteTodaySenseModelCache } =
      await import('./todaySenseAgentRuntime');
    const downloading = downloadTodaySenseModel();
    await busy;
    const cleanup = deleteTodaySenseModelCache();
    await expect(downloadTodaySenseModel()).resolves.toBe(false);
    await expect(downloading).resolves.toBe(false);
    await expect(cleanup).resolves.toMatchObject({ released: true });
  } finally {
    vi.doUnmock('@huggingface/transformers');
  }
});
