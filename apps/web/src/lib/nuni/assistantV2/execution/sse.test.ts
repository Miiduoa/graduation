// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeSse, streamRun } from './sse';
import type { ProgressEvent } from './types';

const decoder = new TextDecoder();

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text;
    text += decoder.decode(value);
  }
}

async function* events(...items: ProgressEvent[]): AsyncGenerator<ProgressEvent, void, undefined> {
  for (const item of items) yield item;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('encodeSse', () => {
  it('formats an event frame', () => {
    expect(encodeSse({ type: 'run_finished', runId: 'r', completed: 2 })).toBe(
      'event: run_finished\ndata: {"type":"run_finished","runId":"r","completed":2}\n\n',
    );
  });

  it('keeps multi-line text on a single data line', () => {
    const frame = encodeSse({
      type: 'step_failed',
      runId: 'r',
      stepId: 's1',
      actionId: 'a',
      code: 'x',
      message: '第一行\n第二行',
      retryable: false,
    });
    expect(frame.split('\n')).toHaveLength(4);
    expect(frame.startsWith('event: step_failed\ndata: ')).toBe(true);
    expect(frame.endsWith('\n\n')).toBe(true);
  });
});

describe('streamRun', () => {
  it('streams every event in order and closes', async () => {
    const text = await readAll(
      streamRun(
        events(
          { type: 'run_started', runId: 'r', totalSteps: 0, resumed: false },
          { type: 'run_finished', runId: 'r', completed: 0 },
        ),
      ),
    );
    expect(text.indexOf('event: run_started')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('event: run_finished')).toBeGreaterThan(text.indexOf('event: run_started'));
  });

  it('sends a heartbeat comment while waiting', async () => {
    vi.useFakeTimers();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* slow(): AsyncGenerator<ProgressEvent, void, undefined> {
      await gate;
      yield { type: 'run_finished', runId: 'r', completed: 0 };
    }
    const reader = streamRun(slow(), { heartbeatMs: 15_000 }).getReader();
    const first = reader.read();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(decoder.decode((await first).value)).toBe(': heartbeat\n\n');

    release();
    expect(decoder.decode((await reader.read()).value)).toContain('event: run_finished');
    expect((await reader.read()).done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not queue repeated heartbeats behind a paused reader', async () => {
    vi.useFakeTimers();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    async function* slow(): AsyncGenerator<ProgressEvent, void, undefined> {
      await gate;
      yield { type: 'run_finished', runId: 'r', completed: 0 };
    }
    const stream = streamRun(slow(), { heartbeatMs: 15_000 });
    await vi.advanceTimersByTimeAsync(60_000);
    release();
    const text = await readAll(stream);
    expect(text.match(/: heartbeat\n\n/g)).toHaveLength(1);
    expect(text).toContain('event: run_finished');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes when the abort signal fires', async () => {
    const controller = new AbortController();
    async function* hanging(): AsyncGenerator<ProgressEvent, void, undefined> {
      yield { type: 'run_started', runId: 'r', totalSteps: 1, resumed: false };
      await new Promise<void>(() => undefined);
    }
    const reader = streamRun(hanging(), { signal: controller.signal }).getReader();
    expect(decoder.decode((await reader.read()).value)).toContain('run_started');
    const pending = reader.read();
    controller.abort();
    expect((await pending).done).toBe(true);
  });

  it('closes immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const text = await readAll(
      streamRun(events({ type: 'run_finished', runId: 'r', completed: 0 }), { signal: controller.signal }),
    );
    expect(text).toBe('');
  });

  it.each(['pre-abort', 'live-abort', 'cancel'] as const)(
    'releases resources when iterator.return throws synchronously (%s)',
    async (operation) => {
      vi.useFakeTimers();
      const controller = new AbortController();
      const close = vi.fn(() => { throw new Error('source cleanup failed'); });
      const source: AsyncIterable<ProgressEvent> = {
        [Symbol.asyncIterator]() {
          return {
            next: () => new Promise<IteratorResult<ProgressEvent>>(() => undefined),
            return: close,
          };
        },
      };
      if (operation === 'pre-abort') controller.abort();
      const reader = streamRun(source, { signal: controller.signal }).getReader();
      if (operation === 'cancel') {
        await reader.cancel();
      } else {
        const pending = reader.read();
        if (operation === 'live-abort') controller.abort();
        expect((await pending).done).toBe(true);
      }
      expect(close).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(['abort-then-cancel', 'cancel-then-abort'] as const)(
    'returns the source only once with a queued heartbeat (%s)',
    async (operation) => {
      vi.useFakeTimers();
      const controller = new AbortController();
      const close = vi.fn(async () => ({ done: true as const, value: undefined }));
      const source: AsyncIterable<ProgressEvent> = {
        [Symbol.asyncIterator]() {
          return {
            next: () => new Promise<IteratorResult<ProgressEvent>>(() => undefined),
            return: close,
          };
        },
      };
      const reader = streamRun(source, { signal: controller.signal, heartbeatMs: 15_000 }).getReader();
      await vi.advanceTimersByTimeAsync(15_000);
      if (operation === 'abort-then-cancel') {
        controller.abort();
        expect(close).toHaveBeenCalledTimes(1);
        await reader.cancel();
      } else {
        await reader.cancel();
        controller.abort();
      }
      expect(close).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('reports source errors as a generic error event', async () => {
    async function* broken(): AsyncGenerator<ProgressEvent, void, undefined> {
      yield { type: 'run_started', runId: 'r', totalSteps: 1, resumed: false };
      throw new Error('boom secret detail');
    }
    const text = await readAll(streamRun(broken()));
    expect(text).toContain('event: error');
    expect(text).toContain('stream_error');
    expect(text).not.toContain('boom secret detail');
  });

  it('returns the source generator when the consumer cancels', async () => {
    let cleaned = false;
    async function* source(): AsyncGenerator<ProgressEvent, void, undefined> {
      try {
        yield { type: 'run_started', runId: 'r', totalSteps: 2, resumed: false };
        yield { type: 'run_finished', runId: 'r', completed: 0 };
      } finally {
        cleaned = true;
      }
    }
    const reader = streamRun(source()).getReader();
    await reader.read();
    await reader.cancel();
    await Promise.resolve();
    expect(cleaned).toBe(true);
  });
});
