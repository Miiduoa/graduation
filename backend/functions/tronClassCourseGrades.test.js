const { EventEmitter } = require('events');

jest.mock('https', () => ({ request: jest.fn() }));
const https = require('https');
const { tcFetchSelfScoreStrict, tcFetchAnnounceScoreSettingsStrict, setCampusHttpFetch } = require('./tronClassScraper');

function respond({ status = 200, body = '{}' } = {}) {
  https.request.mockImplementationOnce((_options, callback) => {
    const request = new EventEmitter();
    request.destroy = jest.fn();
    request.end = jest.fn(() => {
      const response = new EventEmitter();
      response.statusCode = status;
      response.headers = { 'content-type': 'application/json' };
      callback(response);
      process.nextTick(() => { response.emit('data', Buffer.from(body)); response.emit('end'); });
    });
    return request;
  });
}

beforeEach(() => { https.request.mockReset(); setCampusHttpFetch(null); });
afterEach(() => { jest.useRealTimers(); setCampusHttpFetch(null); });

describe.each([
  ['self score', tcFetchSelfScoreStrict, '/api/course/123/student-self-score', 'self_score'],
  ['publication settings', tcFetchAnnounceScoreSettingsStrict, '/api/courses/123/announce-score-settings', 'announce_score_settings'],
])('strict course %s read', (_name, read, path, key) => {
  test('uses only the fixed authenticated GET and preserves a real zero', async () => {
    const value = { [key]: { total_score: 0, raw_score: 0 } };
    respond({ body: JSON.stringify(value) });
    await expect(read({ session: 'synthetic-cookie' }, 123)).resolves.toEqual(value);
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.calls[0][0]).toMatchObject({
      hostname: 'tronclass.pu.edu.tw', path, method: 'GET', headers: { Cookie: 'session=synthetic-cookie' },
    });
  });

  test.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '123', '../profile', null,
    { toString() { throw new Error('must not coerce a caller object'); } },
  ])('rejects invalid course scope before constructing a URL (%#)', async id => {
    await expect(read({}, id)).rejects.toMatchObject({ status: 400 });
    expect(https.request).not.toHaveBeenCalled();
  });

  test.each([301, 307, 308, 404, 429, 500, 503])('does not fall back or follow HTTP %s', async status => {
    respond({ status });
    await expect(read({}, 123)).rejects.toMatchObject({ status });
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test.each([302, 401, 403])('retains expired-session handling for HTTP %s', async status => {
    respond({ status });
    await expect(read({}, 123)).rejects.toThrow('session 已失效');
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test.each([null, [], {}, { unrelated: {} }, { error: 'private' }, { success: false }])(
    'rejects missing/malformed school envelopes (%#)', async value => {
      respond({ body: JSON.stringify(value) });
      await expect(read({}, 123)).rejects.toMatchObject({ status: 502 });
    },
  );

  test.each([null, [], 'not-a-record', 0])('does not invent a score object from %p', async value => {
    respond({ body: JSON.stringify({ [key]: value }) });
    await expect(read({}, 123)).rejects.toMatchObject({ status: 502 });
  });

  test.each([{ error: 'private' }, { errors: [] }, { success: false }, { status: 503 }])(
    'rejects failure envelopes even with a score-shaped member (%#)', async error => {
      respond({ body: JSON.stringify({ [key]: { total_score: 99 }, ...error }) });
      await expect(read({}, 123)).rejects.toMatchObject({ status: 502 });
    },
  );

  test('does not echo malformed private JSON or turn it into an empty success', async () => {
    respond({ body: '{"private-student-content" invalid}' });
    await expect(read({}, 123)).rejects.toMatchObject({ message: 'HTTP 502', status: 502 });
  });

  test('bounds the small scalar response and cancels oversized bytes', async () => {
    respond({ body: JSON.stringify({ [key]: { private: 'x'.repeat(64 * 1024) } }) });
    await expect(read({}, 123)).rejects.toThrow('too large');
    expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
  });

  test('honors an already-aborted caller before any school request', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(read({}, 123, { signal: controller.signal })).rejects.toMatchObject({ code: 'ABORT_ERR' });
    expect(https.request).not.toHaveBeenCalled();
  });

  test('uses the remaining deadline and never retries a stalled read', async () => {
    jest.useFakeTimers();
    https.request.mockImplementation(() => {
      const request = new EventEmitter();
      request.end = jest.fn(); request.destroy = jest.fn();
      return request;
    });
    const pending = expect(read({}, 123, { timeoutMs: 30 })).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(30);
    await pending;
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
  });

  test('forwards cancellation to the configured relay without a direct retry', async () => {
    const controller = new AbortController();
    const relay = jest.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      queueMicrotask(() => controller.abort());
    }));
    setCampusHttpFetch(relay);
    await expect(read({}, 123, { signal: controller.signal })).rejects.toThrow();
    expect(relay).toHaveBeenCalledTimes(1);
    expect(https.request).not.toHaveBeenCalled();
  });
});
