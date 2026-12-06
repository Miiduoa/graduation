import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOnDeviceImportAiEnabled } from './personalImportAiConfig';
import { getPersonalImportAiAvailability } from './personalImportAiLocal';
import { PERSONAL_IMPORT_CLOUD_MODEL } from './server/personalImportCloud';
import { PERSONAL_IMPORT_VISION_MODEL } from './server/personalImportCloudImage';

describe('AI model compliance', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps the Qwen-based on-device model off unless a deployment opts in', () => {
    vi.stubEnv('NEXT_PUBLIC_ON_DEVICE_IMPORT_AI', '');
    expect(isOnDeviceImportAiEnabled()).toBe(false);
    const availability = getPersonalImportAiAvailability();
    expect(availability.available).toBe(false);
    expect(availability.reason).toContain('雲端整理');
  });

  it('only accepts the exact opt-in value', () => {
    vi.stubEnv('NEXT_PUBLIC_ON_DEVICE_IMPORT_AI', 'true');
    expect(isOnDeviceImportAiEnabled()).toBe(false);
    vi.stubEnv('NEXT_PUBLIC_ON_DEVICE_IMPORT_AI', 'qwen3-vl');
    expect(isOnDeviceImportAiEnabled()).toBe(true);
  });

  it('uses no mainland-China cloud model for import', () => {
    for (const model of [PERSONAL_IMPORT_CLOUD_MODEL, PERSONAL_IMPORT_VISION_MODEL]) {
      expect(model).not.toMatch(/qwen|deepseek|glm|kimi|moonshot|zai-org|baai/i);
    }
  });
});
