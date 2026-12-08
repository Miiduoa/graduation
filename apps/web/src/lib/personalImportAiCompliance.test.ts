import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getImportAiModelProfile,
  isOnDeviceImportAiEnabled,
  SMOLVLM_IMPORT_AI_PROFILE,
} from './personalImportAiConfig';
import { getPersonalImportAiAvailability } from './personalImportAiLocal';
import { PERSONAL_IMPORT_CLOUD_MODEL } from './server/personalImportCloud';
import { PERSONAL_IMPORT_VISION_MODEL } from './server/personalImportCloudImage';

const mainlandChinaModel = /qwen|deepseek|glm|kimi|moonshot|zai-org|baai/i;

describe('AI model compliance', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('keeps on-device recognition enabled by default with a non-mainland-China model', () => {
    vi.stubEnv('NEXT_PUBLIC_ON_DEVICE_IMPORT_AI', '');
    expect(isOnDeviceImportAiEnabled()).toBe(true);
    const profile = getImportAiModelProfile();
    expect(profile.id).toBe(SMOLVLM_IMPORT_AI_PROFILE.id);
    expect(profile.id).not.toMatch(mainlandChinaModel);
    expect(profile.loader).toBe('vision2seq');
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('navigator', { gpu: {} });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    const availability = getPersonalImportAiAvailability();
    expect(availability.available).toBe(true);
    expect(availability.reason).toBeUndefined();
    expect(availability.downloadLabel).toBe(profile.downloadLabel);
  });

  it('keeps Qwen3-VL selectable only via the exact env override', () => {
    vi.stubEnv('NEXT_PUBLIC_ON_DEVICE_IMPORT_AI', 'true');
    expect(getImportAiModelProfile().id).toBe(SMOLVLM_IMPORT_AI_PROFILE.id);
    expect(isOnDeviceImportAiEnabled()).toBe(true);
    vi.stubEnv('NEXT_PUBLIC_ON_DEVICE_IMPORT_AI', 'qwen3-vl');
    const override = getImportAiModelProfile();
    expect(override.id).toBe('onnx-community/Qwen3-VL-2B-Instruct-ONNX');
    expect(override.loader).toBe('qwen3vl');
    expect(isOnDeviceImportAiEnabled()).toBe(true);
  });

  it('uses no mainland-China cloud model for import', () => {
    for (const model of [PERSONAL_IMPORT_CLOUD_MODEL, PERSONAL_IMPORT_VISION_MODEL]) {
      expect(model).not.toMatch(mainlandChinaModel);
      expect(model).toBe('@cf/google/gemma-4-26b-a4b-it');
    }
  });
});
