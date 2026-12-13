// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistantModelConfig, estimateTokens } from './contracts';

describe('assistant model config', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('counts a Chinese question near its character count, not its byte count', () => {
    const question = '幫我安排這週的空檔去運動';
    expect(estimateTokens(question)).toBeLessThan(Buffer.byteLength(question));
    expect(estimateTokens(question)).toBeGreaterThanOrEqual([...question].length);
  });

  it('keeps the previous provider limits by default', () => {
    expect(assistantModelConfig()).toMatchObject({
      model: 'openai/gpt-oss-120b',
      reasoningEffort: 'low',
      requestTokens: 7000,
      minuteTokens: 7000,
      toolRoundTokens: 512,
    });
  });

  it('lets an operator raise the model and budgets, rejecting junk', () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_MODEL', 'moonshotai/kimi-k2-instruct');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_REASONING_EFFORT', 'medium');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_REQUEST_TOKENS', '20000');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_MINUTE_TOKENS', 'lots');
    expect(assistantModelConfig()).toMatchObject({
      model: 'moonshotai/kimi-k2-instruct',
      reasoningEffort: 'medium',
      requestTokens: 20000,
      minuteTokens: 7000,
    });
    vi.stubEnv('CAMPUS_ASSISTANT_V2_MODEL', 'bad model; rm');
    expect(assistantModelConfig().model).toBe('openai/gpt-oss-120b');
  });
});
