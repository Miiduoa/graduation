if (typeof window !== 'undefined') throw new Error('Server only');

import type { ProgressEvent } from './types';

export const DEFAULT_HEARTBEAT_MS = 15_000;

/** One SSE frame. JSON.stringify never emits raw newlines, so data stays on a single line. */
export function encodeSse<T extends { type: string }>(event: T): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export type StreamRunOptions = {
  /** Comment line interval that keeps proxies from closing an idle stream. Default 15s. */
  heartbeatMs?: number;
  /** When aborted, the stream closes and the source generator is returned. */
  signal?: AbortSignal;
};

/** Turns a run's progress events into a Server-Sent Events byte stream. */
export function streamRun(
  source: AsyncIterable<ProgressEvent>,
  options: StreamRunOptions = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const iterator = source[Symbol.asyncIterator]();
  const handles: { timer?: ReturnType<typeof setInterval>; onAbort?: () => void } = {};
  let finished = false;
  let sourceClosing = false;

  const closeSource = () => {
    if (sourceClosing) return;
    sourceClosing = true;
    try {
      void Promise.resolve(iterator.return?.()).catch(() => undefined);
    } catch {
      // A custom iterator may throw before returning a promise.
    }
  };

  const finish = (controller?: ReadableStreamDefaultController<Uint8Array>) => {
    if (finished) return;
    finished = true;
    if (handles.timer !== undefined) clearInterval(handles.timer);
    if (handles.onAbort) options.signal?.removeEventListener('abort', handles.onAbort);
    try {
      controller?.close();
    } catch {
      // Already closed or cancelled.
    }
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      handles.timer = setInterval(() => {
        if (finished || (controller.desiredSize ?? 0) <= 0) return;
        try {
          controller.enqueue(encoder.encode(': heartbeat\n\n'));
        } catch {
          finish();
        }
      }, heartbeatMs);
      (handles.timer as unknown as { unref?: () => void }).unref?.();

      handles.onAbort = () => {
        closeSource();
        finish(controller);
      };
      const signal = options.signal;
      if (signal) {
        if (signal.aborted) handles.onAbort();
        else signal.addEventListener('abort', handles.onAbort, { once: true });
      }
    },
    async pull(controller) {
      if (finished) return;
      try {
        const next = await iterator.next();
        if (finished) return;
        if (next.done) {
          finish(controller);
          return;
        }
        controller.enqueue(encoder.encode(encodeSse(next.value)));
      } catch {
        if (finished) return;
        // Never forward raw error text to the client.
        try {
          controller.enqueue(encoder.encode(encodeSse({ type: 'error', code: 'stream_error' })));
        } finally {
          finish(controller);
          closeSource();
        }
      }
    },
    cancel() {
      closeSource();
      finish();
    },
  });
}
