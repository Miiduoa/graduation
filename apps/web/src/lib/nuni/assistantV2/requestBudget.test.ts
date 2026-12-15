// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { billedRequestTokens, type Model, type ModelInput } from './contracts';
import { run } from './runner';
import { fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';

afterEach(() => {
  vi.unstubAllEnvs();
});

const reported = (total: number, source?: 'provider' | 'reservation') => ({
  prompt_tokens: Math.max(1, total - 10),
  completion_tokens: Math.min(10, total),
  total_tokens: total,
  ...(source ? { usageSource: source } : {}),
});

describe('assistant v2 request budget billing', () => {
  it('keeps trusted usage of 1400 after a 2100 hold', () => {
    expect(billedRequestTokens(1400, 2100, 'provider')).toBe(1400);
  });

  it('keeps at least the 2100 hold when missing usage reports 1076', () => {
    expect(billedRequestTokens(1076, 2100, 'reservation')).toBe(2100);
  });

  it('uses the higher reported 2300 when missing usage exceeds the 2100 hold', () => {
    expect(billedRequestTokens(2300, 2100, 'reservation')).toBe(2300);
  });

  it('keeps at least the 900 routing hold when missing usage reports 610', () => {
    expect(billedRequestTokens(610, 900, 'reservation')).toBe(900);
  });
});

describe('assistant v2 request budget through run', () => {
  it('stops extra tool rounds on TOKEN_BUDGET when usage is untrusted, without changing displayed usage', async () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_REQUEST_TOKENS', '5000');
    let turns = 0;
    const model: Model = async (input: ModelInput) => {
      turns += 1;
      if (input.tools?.length)
        return {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: `call_${turns}`,
                type: 'function',
                function: { name: 'get_transit', arguments: '{"action":"campus"}' },
              },
            ],
          },
          usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
          usageSource: 'reservation',
        };
      return {
        message: { role: 'assistant', content: '請至公車頁確認。' },
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
        usageSource: 'reservation',
      };
    };
    const result = await run({
      question: '分析公車交通狀況並說明',
      history: [],
      binding,
      adapter: fixtureAdapter().adapter,
      secret,
      now,
      writes: true,
      signal: new AbortController().signal,
      log: () => {},
      model,
    });
    expect(result.stopReason).toBe('TOKEN_BUDGET');
    expect(result.modelCalls).toBeLessThan(4);
    expect(result.usage.total_tokens).toBe(60 * result.modelCalls);
  });

  it('still settles trusted usage so later tool rounds can run', async () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_REQUEST_TOKENS', '5000');
    let turns = 0;
    const model: Model = async (input: ModelInput) => {
      turns += 1;
      if (input.tools?.length)
        return {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: `call_${turns}`,
                type: 'function',
                function: { name: 'get_transit', arguments: '{"action":"campus"}' },
              },
            ],
          },
          usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
          usageSource: 'provider',
        };
      return {
        message: { role: 'assistant', content: '請至公車頁確認。' },
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
        usageSource: 'provider',
      };
    };
    const result = await run({
      question: '分析公車交通狀況並說明',
      history: [],
      binding,
      adapter: fixtureAdapter().adapter,
      secret,
      now,
      writes: true,
      signal: new AbortController().signal,
      log: () => {},
      model,
    });
    expect(result.stopReason).not.toBe('TOKEN_BUDGET');
    expect(result.modelCalls).toBeGreaterThanOrEqual(3);
    expect(result.answer).toMatch(/合成301|\/bus/);
    expect(result.usage.total_tokens).toBe(60 * result.modelCalls);
  });

  it('keeps the routing hold when that call reports untrusted usage', async () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_REQUEST_TOKENS', '2500');
    const calls: ModelInput[] = [];
    const model: Model = async (input) => {
      calls.push(input);
      if (!input.tools?.length && calls.length === 1)
        return {
          message: { role: 'assistant', content: '{"tools":["get_library_catalog"]}' },
          usage: { prompt_tokens: 400, completion_tokens: 210, total_tokens: 610 },
          usageSource: 'reservation',
        };
      if (input.tools?.length)
        return {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: `call_${calls.length}`,
                type: 'function',
                function: { name: 'get_library_catalog', arguments: '{"query":"人類大歷史"}' },
              },
            ],
          },
          usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
          usageSource: 'reservation',
        };
      return {
        message: { role: 'assistant', content: '請至圖書館頁確認。' },
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
        usageSource: 'reservation',
      };
    };
    const untrusted = await run({
      question: '我想借《人類大歷史》',
      history: [],
      binding,
      adapter: fixtureAdapter().adapter,
      secret,
      now,
      writes: true,
      signal: new AbortController().signal,
      log: () => {},
      model,
      modelRouting: true,
    });
    expect(calls[0]?.tools).toBeUndefined();
    expect(untrusted.usage.prompt_tokens).toBeGreaterThanOrEqual(400);
    expect(untrusted.stopReason).toBe('TOKEN_BUDGET');
    const trustedCalls: ModelInput[] = [];
    const trustedModel: Model = async (input) => {
      trustedCalls.push(input);
      if (!input.tools?.length && trustedCalls.length === 1)
        return {
          message: { role: 'assistant', content: '{"tools":["get_library_catalog"]}' },
          usage: { prompt_tokens: 400, completion_tokens: 210, total_tokens: 610 },
          usageSource: 'provider',
        };
      if (input.tools?.length)
        return {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: `call_${trustedCalls.length}`,
                type: 'function',
                function: { name: 'get_library_catalog', arguments: '{"query":"人類大歷史"}' },
              },
            ],
          },
          usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
          usageSource: 'provider',
        };
      return {
        message: { role: 'assistant', content: '請至圖書館頁確認。' },
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
        usageSource: 'provider',
      };
    };
    const trusted = await run({
      question: '我想借《人類大歷史》',
      history: [],
      binding,
      adapter: fixtureAdapter().adapter,
      secret,
      now,
      writes: true,
      signal: new AbortController().signal,
      log: () => {},
      model: trustedModel,
      modelRouting: true,
    });
    expect(untrusted.stopReason).toBe('TOKEN_BUDGET');
    expect(trusted.modelCalls).toBeGreaterThan(untrusted.modelCalls);
  });
});
