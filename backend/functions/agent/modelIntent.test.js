'use strict';

const {
  INTENT_NAMES,
  READ_COUNTERPART,
  buildIntentMessages,
  guardIntent,
  modelIntentConfig,
  resolveIntent,
} = require('./modelIntent');
const { INTENT_WRITE_PLANS } = require('./intentWritePlan');

const ENV = { ASSISTANT_INTENT_MODEL: 'groq', GROQ_API_KEY: 'test-key' };

function modelReply(content, { ok = true } = {}) {
  return jest.fn(async () => ({
    ok,
    json: async () => ({ choices: [{ message: { content } }] }),
  }));
}

describe('modelIntentConfig', () => {
  test('stays off unless explicitly enabled with a key', () => {
    expect(modelIntentConfig({})).toBeNull();
    expect(modelIntentConfig({ GROQ_API_KEY: 'k' })).toBeNull();
    expect(modelIntentConfig({ ASSISTANT_INTENT_MODEL: 'groq' })).toBeNull();
    expect(modelIntentConfig(ENV)).toMatchObject({ apiKey: 'test-key', timeoutMs: 2500 });
  });
});

describe('buildIntentMessages', () => {
  test('lists every routable intent and keeps the user text separate', () => {
    const [system, user] = buildIntentMessages('今天有什麼課');
    for (const name of INTENT_NAMES) expect(system.content).toContain(`- ${name}：`);
    expect(user).toEqual({ role: 'user', content: '今天有什麼課' });
  });
});

describe('guardIntent', () => {
  test('every write intent has a read counterpart', () => {
    for (const name of Object.keys(INTENT_WRITE_PLANS)) {
      expect(INTENT_NAMES).toContain(READ_COUNTERPART[name]);
    }
  });

  test('routes a question about a write intent to its read intent', () => {
    expect(guardIntent({ name: 'leave_request', source: 'rich' }, '查一下請假進度')).toMatchObject({
      name: 'leave_status',
      guardedFrom: 'leave_request',
      source: 'rich_read_guard',
    });
    expect(guardIntent({ name: 'reserve_seat', source: 'rich' }, '怎麼預約圖書館座位').name).toBe('pois');
  });

  test('keeps a real change request on its write intent', () => {
    expect(guardIntent({ name: 'leave_request', source: 'rich' }, '幫我請明天的病假').name).toBe('leave_request');
  });

  test('prefers the rules when the model answers a change request as a lookup', () => {
    const rules = { name: 'reserve_seat', source: 'rich' };
    expect(guardIntent({ name: 'pois', source: 'model' }, '幫我預約明天的圖書館座位', rules)).toMatchObject({
      name: 'reserve_seat',
      modelIntent: 'pois',
      source: 'rich_write_guard',
    });
  });
});

describe('resolveIntent', () => {
  test('uses the rules when the model is not enabled', async () => {
    const fetchImpl = jest.fn();
    const result = await resolveIntent('這週有哪些作業要交？', { env: {}, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.name).toBe('assignment_status');
  });

  test('uses a schema-valid model answer', async () => {
    const fetchImpl = modelReply('{"intent":"credit_audit","kind":"read","confidence":0.9}');
    const result = await resolveIntent('畢業門檻我還差多少', { env: ENV, fetchImpl });
    expect(result).toMatchObject({ name: 'credit_audit', source: 'model', confidence: 0.9 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ temperature: 0, response_format: { type: 'json_object' } });
    expect(init.headers.Authorization).toBe('Bearer test-key');
  });

  test('the read guard also applies to the model', async () => {
    const fetchImpl = modelReply('{"intent":"leave_request","kind":"write","confidence":0.95}');
    const result = await resolveIntent('如何請假', { env: ENV, fetchImpl });
    expect(result).toMatchObject({ name: 'leave_status', source: 'model_read_guard' });
  });

  test.each([
    ['an unknown intent', '{"intent":"delete_everything","kind":"write","confidence":1}'],
    ['malformed JSON', 'intent: menus'],
    ['low confidence', '{"intent":"events","kind":"read","confidence":0.2}'],
    ['a missing field', '{"intent":"menus","confidence":0.9}'],
  ])('falls back to the rules for %s', async (_label, content) => {
    const result = await resolveIntent('今天學餐吃什麼', { env: ENV, fetchImpl: modelReply(content) });
    expect(result).toMatchObject({ name: 'menus', source: 'rich' });
  });

  test('falls back to the rules when the provider fails or times out', async () => {
    const failing = jest.fn(async () => {
      throw new Error('network down');
    });
    expect((await resolveIntent('今天學餐吃什麼', { env: ENV, fetchImpl: failing })).name).toBe('menus');
    expect((await resolveIntent('今天學餐吃什麼', { env: ENV, fetchImpl: modelReply('{}', { ok: false }) })).name)
      .toBe('menus');
    const hanging = jest.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    }));
    const slowEnv = { ...ENV, ASSISTANT_INTENT_MODEL_TIMEOUT_MS: '20' };
    expect((await resolveIntent('今天學餐吃什麼', { env: slowEnv, fetchImpl: hanging })).name).toBe('menus');
  });

  test('never asks the model about low-information input', async () => {
    const fetchImpl = modelReply('{"intent":"menus","kind":"read","confidence":1}');
    const result = await resolveIntent('嗯', { env: ENV, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.askClarify).toBe(true);
  });

  test('propagates the caller cancelling the request', async () => {
    const controller = new AbortController();
    const fetchImpl = jest.fn(async () => {
      controller.abort(new Error('caller cancelled'));
      throw new Error('aborted');
    });
    await expect(resolveIntent('今天學餐吃什麼', { env: ENV, fetchImpl, signal: controller.signal }))
      .rejects.toThrow('caller cancelled');
  });
});
