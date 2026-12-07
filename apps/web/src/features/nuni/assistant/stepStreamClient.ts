export type AssistantLiveStep = { name: string; status: 'ok' | 'error' | 'cached' };
export type AssistantHttpResult = { status: number; ok: boolean; body: Record<string, unknown> };

const STEP_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const STEP_STATUS = new Set(['ok', 'error', 'cached']);

function parseBlock(block: string): { event: string; data: unknown } | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  try {
    return { event, data: JSON.parse(data.join('\n')) };
  } catch {
    return null;
  }
}

/**
 * Reads either the plain JSON reply or the progress stream of the same reply.
 * Progress is advisory and validated narrowly; only the final `result` event
 * decides the outcome, exactly like a plain JSON response would.
 */
export async function readAssistantResponse(
  response: Response,
  onStep?: (step: AssistantLiveStep) => void,
): Promise<AssistantHttpResult> {
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('text/event-stream') || !response.body) {
    const body = await response.json();
    return { status: response.status, ok: response.ok, body };
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let result: AssistantHttpResult | null = null;
  const handle = (block: string) => {
    const parsed = parseBlock(block);
    if (!parsed || !parsed.data || typeof parsed.data !== 'object') return;
    const data = parsed.data as Record<string, unknown>;
    if (parsed.event === 'step') {
      if (typeof data.name === 'string' && STEP_NAME.test(data.name) &&
          typeof data.status === 'string' && STEP_STATUS.has(data.status))
        onStep?.({ name: data.name, status: data.status as AssistantLiveStep['status'] });
    } else if (parsed.event === 'result' && typeof data.status === 'number' &&
        data.body && typeof data.body === 'object') {
      result = { status: data.status, ok: data.status >= 200 && data.status < 300, body: data.body as Record<string, unknown> };
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += value.replace(/\r\n?/g, '\n');
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      handle(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
    }
    if (done) break;
  }
  if (buffer.trim()) handle(buffer);
  if (!result) throw new Error('查詢未完成，請稍後再試。');
  return result;
}
