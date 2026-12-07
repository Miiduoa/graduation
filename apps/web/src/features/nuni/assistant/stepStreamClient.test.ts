import { describe, expect, it, vi } from 'vitest';
import { readAssistantResponse } from './stepStreamClient';

function streamed(chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

describe('readAssistantResponse', () => {
  it('reports validated steps and returns only the final result', async () => {
    const onStep = vi.fn();
    const result = await readAssistantResponse(streamed([
      'event: step\ndata: {"name":"get_transit","status":"ok"}\n\nevent: st',
      'ep\ndata: {"name":"<script>","status":"ok"}\n\n',
      'event: step\r\ndata: {"name":"get_schedule","status":"weird"}\r\n\r\n',
      'event: step\ndata: {"name":"get_schedule","status":"error"}\n\n',
      'event: result\ndata: {"status":200,"body":{"answer":"好","steps":[]}}\n\n',
    ]), onStep);
    expect(onStep.mock.calls.map(([step]) => step)).toEqual([
      { name: 'get_transit', status: 'ok' },
      { name: 'get_schedule', status: 'error' },
    ]);
    expect(result).toEqual({ status: 200, ok: true, body: { answer: '好', steps: [] } });
  });

  it('keeps a failed status from the final event', async () => {
    const result = await readAssistantResponse(streamed([
      'event: result\ndata: {"status":429,"retryAfter":"30","body":{"error":"RATE_LIMITED"}}',
    ]));
    expect(result).toEqual({ status: 429, ok: false, body: { error: 'RATE_LIMITED' } });
  });

  it('treats a stream that ends without a result as unfinished', async () => {
    await expect(readAssistantResponse(streamed(['event: step\ndata: {"name":"get_transit","status":"ok"}\n\n'])))
      .rejects.toThrow('查詢未完成');
  });

  it('reads an ordinary JSON reply unchanged', async () => {
    const result = await readAssistantResponse(Response.json({ error: 'CONSENT_REQUIRED' }, { status: 422 }));
    expect(result).toEqual({ status: 422, ok: false, body: { error: 'CONSENT_REQUIRED' } });
  });
});
