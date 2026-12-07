import { NextResponse, type NextRequest } from 'next/server';
import type { Step } from './contracts';

/** Only a model-backed ask can take long enough for progress to matter. */
export function acceptsStepStream(request: NextRequest, action: string): boolean {
  if (action !== 'ask' || request.method !== 'POST') return false;
  return (request.headers.get('accept') ?? '')
    .split(',')
    .some((value) => value.trim().toLowerCase().startsWith('text/event-stream'));
}

/** At most this many progress events are sent; the final reply carries all steps. */
const MAX_STEP_EVENTS = 24;

/**
 * Wraps one complete, unchanged JSON handling of the request in a progress
 * stream. A step event carries only the tool name and outcome, both of which
 * the final reply also contains; summaries, arguments and results never leave
 * early. The handler's own status, body and Retry-After arrive in one final
 * `result` event, so every check, quota and plan validation still decides the
 * outcome before the person sees an answer.
 */
export function stepStreamResponse(
  handle: (onStep: (step: Step) => void) => Promise<Response>,
): NextResponse {
  const encoder = new TextEncoder();
  let open = true;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (event: 'step' | 'result', data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          open = false;
        }
      };
      let sent = 0;
      try {
        const response = await handle((step) => {
          if (sent >= MAX_STEP_EVENTS) return;
          sent += 1;
          write('step', { name: step.name, status: step.status });
        });
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          payload = { error: 'INVALID_RESPONSE' };
        }
        const retryAfter = response.headers.get('Retry-After');
        write('result', { status: response.status, ...(retryAfter ? { retryAfter } : {}), body: payload });
      } catch {
        write('result', { status: 503, body: { error: 'UNAVAILABLE' } });
      } finally {
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {
            // The reader may already be gone.
          }
        }
      }
    },
    cancel() {
      // The request signal already stops the handler; stop writing to it.
      open = false;
    },
  });
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
