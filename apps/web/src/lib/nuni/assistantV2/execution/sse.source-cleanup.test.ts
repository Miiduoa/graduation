// @vitest-environment node
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { describe, it } from 'vitest';
import { streamRun } from './sse';
import type { ProgressEvent } from './types';

const event: ProgressEvent = { type: 'run_finished', runId: 'r', completed: 0 };
const errorFrame = 'event: error\ndata: {"type":"error","code":"stream_error"}\n\n';

async function drain(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

describe('streamRun source failure cleanup', () => {
  for (const failure of ['throw-next', 'reject-next', 'serialize'] as const) {
    for (const cleanup of ['resolve', 'reject', 'throw'] as const) {
      it(`returns the iterator once on ${failure} with ${cleanup} cleanup`, async () => {
        const controller = new AbortController();
        let calls = 0;
        const cyclic = { ...event, cycle: {} as unknown };
        cyclic.cycle = cyclic;
        const source: AsyncIterable<ProgressEvent> = {
          [Symbol.asyncIterator]() {
            return {
              next() {
                if (failure === 'throw-next') throw new Error('private next error');
                if (failure === 'reject-next') return Promise.reject(new Error('private next error'));
                return Promise.resolve({ done: false as const, value: cyclic });
              },
              return() {
                calls++;
                if (cleanup === 'throw') throw new Error('private cleanup error');
                if (cleanup === 'reject') return Promise.reject(new Error('private cleanup error'));
                return Promise.resolve({ done: true as const, value: undefined });
              },
            };
          },
        };
        assert.equal(await drain(streamRun(source, { signal: controller.signal })), errorFrame);
        assert.equal(calls, 1);
        assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
        controller.abort();
        assert.equal(calls, 1);
      });
    }
  }

  it('preserves the generic frame when returning the iterator aborts synchronously', async () => {
    const controller = new AbortController();
    let calls = 0;
    const source: AsyncIterable<ProgressEvent> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => Promise.reject(new Error('private next error')),
          return() {
            calls++;
            controller.abort();
            return Promise.resolve({ done: true as const, value: undefined });
          },
        };
      },
    };
    assert.equal(await drain(streamRun(source, { signal: controller.signal })), errorFrame);
    assert.equal(calls, 1);
    assert.equal(controller.signal.aborted, true);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  });

  it('does not call return after ordinary EOF', async () => {
    const controller = new AbortController();
    let calls = 0;
    let nextCalls = 0;
    const source: AsyncIterable<ProgressEvent> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            return Promise.resolve(nextCalls++ === 0
              ? { done: false as const, value: event }
              : { done: true as const, value: undefined });
          },
          return() {
            calls++;
            return Promise.resolve({ done: true as const, value: undefined });
          },
        };
      },
    };
    assert.match(await drain(streamRun(source, { signal: controller.signal })), /event: run_finished/);
    assert.equal(calls, 0);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    controller.abort();
    assert.equal(calls, 0);
  });

  it('does not return twice when pending next rejects after consumer cancellation', async () => {
    const controller = new AbortController();
    let calls = 0;
    let fail!: (reason: Error) => void;
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const source: AsyncIterable<ProgressEvent> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            started();
            return new Promise<IteratorResult<ProgressEvent>>((_resolve, reject) => { fail = reject; });
          },
          return() {
            calls++;
            return Promise.resolve({ done: true as const, value: undefined });
          },
        };
      },
    };
    const reader = streamRun(source, { signal: controller.signal }).getReader();
    const pending = reader.read();
    await entered;
    await reader.cancel();
    fail(new Error('late error'));
    await Promise.resolve();
    assert.equal((await pending).done, true);
    assert.equal(calls, 1);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  });
});
