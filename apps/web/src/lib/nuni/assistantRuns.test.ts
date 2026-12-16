// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleAssistantRunWith } from './assistantRuns';
import type { AssistantRunDeps } from './assistantRuns';
import { SESSION_COOKIE, sealCookie, sessionContext } from './server';
import type { PlatformSession } from './server';
import type { ModelInput, ModelResult } from './assistantV2/contracts';
import type { ActionDefinition } from './assistantV2/registry';
import { createLogAuditSink } from './assistantV2/execution/audit';
import { MemoryIdempotencyStore } from './assistantV2/execution/idempotency';
import { RateLimiter } from './assistantV2/execution/rateLimit';
import { ExecutionError } from './assistantV2/execution/types';
import type { ActionHandler, JsonObject, RunContext } from './assistantV2/execution/types';

const ORIGIN = 'https://campus.example';
const SECRET = 'assistant-runs-test-secret-0123456789abcdef';
const HANDLE = `ps_${'a'.repeat(43)}`;
const FIREBASE_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJlLXZhbHVl';
const PERSONAL_FLAG = 'CAMPUS_ASSISTANT_AGENT_PERSONAL_WRITES_ENABLED';
const CLUB_FLAG = 'CAMPUS_ASSISTANT_AGENT_CLUB_WRITES_ENABLED';

const CATALOG: ActionDefinition[] = [
  {
    id: 'personal_event_create',
    domain: 'personal',
    title: '新增個人行程',
    roles: ['student'],
    risk: 'R1',
    status: 'agent',
    site: 'bff',
    uiApi: 'personal-import API',
    idempotency: 'mutationId',
    undo: { kind: 'none', reason: '測試' },
    requiresConfirmation: false,
    flag: PERSONAL_FLAG,
  },
  {
    id: 'club_post_publish',
    domain: 'club',
    title: '發布社團貼文',
    roles: ['student'],
    risk: 'R2',
    status: 'agent',
    site: 'bff',
    uiApi: 'postToGroup',
    idempotency: 'derived',
    undo: { kind: 'none', reason: '測試' },
    requiresConfirmation: true,
    flag: CLUB_FLAG,
  },
];

const parseField = (field: string) => (raw: unknown): JsonObject => {
  const value = (raw as Record<string, unknown> | null)?.[field];
  if (typeof value !== 'string' || !value.trim()) throw new ExecutionError({ code: 'invalid_args', message: '參數不正確' });
  return { [field]: value.trim() };
};

type Event = Record<string, unknown> & { type: string };
type ConfirmationEvent = Event & { type: 'step_needs_confirmation'; card: { token: string } };

function isConfirmation(event: Event): event is ConfirmationEvent {
  const card = event.card;
  return (
    event.type === 'step_needs_confirmation' &&
    typeof card === 'object' &&
    card !== null &&
    typeof (card as { token?: unknown }).token === 'string'
  );
}

const STUDENT_PRINCIPAL = { platformAccountId: 'acct-1', isPlatformOperator: false };

function harness(principal: unknown = STUDENT_PRINCIPAL) {
  const logs: string[] = [];
  const audit = createLogAuditSink((event, fields) => void logs.push(JSON.stringify({ event, ...fields })), {
    actorSecret: 'audit-secret',
  });
  const seen: RunContext[] = [];
  const execute = vi.fn(async (args: JsonObject, ctx: RunContext) => {
    seen.push(ctx);
    return { result: { saved: args.title ?? null } };
  });
  const postExecute = vi.fn(async () => ({ result: { posted: true } }));
  const handlers = new Map<string, ActionHandler>([
    [
      'personal_event_create',
      { actionId: 'personal_event_create', inputSchema: { type: 'object' }, parseArgs: parseField('title'), execute },
    ],
    [
      'club_post_publish',
      {
        actionId: 'club_post_publish',
        inputSchema: { type: 'object' },
        parseArgs: parseField('text'),
        execute: postExecute,
        preview: async (args) => ({ title: '發布貼文', effect: String(args.text), details: [], tone: 'neutral' }),
      },
    ],
  ]);
  const model = vi.fn(
    async (_input: ModelInput): Promise<ModelResult> => ({
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'personal_event_create', arguments: '{"title":"讀書"}' } }],
      },
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    }),
  );
  const deps: AssistantRunDeps = {
    catalog: CATALOG,
    handlers,
    store: new MemoryIdempotencyStore(),
    limiter: new RateLimiter(),
    planLimiter: new RateLimiter(),
    audit,
    source: () => ({ principal: async () => principal }),
    model: () => model,
    withModelSession: (work) => work(),
    now: Date.now,
  };
  return { deps, handle: handleAssistantRunWith(() => deps), execute, postExecute, model, logs, seen };
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  accept?: string;
  headers?: Record<string, string>;
  query?: string;
  cookie?: boolean;
};

function webRequest(action: string, options: RequestOptions = {}): NextRequest {
  const session = { sessionHandle: HANDLE, expiresAt: Date.now() + 3600_000 };
  const headers = new Headers({ origin: ORIGIN, ...options.headers });
  if (options.cookie !== false) {
    headers.set('cookie', `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`);
    headers.set('x-campus-session', sessionContext(session));
  }
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  if (options.accept) headers.set('accept', options.accept);
  return new NextRequest(`${ORIGIN}/api/nuni/assistant-runs/${action}${options.query ?? ''}`, {
    method: options.method ?? 'POST',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function events(response: Response): Promise<Event[]> {
  return ((await response.json()) as { events: Event[] }).events;
}

beforeEach(() => {
  vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'true');
  vi.stubEnv('CAMPUS_BACKEND', '');
  vi.stubEnv('CAMPUS_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_AGENT_ENABLED', 'true');
  vi.stubEnv(PERSONAL_FLAG, 'true');
  vi.stubEnv(CLUB_FLAG, 'true');
  vi.stubEnv('BFF_SESSION_SECRET', SECRET);
  vi.stubEnv('WEB_PUBLIC_ORIGIN', ORIGIN);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('gates and request checks', () => {
  it.each(['NUNI_CLASSROOM_ENABLED', 'CAMPUS_ASSISTANT_ENABLED', 'CAMPUS_ASSISTANT_V2_ENABLED', 'CAMPUS_ASSISTANT_AGENT_ENABLED'])(
    'returns 404 when %s is off',
    async (flag) => {
      vi.stubEnv(flag, 'false');
      const { handle, execute } = harness();
      expect((await handle(webRequest('capability', { method: 'GET' }), 'capability')).status).toBe(404);
      const start = webRequest('start', { body: { schoolId: 'pu', steps: [{ actionId: 'personal_event_create', args: { title: 'x' } }] } });
      expect((await handle(start, 'start')).status).toBe(404);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('keeps undo reachable when only the agent flag is off', async () => {
    vi.stubEnv('CAMPUS_ASSISTANT_AGENT_ENABLED', 'false');
    const { handle } = harness();
    const response = await handle(
      webRequest('undo', { body: { schoolId: 'pu', actionId: 'personal_event_create', undoToken: 'x' } }),
      'undo',
    );
    expect(response.status).not.toBe(404);
  });

  it('rejects unknown actions, wrong methods, query strings and foreign origins', async () => {
    const { handle } = harness();
    expect((await handle(webRequest('explode'), 'explode')).status).toBe(404);
    expect((await handle(webRequest('start', { method: 'GET' }), 'start')).status).toBe(405);
    expect((await handle(webRequest('capability', { method: 'POST', body: {} }), 'capability')).status).toBe(405);
    expect((await handle(webRequest('capability', { method: 'GET', query: '?x=1' }), 'capability')).status).toBe(400);
    const foreign = webRequest('start', { body: { schoolId: 'pu', steps: [] }, headers: { origin: 'https://evil.example' } });
    const response = await handle(foreign, 'start');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'ORIGIN_REJECTED' });
    const anonymous = await handle(webRequest('start', { body: { schoolId: 'pu', steps: [] }, cookie: false }), 'start');
    expect(anonymous.status).toBe(401);
  });

  it('validates the body shape', async () => {
    const { handle } = harness();
    const bad = [
      { schoolId: 'pu' },
      { schoolId: 'pu', question: 'q', consent: true, steps: [{ actionId: 'personal_event_create', args: {} }] },
      { schoolId: 'pu', steps: [], extra: 1 },
      { schoolId: 'personal', steps: [{ actionId: 'personal_event_create', args: {} }] },
      { schoolId: 'pu', steps: Array.from({ length: 13 }, () => ({ actionId: 'personal_event_create', args: {} })) },
    ];
    for (const body of bad) expect((await handle(webRequest('start', { body }), 'start')).status).toBe(422);
  });

  it('lists the actions available to this user', async () => {
    const { handle } = harness();
    const response = await handle(webRequest('capability', { method: 'GET' }), 'capability');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      enabled: true,
      actions: [
        { id: 'personal_event_create', title: '新增個人行程', risk: 'R1', requiresConfirmation: false },
        { id: 'club_post_publish', title: '發布社團貼文', risk: 'R2', requiresConfirmation: true },
      ],
    });
  });
});

describe('runs', () => {
  it('starts with explicit steps and executes them', async () => {
    const { handle, execute, seen } = harness();
    const response = await handle(
      webRequest('start', { body: { schoolId: 'pu', steps: [{ actionId: 'personal_event_create', args: { title: ' 讀書 ' } }] } }),
      'start',
    );
    expect(response.status).toBe(200);
    const list = await events(response);
    expect(list.map((e) => e.type)).toEqual(['run_planned', 'run_started', 'step_started', 'step_succeeded', 'run_finished']);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0]).toEqual({ title: '讀書' });
    expect(seen[0]?.session).toBe(HANDLE);
    expect(seen[0]).toMatchObject({ userId: 'acct-1', schoolId: 'pu', roles: ['student'] });
  });

  it('pauses for confirmation with a runToken, never raw state, then resumes exactly once', async () => {
    const { handle, postExecute } = harness();
    const first = await events(
      await handle(webRequest('start', { body: { schoolId: 'pu', steps: [{ actionId: 'club_post_publish', args: { text: '大家好' } }] } }), 'start'),
    );
    expect(first.map((e) => e.type)).toEqual(['run_planned', 'run_started', 'step_started', 'step_needs_confirmation', 'run_paused']);
    const paused = first.at(-1) as Event;
    expect(paused).not.toHaveProperty('state');
    expect(typeof paused.runToken).toBe('string');
    expect(JSON.stringify(first)).not.toContain('"state"');
    expect(postExecute).not.toHaveBeenCalled();

    const confirmation = first.find(isConfirmation);
    if (!confirmation) throw new Error('expected a step_needs_confirmation event');
    const resumeBody = { schoolId: 'pu', runToken: paused.runToken, confirmations: { s1: confirmation.card.token } };
    const second = await events(await handle(webRequest('resume', { body: resumeBody }), 'resume'));
    expect(second.map((e) => e.type)).toEqual(['run_started', 'step_started', 'step_succeeded', 'run_finished']);
    const third = await events(await handle(webRequest('resume', { body: resumeBody }), 'resume'));
    expect(third.map((e) => e.type)).toContain('step_replayed');
    expect(postExecute).toHaveBeenCalledTimes(1);
  });

  it('rejects a tampered runToken and a token for another school', async () => {
    const { handle, postExecute } = harness();
    const first = await events(
      await handle(webRequest('start', { body: { schoolId: 'pu', steps: [{ actionId: 'club_post_publish', args: { text: 'hi' } }] } }), 'start'),
    );
    const token = String((first.at(-1) as Event).runToken);
    const tampered = `${token.slice(0, 10)}${token[10] === 'A' ? 'B' : 'A'}${token.slice(11)}`;
    const response = await handle(webRequest('resume', { body: { schoolId: 'pu', runToken: tampered, confirmations: {} } }), 'resume');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'RUN_TOKEN_INVALID' });
    const otherSchool = await handle(webRequest('resume', { body: { schoolId: 'ntu', runToken: token } }), 'resume');
    expect(otherSchool.status).toBe(403);
    expect(postExecute).not.toHaveBeenCalled();
  });

  it('streams Server-Sent Events when asked', async () => {
    const { handle } = harness();
    const response = await handle(
      webRequest('start', {
        accept: 'text/event-stream',
        body: { schoolId: 'pu', steps: [{ actionId: 'personal_event_create', args: { title: '讀書' } }] },
      }),
      'start',
    );
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const body = await response.text();
    expect(body).toContain('event: run_planned');
    expect(body).toContain('event: run_finished');
  });

  it('requires consent before a question reaches the model', async () => {
    const { handle, model } = harness();
    const response = await handle(webRequest('start', { body: { schoolId: 'pu', question: '幫我排讀書' } }), 'start');
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'CONSENT_REQUIRED' });
    expect(model).not.toHaveBeenCalled();
  });

  it('plans a consented question and runs it', async () => {
    const { handle, model, execute } = harness();
    const list = await events(
      await handle(webRequest('start', { body: { schoolId: 'pu', consent: true, question: '幫我排讀書' } }), 'start'),
    );
    expect(model).toHaveBeenCalledTimes(1);
    expect(list[0]).toMatchObject({ type: 'run_planned', steps: [{ stepId: 's1', actionId: 'personal_event_create' }] });
    expect(list.at(-1)?.type).toBe('run_finished');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('runs for an admitted native session without browser cookies', async () => {
    const { handle, execute } = harness();
    const session: PlatformSession = { sessionHandle: HANDLE, expiresAt: Date.now() + 3600_000 };
    const request = webRequest('start', {
      cookie: false,
      headers: { origin: '' },
      body: { schoolId: 'pu', steps: [{ actionId: 'personal_event_create', args: { title: 'x' } }] },
    });
    const response = await handle(request, 'start', session);
    expect(response.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe('principal roles', () => {
  const startBody = { schoolId: 'pu', steps: [{ actionId: 'personal_event_create', args: { title: 'x' } }] };

  it('grants every signed-in account the student baseline only', async () => {
    const { handle, seen } = harness({ platformAccountId: 'acct-1', isPlatformOperator: false });
    expect((await handle(webRequest('start', { body: startBody }), 'start')).status).toBe(200);
    expect(seen[0]?.userId).toBe('acct-1');
    expect(seen[0]?.roles).toEqual(['student']);
  });

  it('adds platform_admin for platform operators', async () => {
    const { handle, seen } = harness({ platformAccountId: 'acct-2', isPlatformOperator: true });
    expect((await handle(webRequest('start', { body: startBody }), 'start')).status).toBe(200);
    expect(seen[0]?.userId).toBe('acct-2');
    expect(seen[0]?.roles).toEqual(['student', 'platform_admin']);
  });

  it('does not treat a truthy non-boolean operator flag as an operator', async () => {
    const { handle, seen } = harness({ platformAccountId: 'acct-3', isPlatformOperator: 'true' });
    expect((await handle(webRequest('start', { body: startBody }), 'start')).status).toBe(200);
    expect(seen[0]?.roles).toEqual(['student']);
  });

  it('rejects a malformed principal with 502', async () => {
    const malformed: unknown[] = [
      null,
      'acct-1',
      [],
      {},
      { isPlatformOperator: false },
      { platformAccountId: '', isPlatformOperator: false },
      { platformAccountId: 42, isPlatformOperator: false },
    ];
    for (const principal of malformed) {
      const { handle, execute } = harness(principal);
      const start = await handle(webRequest('start', { body: startBody }), 'start');
      expect(start.status).toBe(502);
      const capability = await handle(webRequest('capability', { method: 'GET' }), 'capability');
      expect(capability.status).toBe(502);
      expect(execute).not.toHaveBeenCalled();
    }
  });
});

describe('credentials', () => {
  it('passes the client token to handlers but never to audit, logs or responses', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { handle, logs, seen } = harness();
    const response = await handle(
      webRequest('start', {
        headers: { 'x-campus-firebase-token': FIREBASE_TOKEN },
        body: { schoolId: 'pu', steps: [{ actionId: 'personal_event_create', args: { title: 'x' } }, { actionId: 'club_post_publish', args: { text: 'y' } }] },
      }),
      'start',
    );
    const text = await response.text();
    expect(seen[0]?.credentials?.firebaseIdToken).toBe(FIREBASE_TOKEN);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toContain(FIREBASE_TOKEN);
    expect(JSON.stringify(info.mock.calls)).not.toContain(FIREBASE_TOKEN);
    expect(text).not.toContain(FIREBASE_TOKEN);
    // The sealed run token is readable base64url JSON; it must not carry the credential either.
    const token = String((JSON.parse(text) as { events: Event[] }).events.at(-1)?.runToken);
    const payload = Buffer.from(token.split('.')[0] ?? '', 'base64url').toString('utf8');
    expect(payload).not.toContain(FIREBASE_TOKEN);
  });

  it('rejects a malformed client token', async () => {
    const { handle, execute } = harness();
    const response = await handle(
      webRequest('start', {
        headers: { 'x-campus-firebase-token': 'not a token' },
        body: { schoolId: 'pu', steps: [{ actionId: 'personal_event_create', args: { title: 'x' } }] },
      }),
      'start',
    );
    expect(response.status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });
});
