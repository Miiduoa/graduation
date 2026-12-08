export const IMPORT_AI_QWEN_OVERRIDE = 'qwen3-vl';

export type ImportAiModelLoader = 'vision2seq' | 'qwen3vl';

export type ImportAiModelProfile = {
  id: string;
  revision: string;
  downloadLabel: string;
  cacheName: string;
  dtype: 'fp32' | { embed_tokens: 'q4f16'; vision_encoder: 'fp16'; decoder_model_merged: 'q4f16' };
  loader: ImportAiModelLoader;
  assets: ReadonlySet<string>;
};

const SMOLVLM_ASSETS = new Set([
  'config.json',
  'generation_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  'added_tokens.json',
  'preprocessor_config.json',
  'processor_config.json',
  'chat_template.json',
  'merges.txt',
  'vocab.json',
  'onnx/embed_tokens.onnx',
  'onnx/vision_encoder.onnx',
  'onnx/decoder_model_merged.onnx',
]);

const QWEN_ASSETS = new Set([
  'config.json',
  'generation_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  'added_tokens.json',
  'preprocessor_config.json',
  'processor_config.json',
  'chat_template.jinja',
  'chat_template.json',
  'onnx/embed_tokens_q4f16.onnx',
  'onnx/embed_tokens_q4f16.onnx_data',
  'onnx/vision_encoder_fp16.onnx',
  'onnx/vision_encoder_fp16.onnx_data',
  'onnx/decoder_model_merged_q4f16.onnx',
  'onnx/decoder_model_merged_q4f16.onnx_data',
]);

/**
 * Default on-device vision model: Hugging Face SmolVLM-256M-Instruct (Apache-2.0).
 * Chat-template + AutoProcessor + three ONNX modules match the existing worker.
 * Official WebGPU demo uses fp32; q4f16/fp16 builds have produced garbled text.
 * Qwen3-VL remains available only with NEXT_PUBLIC_ON_DEVICE_IMPORT_AI=qwen3-vl.
 */
export const SMOLVLM_IMPORT_AI_PROFILE: ImportAiModelProfile = {
  id: 'HuggingFaceTB/SmolVLM-256M-Instruct',
  revision: 'd039ab0d4b9311b617e8ffec1d06c8464364aeb3',
  downloadLabel: '約 1.0 GB，建議使用 Wi-Fi',
  cacheName: 'campus-personal-import-ai-v2',
  dtype: 'fp32',
  loader: 'vision2seq',
  assets: SMOLVLM_ASSETS,
};

export const QWEN_IMPORT_AI_PROFILE: ImportAiModelProfile = {
  id: 'onnx-community/Qwen3-VL-2B-Instruct-ONNX',
  revision: '5dc9194ba42fa62c2f1440d98a71f7cd5280afe2',
  downloadLabel: '約 1.9 GB，建議使用 Wi-Fi',
  cacheName: 'campus-personal-import-ai-v1',
  dtype: {
    embed_tokens: 'q4f16',
    vision_encoder: 'fp16',
    decoder_model_merged: 'q4f16',
  },
  loader: 'qwen3vl',
  assets: QWEN_ASSETS,
};

export function getImportAiModelProfile(): ImportAiModelProfile {
  return process.env.NEXT_PUBLIC_ON_DEVICE_IMPORT_AI === IMPORT_AI_QWEN_OVERRIDE
    ? QWEN_IMPORT_AI_PROFILE
    : SMOLVLM_IMPORT_AI_PROFILE;
}

/** Browser-side recognition stays on; the env var only selects Qwen3-VL. */
export function isOnDeviceImportAiEnabled(): boolean {
  return true;
}

const defaultProfile = SMOLVLM_IMPORT_AI_PROFILE;
export const IMPORT_AI_MODEL_ID = defaultProfile.id;
export const IMPORT_AI_MODEL_REVISION = defaultProfile.revision;
export const IMPORT_AI_DOWNLOAD_LABEL = defaultProfile.downloadLabel;
export const IMPORT_AI_CACHE_NAME = defaultProfile.cacheName;
export const IMPORT_AI_ORT_VERSION = '1.31.0-dev.20260914-8d85527a0';
export const IMPORT_AI_WASM_ROOT = `/ai/onnxruntime/${IMPORT_AI_ORT_VERSION}/`;
// Bounded segments keep the attention cache within a smaller device memory budget.
export const IMPORT_AI_MAX_OUTPUT_TOKENS = 2048;
export const IMPORT_AI_MAX_INPUT_TOKENS = 4096;
export const IMPORT_AI_MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export type PersonalImportAiWorkerRequest = {
  type: 'recognize';
  id: number;
  prompt: string;
  image?: File;
  /** Reuse loaded weights for the next segment; the caller terminates the worker when done. */
  keepAlive?: boolean;
};

export type PersonalImportAiWorkerErrorCode =
  | 'unsupported'
  | 'input_limit'
  | 'output_limit'
  | 'memory'
  | 'download'
  | 'runtime'
  | 'invalid_response'
  | 'busy';

export type PersonalImportAiWorkerResponse =
  | { type: 'progress'; id: number; message: string; phase?: 'loading' | 'generating' }
  | { type: 'result'; id: number; raw: string }
  | { type: 'error'; id: number; message: string; code?: PersonalImportAiWorkerErrorCode };

const wasmAssetNames = new Set([
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
]);

/** Only fixed model assets and the matching, self-hosted runtime may be requested. */
export function isImportAiAssetUrl(input: string | URL, origin: string): boolean {
  let url: URL;
  try {
    url = new URL(input, origin);
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash || url.search) return false;
  if (url.origin === origin && url.pathname.startsWith(IMPORT_AI_WASM_ROOT)) {
    return wasmAssetNames.has(url.pathname.slice(IMPORT_AI_WASM_ROOT.length));
  }
  const profile = getImportAiModelProfile();
  const modelRoot = `/${profile.id}/resolve/${profile.revision}/`;
  return (
    url.origin === 'https://huggingface.co' &&
    url.pathname.startsWith(modelRoot) &&
    profile.assets.has(url.pathname.slice(modelRoot.length))
  );
}

/** Keep the complete page, retaining its proportions, within the vision budget. */
export function fitImportAiImage(width: number, height: number): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    throw new Error('圖片尺寸無效，請重新選擇圖片。');
  }
  const scale = Math.min(
    1,
    1600 / Math.max(width, height),
    Math.sqrt(1_000_000 / (width * height)),
  );
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}
