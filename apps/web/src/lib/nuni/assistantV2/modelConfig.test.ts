// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistantModelConfig, assistantProviderQuota, estimateTokens } from './contracts';

describe('assistant model config', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('counts a Chinese question near its character count, not its byte count', () => {
    const question = '幫我安排這週的空檔去運動';
    expect(estimateTokens(question)).toBeLessThan(Buffer.byteLength(question));
    expect(estimateTokens(question)).toBeGreaterThanOrEqual([...question].length);
  });

  it('defaults to a minute budget that holds several whole questions', () => {
    const config = assistantModelConfig();
    expect(config).toMatchObject({
      model: 'openai/gpt-oss-120b',
      reasoningEffort: 'low',
      requestTokens: 14000,
      minuteTokens: 70000,
      toolRoundTokens: 512,
    });
    // One cross-domain answer must not spend the whole minute and lock out the next question in the same minute.
    expect(config.minuteTokens).toBeGreaterThanOrEqual(config.requestTokens * 4);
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
      minuteTokens: 70000,
    });
    vi.stubEnv('CAMPUS_ASSISTANT_V2_MODEL', 'bad model; rm');
    expect(assistantModelConfig().model).toBe('openai/gpt-oss-120b');
  });

  it('keeps Groq quotas as the process-wide limits', () => {
    expect(assistantProviderQuota('groq')).toEqual({
      minuteTokens: 70000,
      minuteRequests: 60,
      dailyRequests: 800,
      dailyTokens: 1600000,
    });
  });

  it('uses conservative Gemini and Cloudflare free-tier defaults', () => {
    expect(assistantProviderQuota('gemini')).toEqual({
      minuteTokens: 4000,
      minuteRequests: 8,
      dailyRequests: 150,
      dailyTokens: 50000,
    });
    expect(assistantProviderQuota('fallback')).toEqual({
      minuteTokens: 2000,
      minuteRequests: 6,
      dailyRequests: 80,
      dailyTokens: 10000,
    });
  });

  it('lets an operator raise Gemini and fallback budgets independently', () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_REQUESTS', '20');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_FALLBACK_DAILY_TOKENS', '8000');
    expect(assistantProviderQuota('gemini').minuteRequests).toBe(20);
    expect(assistantProviderQuota('fallback').dailyTokens).toBe(8000);
    expect(assistantProviderQuota('groq').minuteRequests).toBe(60);
  });
});
