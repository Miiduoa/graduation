import https from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { NuniError } from '@campus/shared/src/nuni';
import {
  createPuRelayFetch, readPuEdgeRelayConfig, readPuEdgeRelayAltConfig, selectPuEdgeRelayRoute, type FetchLike,
} from './puEdgeRelay';
import type { TronClassBoundSession } from './tronClassBinding';
import { tronClassSchoolWriteHeaders } from './tronClassWriteHeaders';

const ORIGIN = 'https://tronclass.pu.edu.tw';
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;
const ID = '[1-9]\\d{0,15}';
const TIMETABLE = new RegExp(`^/api/timetable_rollcalls\\?course_ids=(${ID})&rollcall_date=(\\d{4}-\\d{2}-\\d{2})$`);
const HISTORY = new RegExp(`^/api/course/(${ID})/student/(${ID})/rollcalls\\?page=(${ID})&page_size=50$`);
const ANSWER = new RegExp(`^/api/rollcall/(${ID})/answer_(self_registration|number)_rollcall$`);
const CODES: Record<string, number> = {
  TRONCLASS_INVALID_INPUT: 422,
  TRONCLASS_RECONNECT_REQUIRED: 401,
  TRONCLASS_COURSE_ACCESS_DENIED: 403,
  TRONCLASS_ATTENDANCE_NOT_FOUND: 404,
  TRONCLASS_ATTENDANCE_REJECTED: 409,
  TRONCLASS_ATTENDANCE_UNAVAILABLE: 503,
  TRONCLASS_READ_TIMEOUT: 504,
};

export type TronClassAttendanceRequest = {
  method: 'GET' | 'PUT';
  /** School-origin API path, never a nuni navigation or application route. */
  schoolPath: string;
  body?: Record<string, unknown>;
};

function error(code: keyof typeof CODES): NuniError { return new NuniError(CODES[code], code); }
function invalid(): never { throw error('TRONCLASS_INVALID_INPUT'); }
function unavailable(): NuniError { return error('TRONCLASS_ATTENDANCE_UNAVAILABLE'); }
function timeout(): NuniError { return error('TRONCLASS_READ_TIMEOUT'); }
function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Only paths observed in the school's own attendance client are accepted. */
function checkedRequest(input: TronClassAttendanceRequest, userId?: number): { schoolPath: string; method: 'GET' | 'PUT'; body?: string } {
  if (!record(input) || Object.keys(input).some(key => !['method', 'schoolPath', 'body'].includes(key)) ||
      typeof input.schoolPath !== 'string' || input.schoolPath.length > 200) invalid();
  if (input.method === 'GET') {
    if (input.body !== undefined) invalid();
    const timetable = TIMETABLE.exec(input.schoolPath);
    if (timetable) {
      if (!positiveId(Number(timetable[1]))) invalid();
      const instant = Date.parse(`${timetable[2]}T00:00:00.000Z`);
      if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== timetable[2]) invalid();
    } else {
      const history = HISTORY.exec(input.schoolPath);
      if (!history || !history.slice(1).every(value => positiveId(Number(value))) ||
          (userId !== undefined && Number(history[2]) !== userId)) invalid();
    }
    return { method: 'GET', schoolPath: input.schoolPath };
  }
  if (input.method !== 'PUT') invalid();
  const answer = ANSWER.exec(input.schoolPath);
  if (!answer || !positiveId(Number(answer[1])) || !record(input.body)) invalid();
  const keys = Object.keys(input.body);
  if (answer[2] === 'self_registration') {
    if (keys.length !== 0) invalid();
    return { method: 'PUT', schoolPath: input.schoolPath, body: '{}' };
  }
  if (keys.length !== 1 || keys[0] !== 'numberCode' || typeof input.body.numberCode !== 'string' ||
      !/^\d{4}$/.test(input.body.numberCode)) invalid();
  return { method: 'PUT', schoolPath: input.schoolPath, body: JSON.stringify({ numberCode: input.body.numberCode }) };
}

function expectedLength(headers: Headers): number | null {
  const raw = headers.get('content-length');
  if (raw === null) return null;
  if (!/^(?:0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > MAX_BYTES) throw unavailable();
  return Number(raw);
}

function checkContent(headers: Headers): number | null {
  const encoding = headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') throw unavailable();
  if (!/^application\/json(?:\s*;|$)/i.test(headers.get('content-type') ?? '')) throw unavailable();
  return expectedLength(headers);
}

/** Bounded IPv4 transport; redirects and unsuccessful bodies are never consumed. */
function boundedDirectFetch(): FetchLike {
  return (raw, init = {}) => new Promise<Response>((resolve, reject) => {
    let target: URL;
    let checked: ReturnType<typeof checkedRequest>;
    try {
      target = new URL(raw);
      if (target.origin !== ORIGIN || target.username || target.password || target.hash ||
          raw !== `${ORIGIN}${target.pathname}${target.search}` || init.redirect !== 'manual') invalid();
      let body: unknown;
      if (init.body !== undefined) {
        if (typeof init.body !== 'string' || Buffer.byteLength(init.body, 'utf8') > 128) invalid();
        try { body = JSON.parse(init.body); } catch { invalid(); }
      }
      checked = checkedRequest({ method: init.method as 'GET' | 'PUT', schoolPath: target.pathname + target.search,
        ...(body === undefined ? {} : { body: body as Record<string, unknown> }) });
    } catch { reject(error('TRONCLASS_INVALID_INPUT')); return; }
    if (init.signal?.aborted) { reject(timeout()); return; }
    let request: ClientRequest | undefined;
    let settled = false;
    const finish = (reason?: NuniError, response?: Response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abort);
      if (reason) { reject(reason); request?.destroy(); }
      else resolve(response!);
    };
    const abort = () => finish(timeout());
    const timer = setTimeout(abort, TIMEOUT_MS);
    timer.unref?.();
    try {
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
      if (checked.body !== undefined) headers['content-length'] = String(Buffer.byteLength(checked.body, 'utf8'));
      request = https.request({ protocol: 'https:', hostname: 'tronclass.pu.edu.tw', servername: 'tronclass.pu.edu.tw',
        family: 4, method: checked.method, path: checked.schoolPath, headers }, (upstream: IncomingMessage) => {
        upstream.on('error', () => finish(unavailable()));
        upstream.on('aborted', () => finish(unavailable()));
        upstream.on('close', () => { if (!settled) finish(unavailable()); });
        try {
          const status = upstream.statusCode ?? 0;
          const out = new Headers();
          for (const name of ['content-type', 'content-length', 'content-encoding', 'location']) {
            const value = upstream.headers[name];
            if (value !== undefined) out.set(name, Array.isArray(value) ? value.join(', ') : value);
          }
          if (status !== 200 && !(checked.method === 'PUT' && status === 201)) {
            finish(undefined, new Response(null, { status, headers: out }));
            request?.destroy();
            return;
          }
          const declared = checkContent(out);
          if (out.has('location')) throw unavailable();
          const chunks: Buffer[] = [];
          let length = 0;
          upstream.on('data', (chunk: Buffer | Uint8Array) => {
            if (settled) return;
            length += chunk.byteLength;
            if (length > MAX_BYTES) { finish(unavailable()); return; }
            chunks.push(Buffer.from(chunk));
          });
          upstream.on('end', () => {
            if (settled) return;
            if (declared !== null && declared !== length) { finish(unavailable()); return; }
            try { finish(undefined, new Response(Buffer.concat(chunks), { status, headers: out })); }
            catch { finish(unavailable()); }
          });
        } catch { finish(unavailable()); }
      });
      request.on('error', () => finish(unavailable()));
      init.signal?.addEventListener('abort', abort, { once: true });
      if (init.signal?.aborted) { abort(); return; }
      if (checked.body !== undefined) request.write(checked.body);
      request.end();
    } catch { finish(unavailable()); }
  });
}

/** An upstream acknowledgment is returned as data, never interpreted as an attendance receipt. */
export function createTronClassAttendanceTransport(options: { fetch?: FetchLike } = {}) {
  const fetchSchool = options.fetch ?? createPuRelayFetch({ directFetch: boundedDirectFetch() });
  const relay = options.fetch ? null : readPuEdgeRelayConfig();
  const relayUrl = relay ? selectPuEdgeRelayRoute(ORIGIN, relay, readPuEdgeRelayAltConfig()).route.url : null;
  return async function request(
    binding: TronClassBoundSession, input: TronClassAttendanceRequest, signal?: AbortSignal,
  ): Promise<unknown> {
    const checked = checkedRequest(input, binding?.userId);
    const checkBinding = () => {
      if (binding?.schoolId !== 'pu' || !positiveId(binding.userId) ||
          typeof binding.revision !== 'string' || !/^[a-f0-9]{32}$/.test(binding.revision) ||
          typeof binding.expiresAt !== 'string' || !Number.isFinite(Date.parse(binding.expiresAt)) ||
          Date.parse(binding.expiresAt) <= Date.now()) throw error('TRONCLASS_RECONNECT_REQUIRED');
    };
    checkBinding();
    const controller = new AbortController();
    const abort = () => controller.abort();
    const deadline = Date.now() + TIMEOUT_MS;
    const interruption = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(timeout()), { once: true });
    });
    // A cancellation can happen before the first asynchronous read is started.
    void interruption.catch(() => {});
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, TIMEOUT_MS);
    const active = () => {
      if (Date.now() >= deadline) abort();
      if (controller.signal.aborted) throw timeout();
      checkBinding();
    };
    const wait = async <T>(promise: Promise<T>): Promise<T> => {
      const value = await Promise.race([promise, interruption]);
      active();
      return value;
    };
    let response: Response | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      active();
      const headers = tronClassSchoolWriteHeaders(binding);
      if (checked.method === 'GET') {
        headers.delete('Content-Type');
        headers.delete('X-XSRF-TOKEN');
      }
      const url = `${ORIGIN}${checked.schoolPath}`;
      response = await wait<Response>(Promise.resolve().then(() => {
        active();
        return fetchSchool(url, { method: checked.method, redirect: 'manual', cache: 'no-store', credentials: 'omit',
          signal: controller.signal, headers, ...(checked.body === undefined ? {} : { body: checked.body }) });
      }).then(value => {
        try { active(); }
        catch (reason) { void value.body?.cancel().catch(() => {}); throw reason; }
        return value;
      }));
      if (response.redirected || (response.url && response.url !== url && response.url !== relayUrl) ||
          response.headers.has('location')) throw unavailable();
      if (response.status === 401) throw error('TRONCLASS_RECONNECT_REQUIRED');
      if (response.status === 403) throw error('TRONCLASS_COURSE_ACCESS_DENIED');
      if ([404, 410].includes(response.status)) throw error('TRONCLASS_ATTENDANCE_NOT_FOUND');
      if (checked.method === 'PUT' && [400, 409, 422].includes(response.status)) throw error('TRONCLASS_ATTENDANCE_REJECTED');
      if (checked.method === 'PUT' && response.status === 204) {
        const declared = expectedLength(response.headers);
        if (declared !== null && declared !== 0) throw unavailable();
        active();
        return null;
      }
      if ((response.status !== 200 && !(checked.method === 'PUT' && response.status === 201)) || !response.body) throw unavailable();
      const declared = checkContent(response.headers);
      reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      while (true) {
        active();
        const chunk = await wait(reader.read());
        if (chunk.done) break;
        length += chunk.value.byteLength;
        if (length > MAX_BYTES) throw unavailable();
        chunks.push(chunk.value);
      }
      if (declared !== null && declared !== length) throw unavailable();
      let value: unknown;
      try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { throw unavailable(); }
      active();
      return value;
    } catch (reason) {
      if (controller.signal.aborted) throw timeout();
      if (reason instanceof NuniError && Object.hasOwn(CODES, reason.code)) throw error(reason.code);
      throw unavailable();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (reader) void reader.cancel().catch(() => {});
      else if (response?.body) void response.body.cancel().catch(() => {});
      controller.abort();
    }
  };
}
