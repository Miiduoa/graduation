import { AsyncLocalStorage } from 'node:async_hooks';
import { maskMessages } from './privacy';
import {
  assistantModelConfig,
  assistantProviderQuota,
  billedRequestTokens,
  bounded,
  bytes,
  estimateTokens,
  object,
  V2Error,
  type Message,
  type Model,
  type ModelResult,
  type ProviderKind,
  type ToolCall,
  type UsageSource,
} from './contracts';
function jsonArguments(raw: string): string {
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    return '{}';
  }
}
const EXTRAS_MAX_BYTES = 8192;
function extrasSizeOk(value: unknown): boolean {
  try {
    const size = bytes(value);
    return size > 0 && size <= EXTRAS_MAX_BYTES;
  } catch {
    return false;
  }
}
/** Thought signatures and Gemini extra_content only. Unknown fields are dropped. */
function providerExtras(source: {
  extra_content?: unknown;
  thought_signature?: unknown;
}): Pick<Message, 'extra_content' | 'thought_signature'> {
  const out: Pick<Message, 'extra_content' | 'thought_signature'> = {};
  if (source.extra_content !== undefined && extrasSizeOk(source.extra_content))
    out.extra_content = source.extra_content;
  if (
    typeof source.thought_signature === 'string' &&
    source.thought_signature.length > 0 &&
    source.thought_signature.length <= EXTRAS_MAX_BYTES
  )
    out.thought_signature = source.thought_signature;
  return out;
}
export function providerMessageExtras(message: {
  extra_content?: unknown;
  thought_signature?: unknown;
}): Pick<Message, 'extra_content' | 'thought_signature'> {
  return providerExtras(message);
}
export function formatProviderMessages(
  messages: Message[],
  options?: { retainExtras?: boolean },
): Message[] {
  return messages.map((message) => {
    const content =
      message.content == null
        ? ''
        : typeof message.content === 'string'
          ? message.content
          : JSON.stringify(message.content);
    const extras = options?.retainExtras ? providerExtras(message) : {};
    const out: Message = { role: message.role, content, ...extras };
    if (message.tool_call_id != null) out.tool_call_id = String(message.tool_call_id);
    if (message.tool_calls?.length)
      out.tool_calls = message.tool_calls.map((call) => ({
        id: String(call.id),
        type: 'function',
        function: {
          name: call.function.name,
          arguments: jsonArguments(call.function.arguments),
        },
        ...(options?.retainExtras ? providerExtras(call) : {}),
      }));
    return out;
  });
}
export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const GEMINI_CHAT_URL =
  'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
export const DEFAULT_FALLBACK_MODEL = '@cf/openai/gpt-oss-120b';
export const PROVIDER_ATTEMPT_MS = 12000;
const ALLOWED_CHAT_URLS = new Set([GROQ_URL, GEMINI_CHAT_URL]);
export const PROVIDER_USER_MESSAGES: Record<string, string> = {
  PROVIDER_EGRESS_DENIED: '模型服務目前拒絕此主機連線。若未設定備援，請稍後再試或改用校園頁面查詢。',
  PROVIDER_FORBIDDEN: '模型服務拒絕此次連線，請稍後再試或改用校園頁面查詢。',
  PROVIDER_MODEL_FORBIDDEN: '指定模型目前無法使用，請稍後再試或改用校園頁面查詢。',
  PROVIDER_AUTH_FAILED: '模型服務設定有誤，請稍後再試或改用校園頁面查詢。',
  PROVIDER_UNAVAILABLE: '模型服務暫時無法使用，請稍後再試或改用校園頁面查詢。',
  PROVIDER_ALL_FAILED: '主要與備援模型都無法連線，請稍後再試，或改用校園頁面查詢課表、作業與點餐。',
  PROVIDER_NETWORK_ERROR: '無法連線模型服務，請稍後再試或改用校園頁面查詢。',
  PROVIDER_TIMEOUT: '模型回應逾時，請稍後再試。',
  PROVIDER_CIRCUIT_OPEN: '模型服務暫時中斷，請稍後再試或改用校園頁面查詢。',
  PROVIDER_INVALID_RESPONSE: '模型回覆無法使用，請稍後再試。',
  PROVIDER_RATE_LIMITED: '模型查詢次數已達上限，請稍後再試。',
  PROVIDER_HISTORY_INCOMPATIBLE: '目前模型無法接續這輪工具結果，請稍後再試或改用校園頁面查詢。',
};
export function providerUserMessage(code: string): string {
  return PROVIDER_USER_MESSAGES[code] || '查詢未完成，請稍後再試或改用校園頁面。';
}
export function logProviderError(provider: string, status: number, errorClass: string, providerCode?: string) {
  console.info(
    JSON.stringify({
      event: 'provider.http_error',
      provider,
      status,
      errorClass,
      ...(providerCode ? { providerCode } : {}),
    }),
  );
}
function logProviderAnswered(provider: ProviderKind) {
  console.info(JSON.stringify({ event: 'provider.answered', provider }));
}
export function fallbackReady(): boolean {
  const account = process.env.CAMPUS_ASSISTANT_V2_FALLBACK_ACCOUNT_ID?.trim() || '';
  const token = process.env.CAMPUS_ASSISTANT_V2_FALLBACK_API_TOKEN?.trim() || '';
  return /^[A-Za-z0-9_-]{8,128}$/.test(account) && token.length >= 8 && token.length <= 256;
}
export function geminiReady(): boolean {
  const key = process.env.CAMPUS_ASSISTANT_V2_GEMINI_API_KEY?.trim() || '';
  const model = process.env.CAMPUS_ASSISTANT_V2_GEMINI_MODEL?.trim() || '';
  return key.length >= 8 && key.length <= 256 && /^[\w./:-]{1,80}$/.test(model);
}
export function fallbackUrl(account: string): string {
  return (
    'https://api.cloudflare.com/client/v4/accounts/' +
    encodeURIComponent(account) +
    '/ai/v1/chat/completions'
  );
}
function allowedChatUrl(url: string): boolean {
  if (ALLOWED_CHAT_URLS.has(url)) return true;
  const account = process.env.CAMPUS_ASSISTANT_V2_FALLBACK_ACCOUNT_ID?.trim() || '';
  return Boolean(account) && url === fallbackUrl(account);
}
export function providerError(status: number, body: string, retryAfter?: string | null) {
  const parsed =
    retryAfter && /^\d+$/.test(retryAfter)
      ? Number(retryAfter)
      : retryAfter
        ? (Date.parse(retryAfter) - Date.now()) / 1000
        : 30;
  const seconds = Math.max(1, Math.min(60, Number.isFinite(parsed) ? Math.ceil(parsed) : 30));
  if (status === 400) {
    let code: unknown;
    try {
      code = JSON.parse(body)?.error?.code;
    } catch {}
    const allowed = [
      'tool_use_failed',
      'json_validate_failed',
      'context_length_exceeded',
      'invalid_request_error',
    ];
    return new V2Error(
      400,
      'PROVIDER_BAD_REQUEST',
      undefined,
      typeof code === 'string' && allowed.includes(code) ? code : 'invalid_request_error',
    );
  }
  if (status === 401) return new V2Error(503, 'PROVIDER_AUTH_FAILED');
  if (status === 403)
    return new V2Error(
      503,
      body.includes('Access denied. Please check your network settings.')
        ? 'PROVIDER_EGRESS_DENIED'
        : /model.*(permission|not allowed|access|blocked)/i.test(body)
          ? 'PROVIDER_MODEL_FORBIDDEN'
          : 'PROVIDER_FORBIDDEN',
    );
  if (status === 429) return new V2Error(429, 'PROVIDER_RATE_LIMITED', seconds);
  return new V2Error(503, 'PROVIDER_UNAVAILABLE');
}
async function body(response: Response, signal: AbortSignal, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new V2Error(502, 'PROVIDER_INVALID_RESPONSE');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await bounded(() => reader.read(), signal, 12000);
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        if (!response.ok) {
          chunks.push(value.subarray(0, Math.max(0, max - (size - value.byteLength))));
          break;
        }
        throw new V2Error(502, 'PROVIDER_INVALID_RESPONSE');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    void reader.cancel().catch(() => {});
  }
}
type ChatOptions = {
  provider: ProviderKind;
  url: string;
  key: string;
  model: string;
  groqFields: boolean;
  retainExtras: boolean;
};
function promptEstimate(input: Parameters<Model>[0]): number {
  return estimateTokens({ messages: input.messages, tools: input.tools });
}
export function providerReservation(input: Parameters<Model>[0]): number {
  return promptEstimate(input) + input.max_completion_tokens + 128;
}
export function parseCompletion(raw: string, estimate = 0): ModelResult {
  try {
    const data = object(JSON.parse(raw));
    if (!Array.isArray(data.choices) || data.choices.length !== 1) throw new Error();
    const choice = object(data.choices[0]),
      message = object(choice.message);
    const calls = message.tool_calls;
    if (
      calls !== undefined &&
      (!Array.isArray(calls) ||
        calls.length > 16 ||
        calls.some((c) => {
          const v = object(c),
            f = object(v.function);
          return (
            v.type !== 'function' ||
            typeof v.id !== 'string' ||
            v.id.length > 150 ||
            typeof f.name !== 'string' ||
            f.name.length > 100 ||
            typeof f.arguments !== 'string' ||
            f.arguments.length > 8192
          );
        }))
    )
      throw new Error();
    if (
      (!Array.isArray(calls) || !calls.length) &&
      (typeof message.content !== 'string' || !message.content.trim())
    )
      throw new Error();
    const usage = data.usage && typeof data.usage === 'object' ? object(data.usage) : {};
    const complete =
      ['prompt_tokens', 'completion_tokens', 'total_tokens'].every(
        (k) => Number.isSafeInteger(usage[k]) && Number(usage[k]) >= 0,
      ) && usage.total_tokens === Number(usage.prompt_tokens) + Number(usage.completion_tokens);
    const completion = bytes(message.content ?? '') + (calls ? bytes(calls) : 0);
    const usageSource: UsageSource = complete ? 'provider' : 'reservation';
    const toolCalls: ToolCall[] | undefined = Array.isArray(calls)
      ? calls.map((c) => {
          const v = object(c);
          const f = object(v.function);
          return {
            id: String(v.id),
            type: 'function' as const,
            function: { name: String(f.name), arguments: String(f.arguments) },
            ...providerExtras(v),
          };
        })
      : undefined;
    return {
      message: {
        role: 'assistant',
        content: typeof message.content === 'string' ? message.content : null,
        ...providerExtras(message),
        ...(toolCalls ? { tool_calls: toolCalls } : {}),
      },
      usage: complete
        ? (usage as ModelResult['usage'])
        : {
            prompt_tokens: Math.max(1, estimate),
            completion_tokens: completion,
            total_tokens: Math.max(1, estimate) + completion,
          },
      usageSource,
      finishReason: String(choice.finish_reason),
    };
  } catch {
    throw new V2Error(502, 'PROVIDER_INVALID_RESPONSE');
  }
}
async function completeChat(
  options: ChatOptions,
  input: Parameters<Model>[0],
  fetcher: typeof fetch,
  circuit: { blockedUntil: number },
): Promise<ModelResult> {
  if (!options.key) throw new V2Error(503, 'PROVIDER_UNAVAILABLE');
  if (!allowedChatUrl(options.url)) throw new V2Error(503, 'PROVIDER_UNAVAILABLE');
  if (Date.now() < circuit.blockedUntil) throw new V2Error(503, 'PROVIDER_CIRCUIT_OPEN');
  const { signal, ...payload } = input;
  let response: Response;
  try {
    response = await fetcher(options.url, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal,
      headers: { Authorization: 'Bearer ' + options.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        messages: formatProviderMessages(maskMessages(payload.messages), {
          retainExtras: options.retainExtras,
        }),
        model: options.model,
        ...(options.groqFields
          ? {
              reasoning_effort: assistantModelConfig().reasoningEffort,
              include_reasoning: false,
            }
          : {}),
      }),
    });
  } catch {
    const code = signal.aborted ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK_ERROR';
    logProviderError(options.provider, signal.aborted ? 504 : 0, code);
    throw new V2Error(signal.aborted ? 504 : 503, code);
  }
  const raw = await body(response, signal, response.ok ? 65536 : 2048);
  if (!response.ok) {
    if (response.status === 403) circuit.blockedUntil = Date.now() + 60000;
    const error = providerError(response.status, raw, response.headers.get('Retry-After'));
    logProviderError(options.provider, response.status, error.code, error.providerCode);
    throw error;
  }
  return parseCompletion(raw, promptEstimate(input));
}
export function groqModel(key: string | undefined, fetcher: typeof fetch = fetch): Model {
  const circuit = { blockedUntil: 0 };
  return async (input) =>
    completeChat(
      {
        provider: 'groq',
        url: GROQ_URL,
        key: (key !== undefined ? key : process.env.GROQ_API_KEY)?.trim() || '',
        model: assistantModelConfig().model,
        groqFields: true,
        retainExtras: false,
      },
      input,
      fetcher,
      circuit,
    );
}
export function geminiModel(fetcher: typeof fetch = fetch): Model {
  const circuit = { blockedUntil: 0 };
  return async (input) => {
    const key = process.env.CAMPUS_ASSISTANT_V2_GEMINI_API_KEY?.trim() || '';
    const model = process.env.CAMPUS_ASSISTANT_V2_GEMINI_MODEL?.trim() || '';
    if (!geminiReady()) throw new V2Error(503, 'PROVIDER_UNAVAILABLE');
    return completeChat(
      {
        provider: 'gemini',
        url: GEMINI_CHAT_URL,
        key,
        model,
        groqFields: false,
        retainExtras: true,
      },
      input,
      fetcher,
      circuit,
    );
  };
}
const fallbackCircuit = { blockedUntil: 0 };
export function resetProviderCircuits() {
  fallbackCircuit.blockedUntil = 0;
}
export function fallbackModel(fetcher: typeof fetch = fetch): Model | null {
  if (!fallbackReady()) return null;
  const account = process.env.CAMPUS_ASSISTANT_V2_FALLBACK_ACCOUNT_ID!.trim();
  const token = process.env.CAMPUS_ASSISTANT_V2_FALLBACK_API_TOKEN!.trim();
  const modelName = process.env.CAMPUS_ASSISTANT_V2_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  if (!/^@[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+$/.test(modelName)) return null;
  return async (input) =>
    completeChat(
      {
        provider: 'fallback',
        url: fallbackUrl(account),
        key: token,
        model: modelName,
        groqFields: false,
        retainExtras: false,
      },
      input,
      fetcher,
      fallbackCircuit,
    );
}
export type QuotaBucket = {
  minute: number;
  requests: number;
  tokens: number;
  day: number;
  dailyRequests: number;
  dailyTokens: number;
};
export type QuotaReservation = {
  minute: number;
  day: number;
  reserved: number;
};
export function emptyQuotaBucket(): QuotaBucket {
  return { minute: 0, requests: 0, tokens: 0, day: 0, dailyRequests: 0, dailyTokens: 0 };
}
export function claimQuota(
  bucket: QuotaBucket,
  kind: ProviderKind,
  now: number,
  amount: number,
): QuotaReservation | undefined {
  const minute = Math.floor(now / 60000);
  const day = Math.floor(now / 86400000);
  if (minute !== bucket.minute) {
    bucket.minute = minute;
    bucket.requests = 0;
    bucket.tokens = 0;
  }
  if (day !== bucket.day) {
    bucket.day = day;
    bucket.dailyRequests = 0;
    bucket.dailyTokens = 0;
  }
  const limit = assistantProviderQuota(kind);
  if (
    bucket.requests >= limit.minuteRequests ||
    bucket.tokens + amount > limit.minuteTokens ||
    bucket.dailyRequests >= limit.dailyRequests ||
    bucket.dailyTokens + amount > limit.dailyTokens
  )
    return undefined;
  bucket.requests++;
  bucket.dailyRequests++;
  bucket.tokens += amount;
  bucket.dailyTokens += amount;
  return { minute, day, reserved: amount };
}
export function settleQuota(
  bucket: QuotaBucket,
  ticket: QuotaReservation,
  actual: number,
  source: UsageSource = 'provider',
) {
  const billed = billedRequestTokens(actual, ticket.reserved, source);
  const delta = billed - ticket.reserved;
  if (bucket.minute === ticket.minute) bucket.tokens += delta;
  if (bucket.day === ticket.day) bucket.dailyTokens += delta;
}
export function refundQuota(bucket: QuotaBucket, ticket: QuotaReservation) {
  if (bucket.minute === ticket.minute) {
    bucket.requests = Math.max(0, bucket.requests - 1);
    bucket.tokens = Math.max(0, bucket.tokens - ticket.reserved);
  }
  if (bucket.day === ticket.day) {
    bucket.dailyRequests = Math.max(0, bucket.dailyRequests - 1);
    bucket.dailyTokens = Math.max(0, bucket.dailyTokens - ticket.reserved);
  }
}
function quotaRefundable(error: unknown): boolean {
  return error instanceof V2Error && error.code === 'PROVIDER_CIRCUIT_OPEN';
}
type ProviderPin = { id?: ProviderKind; deadlineAt?: number; requestSignal?: AbortSignal };
const providerPin = new AsyncLocalStorage<ProviderPin>();
/** Session for one ask: deadline, client abort signal, and the last provider that answered.
 * Mid-loop failover is only to a host whose history can be converted (Groq ↔ Workers AI;
 * Gemini extras can be stripped). Client abort and a local routing bound never failover. */
export function withProviderSession<T>(
  work: () => T,
  options?: { deadlineAt?: number; signal?: AbortSignal },
): T {
  return providerPin.run(
    { deadlineAt: options?.deadlineAt, requestSignal: options?.signal },
    work,
  );
}
export function lockedProviderKind(): ProviderKind | undefined {
  return providerPin.getStore()?.id;
}
export function providerSessionActive(): boolean {
  return providerPin.getStore() !== undefined;
}
export function canConvertProviderHistory(from: ProviderKind, to: ProviderKind): boolean {
  if (from === to) return true;
  switch (from) {
    case 'groq':
    case 'fallback':
      return to === 'groq' || to === 'fallback';
    case 'gemini':
      return to === 'groq' || to === 'fallback';
    default: {
      const _exhaustive: never = from;
      return _exhaustive;
    }
  }
}
function configuredProviders(
  groq: Model,
  gemini: Model,
  fetcher: typeof fetch,
): { kind: ProviderKind; run: Model }[] {
  const list: { kind: ProviderKind; run: Model }[] = [];
  if (process.env.GROQ_API_KEY?.trim()) list.push({ kind: 'groq', run: groq });
  if (geminiReady()) list.push({ kind: 'gemini', run: gemini });
  const backup = fallbackModel(fetcher);
  if (backup) list.push({ kind: 'fallback', run: backup });
  return list;
}
function reservation(input: Parameters<Model>[0]): number {
  return providerReservation(input);
}
function attemptParentSignal(root: AbortSignal, local: AbortSignal): AbortSignal {
  return root === local ? root : AbortSignal.any([root, local]);
}
function callerAborted(root: AbortSignal, local: AbortSignal): boolean {
  return root.aborted || local.aborted;
}
function isCallerAbort(error: unknown, root: AbortSignal, local: AbortSignal): boolean {
  if (callerAborted(root, local)) return true;
  return error instanceof V2Error && (error.code === 'ABORTED' || error.status === 499);
}
function abortedError(): V2Error {
  return new V2Error(499, 'ABORTED');
}
function failoverWorthy(error: unknown): boolean {
  if (!(error instanceof V2Error)) return true;
  switch (error.code) {
    case 'PROVIDER_BAD_REQUEST':
    case 'ABORTED':
      return false;
    default:
      return true;
  }
}
function asProviderTimeout(error: unknown): unknown {
  if (error instanceof V2Error && error.code === 'DEADLINE_EXCEEDED')
    return new V2Error(504, 'PROVIDER_TIMEOUT');
  return error;
}
function attemptMs(pin: ProviderPin | undefined): number {
  const remaining = pin?.deadlineAt != null ? pin.deadlineAt - Date.now() : PROVIDER_ATTEMPT_MS;
  return Math.max(0, Math.min(PROVIDER_ATTEMPT_MS, remaining));
}
function chainTargets(
  available: { kind: ProviderKind; run: Model }[],
  pinned?: ProviderKind,
): { kind: ProviderKind; run: Model }[] {
  if (!pinned) return available;
  const current = available.find((provider) => provider.kind === pinned);
  const convertible = available.filter(
    (provider) => provider.kind !== pinned && canConvertProviderHistory(pinned, provider.kind),
  );
  return current ? [current, ...convertible] : convertible;
}
/**
 * Groq → Gemini (OpenAI-compatible) → Cloudflare Workers AI.
 * Hosts are a hard allowlist. Missing keys skip that provider.
 * Local quota, 429, 5xx, timeout and network errors move to the next provider.
 * Each attempt has its own timeout from the remaining request budget.
 * LOCAL_QUOTA_EXCEEDED is only raised when every configured provider is exhausted.
 */
export function createProviderModel(fetcher: typeof fetch = fetch): Model {
  const groq = groqModel(undefined, fetcher);
  const gemini = geminiModel(fetcher);
  const buckets: Record<ProviderKind, QuotaBucket> = {
    groq: emptyQuotaBucket(),
    gemini: emptyQuotaBucket(),
    fallback: emptyQuotaBucket(),
  };
  return async (input) => {
    const pin = providerPin.getStore();
    const requestSignal = pin?.requestSignal ?? input.signal;
    const parentSignal = attemptParentSignal(requestSignal, input.signal);
    if (callerAborted(requestSignal, input.signal)) throw abortedError();
    const amount = reservation(input);
    const available = configuredProviders(groq, gemini, fetcher);
    const targets = chainTargets(available, pin?.id);
    if (!targets.length) {
      if (pin?.id && available.length)
        throw new V2Error(503, 'PROVIDER_HISTORY_INCOMPATIBLE');
      throw new V2Error(503, 'PROVIDER_UNAVAILABLE');
    }
    let httpFailures = 0;
    let lastError: unknown;
    for (const provider of targets) {
      if (callerAborted(requestSignal, input.signal)) throw abortedError();
      const timeoutMs = attemptMs(pin);
      if (timeoutMs <= 0) {
        lastError = new V2Error(504, 'PROVIDER_TIMEOUT');
        httpFailures++;
        continue;
      }
      const ticket = claimQuota(buckets[provider.kind], provider.kind, Date.now(), amount);
      if (!ticket) {
        continue;
      }
      try {
        const result = await bounded(
          (child) => provider.run({ ...input, signal: child }),
          parentSignal,
          timeoutMs,
        );
        settleQuota(
          buckets[provider.kind],
          ticket,
          result.usage.total_tokens,
          result.usageSource ?? 'provider',
        );
        if (callerAborted(requestSignal, input.signal)) throw abortedError();
        if (pin) pin.id = provider.kind;
        logProviderAnswered(provider.kind);
        return result;
      } catch (error) {
        if (quotaRefundable(error)) refundQuota(buckets[provider.kind], ticket);
        if (isCallerAbort(error, requestSignal, input.signal))
          throw error instanceof V2Error && error.code === 'ABORTED'
            ? error
            : abortedError();
        lastError = asProviderTimeout(error);
        if (!failoverWorthy(lastError)) throw lastError;
        httpFailures++;
      }
    }
    if (httpFailures === 0) throw new V2Error(429, 'LOCAL_QUOTA_EXCEEDED', 60);
    const pinned = pin?.id;
    if (
      pinned &&
      available.some((provider) => provider.kind !== pinned) &&
      !available.some(
        (provider) => provider.kind !== pinned && canConvertProviderHistory(pinned, provider.kind),
      )
    )
      throw new V2Error(503, 'PROVIDER_HISTORY_INCOMPATIBLE');
    if (httpFailures >= 2) throw new V2Error(503, 'PROVIDER_ALL_FAILED');
    throw lastError;
  };
}
