const mockGetInfo = jest.fn();
const mockDelete = jest.fn(async () => undefined);

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///sandbox/',
  getInfoAsync: (...args: unknown[]) => mockGetInfo(...args),
  makeDirectoryAsync: jest.fn(async () => undefined),
  deleteAsync: (...args: unknown[]) => mockDelete(...args),
  createDownloadResumable: jest.fn(),
}));

jest.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (values: Record<string, unknown>) => values.ios ?? values.default },
  NativeModules: { RNLlama: {} },
  TurboModuleRegistry: { get: () => ({}) },
}));

jest.mock('../../services/aiLocalAgent', () => ({
  resetAdaptiveLearnedPatternsForTests: jest.fn(),
}));

jest.mock('llama.rn', () => ({ initLlama: jest.fn() }));

let engine: typeof import('../../services/localLLMInference').localLLM;
let RETIRED_QWEN_GGUF_FILENAMES: typeof import('../../services/localLLMInference').RETIRED_QWEN_GGUF_FILENAMES;
let MODEL_REGISTRY: typeof import('../../services/localLLMInference').MODEL_REGISTRY;
let storage: { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void>; clear: () => Promise<void> };

beforeEach(async () => {
  jest.resetModules();
  jest.clearAllMocks();
  mockGetInfo.mockImplementation(async (uri: string) => {
    if (uri.includes('qwen2.5-3b-instruct-q4_k_m.gguf') || uri.includes('Qwen2.5-7B-Instruct-Q4_K_M.gguf')) {
      return { exists: true, isDirectory: false, size: 2_000_000_000 };
    }
    return { exists: false };
  });
  const storageModule = require('@react-native-async-storage/async-storage');
  storage = storageModule.default ?? storageModule;
  await storage.clear();
  const llm = require('../../services/localLLMInference') as typeof import('../../services/localLLMInference');
  engine = llm.localLLM;
  RETIRED_QWEN_GGUF_FILENAMES = llm.RETIRED_QWEN_GGUF_FILENAMES;
  MODEL_REGISTRY = llm.MODEL_REGISTRY;
});

test('qwen2.5 active model migrates to smollm2-1.7b instead of dropping the preference', async () => {
  await storage.setItem('@local_llm:active_model', 'qwen2.5-3b');
  await expect(engine.getSavedModelId()).resolves.toBe('smollm2-1.7b');
  await expect(storage.getItem('@local_llm:active_model')).resolves.toBe('smollm2-1.7b');
});

test('qwen2.5 modelReady marker also migrates when active_model is missing', async () => {
  await storage.setItem(
    '@local_llm:model_ready',
    JSON.stringify({ modelId: 'qwen2.5-7b', downloadedAt: 1 }),
  );
  await expect(engine.getSavedModelId()).resolves.toBe('smollm2-1.7b');
  await expect(storage.getItem('@local_llm:active_model')).resolves.toBe('smollm2-1.7b');
  const ready = JSON.parse((await storage.getItem('@local_llm:model_ready')) ?? '{}');
  expect(ready.modelId).toBe('smollm2-1.7b');
  expect(ready.migratedFrom).toBe('qwen2.5-7b');
});

test('orphaned Qwen GGUF files the app downloaded are deleted after the switch', async () => {
  await storage.setItem('@local_llm:active_model', 'qwen2.5-3b');
  await engine.getSavedModelId();
  const deleted = await engine.cleanupOrphanedQwenGgufFiles();
  expect(deleted).toEqual(
    expect.arrayContaining(['qwen2.5-3b-instruct-q4_k_m.gguf', 'Qwen2.5-7B-Instruct-Q4_K_M.gguf']),
  );
  expect(mockDelete).toHaveBeenCalledWith(
    'file:///sandbox/models/qwen2.5-3b-instruct-q4_k_m.gguf',
    { idempotent: true },
  );
  expect(mockDelete).not.toHaveBeenCalledWith(
    expect.stringContaining('Llama-3.2-3B-Instruct-Q4_K_M.gguf'),
    expect.anything(),
  );
  expect(RETIRED_QWEN_GGUF_FILENAMES).toContain('Qwen2.5-0.5B-Instruct-Q4_K_M.gguf');
});

test('a current Llama preference is kept', async () => {
  await storage.setItem('@local_llm:active_model', 'llama-3.2-3b');
  await expect(engine.getSavedModelId()).resolves.toBe('llama-3.2-3b');
});

test('optional Llama models show the Meta Llama Community License', () => {
  expect(MODEL_REGISTRY['llama-3.2-3b'].licenseLabel).toBe('Meta Llama Community License');
  expect(MODEL_REGISTRY['llama-3.1-8b'].licenseLabel).toBe('Meta Llama Community License');
  expect(MODEL_REGISTRY['smollm2-1.7b'].licenseLabel).toBeUndefined();
  expect(MODEL_REGISTRY['phi-3.5-mini'].licenseLabel).toBeUndefined();
});
