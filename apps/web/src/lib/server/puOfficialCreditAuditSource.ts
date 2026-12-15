import 'server-only';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import {
  assertPuEcampusCreditAuditRequestAllowed, PU_OFFICIAL_CREDIT_AUDIT_URL,
} from '@campus/shared/src/puEcampusDataPolicy';
import { decodePuOfficialCreditAudit, type PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import { parsePuOfficialCreditAudit } from '../../../../../backend/functions/lib/puOfficialCreditAudit.js';
import { boundedBytes } from './boundedBytes';
import { createPuRelayFetch, type FetchLike } from './puEdgeRelay';
import { canonicalizePuStudentId } from './puIdentity';

const ALCAT_ORIGIN = 'https://alcat.pu.edu.tw';
const MYPU_ORIGIN = 'https://mypu.pu.edu.tw';
const SSO_START = `${ALCAT_ORIGIN}/index_chkLogin.php?link=index_ToNewPlt.php?sysID=score_query`;
const SSO_FORM = `${ALCAT_ORIGIN}/index_ToNewPlt.php?sysID=score_query`;
const SSO_POST = `${MYPU_ORIGIN}/index_redirect_mypu.php`;
const AUDIT_BASE = `${PU_OFFICIAL_CREDIT_AUDIT_URL}grade`;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_READ_MS = 35_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
type Data = Record<string, unknown>;
type Jar = Record<string, string>;
type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
type AuditConfig = { identity: string; studentId: string; year: string };
type FailureCode = 'session-expired' | 'identity-mismatch' | 'unavailable' | 'cancelled';

function failure(code: FailureCode = 'unavailable'): Error & { code: FailureCode } {
  const message = code === 'session-expired' ? '校方登入已失效，請重新登入。'
    : code === 'identity-mismatch' ? '學分試算的校方身分與目前登入帳號不符。'
      : code === 'cancelled' ? '學分試算讀取已取消。' : '目前無法讀取校方學分試算。';
  return Object.assign(new Error(message), { code });
}
const object = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value);
const codeOf = (error: unknown) => object(error) ? error.code : undefined;
const attributes = (node: Element) => Object.fromEntries(node.attrs.map(item => [item.name, item.value]));
function elements(root: Node, tagName: string): Element[] {
  const found: Element[] = [];
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if ('tagName' in node && node.tagName === tagName) found.push(node);
    if ('childNodes' in node) pending.push(...node.childNodes);
  }
  return found;
}
function cookieJar(value: unknown): Jar {
  if (!object(value) || Object.keys(value).length > 64) throw failure();
  const entries = Object.entries(value);
  if (entries.some(([name, item]) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/.test(name)
      || ['__proto__', 'constructor', 'prototype'].includes(name) || typeof item !== 'string'
      || item.length > 8192 || /[;\r\n\x00-\x1f\x7f]/.test(item))) throw failure();
  return Object.fromEntries(entries.filter(([, item]) => item !== '')) as Jar;
}
function updateCookies(jar: Jar, response: Response, origin: string, now: number): void {
  const values = response.headers.getSetCookie?.() ?? [];
  if (!values.length && response.headers.has('set-cookie')) values.push(response.headers.get('set-cookie')!);
  for (const value of values) {
    const [pair, ...parts] = value.split(';');
    const at = pair.indexOf('=');
    if (at < 1) continue;
    const name = pair.slice(0, at).trim();
    const item = pair.slice(at + 1).trim();
    const attrs = new Map(parts.map(part => {
      const index = part.indexOf('=');
      return [part.slice(0, index < 0 ? undefined : index).trim().toLowerCase(), index < 0 ? '' : part.slice(index + 1).trim()];
    }));
    const domain = attrs.get('domain')?.replace(/^\./, '').toLowerCase();
    // A parent-domain school cookie remains in this response host's private jar.
    // Never share it with the other SSO host, even if a browser would do so.
    if (domain && domain !== new URL(origin).hostname && domain !== 'pu.edu.tw') continue;
    cookieJar({ [name]: item });
    const maxAge = attrs.get('max-age');
    const expired = maxAge !== undefined ? /^-?\d+$/.test(maxAge) && Number(maxAge) <= 0
      : attrs.has('expires') && Date.parse(attrs.get('expires')!) <= now;
    if (!item || expired) delete jar[name];
    else jar[name] = item;
  }
  cookieJar(jar);
}
function looksLikeLogin(html: string): boolean {
  return /尚未登入|請重新登入|登入已逾時|連線已逾時|not\s*(?:yet\s*)?logged\s*in|session\s+(?:has\s+)?expired/i.test(html)
    || /<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html)
    || (/name\s*=\s*["']uid["']/i.test(html) && /name\s*=\s*["']upassword["']/i.test(html));
}

/** Read the JSON literal only. JavaScript expressions and duplicate assignments are rejected. */
function parseConfig(html: string, expectedStudentId: string): AuditConfig {
  const candidates: string[] = [];
  for (const script of elements(parse(html), 'script')) {
    if (script.attrs.some(item => item.name === 'src')) continue;
    const text = script.childNodes.map(node => 'value' in node ? node.value : '').join('');
    const pattern = /(?:^|[;\n])\s*window\s*\.\s*gradeConfig\s*=\s*/g;
    let assignment: RegExpExecArray | null;
    while ((assignment = pattern.exec(text))) {
      const start = assignment.index + assignment[0].length;
      if (text[start] !== '{') throw failure();
      let depth = 0, quoted = false, escaped = false, end = -1;
      for (let index = start; index < text.length; index++) {
        const char = text[index];
        if (quoted) {
          if (escaped) escaped = false;
          else if (char === '\\') escaped = true;
          else if (char === '"') quoted = false;
        } else if (char === '"') quoted = true;
        else if (char === '{') depth++;
        else if (char === '}' && --depth === 0) { end = index + 1; break; }
      }
      if (end < 0 || !/^(?:\s*;|\s*$)/.test(text.slice(end))) throw failure();
      candidates.push(text.slice(start, end));
    }
  }
  if (candidates.length !== 1) throw failure(!candidates.length && looksLikeLogin(html) ? 'session-expired' : 'unavailable');
  let config: unknown;
  try { config = JSON.parse(candidates[0]); } catch { throw failure(); }
  if (!object(config) || config.base !== AUDIT_BASE || !object(config.student)) throw failure();
  if (config.role !== 'st' || config.student.stno !== expectedStudentId) throw failure('identity-mismatch');
  if (typeof config.identity !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(config.identity)) throw failure();
  const yearValue = config.student.year;
  const year = typeof yearValue === 'string' || typeof yearValue === 'number' ? String(yearValue) : '';
  if (!/^[0-9]{3}$/.test(year) || !Array.isArray(config.student.years)
      || config.student.years.length > 30 || !config.student.years.some(item =>
        (typeof item === 'string' || typeof item === 'number') && String(item) === year)) throw failure();
  return { identity: config.identity, studentId: expectedStudentId, year };
}

function ssoFields(html: string, pageUrl: string): string {
  const forms = elements(parse(html), 'form').filter(form => {
    const attrs = attributes(form);
    if (attrs.method?.toUpperCase() !== 'POST' || !attrs.action) return false;
    try { return new URL(attrs.action, pageUrl).href === SSO_POST; } catch { return false; }
  });
  if (forms.length !== 1) throw failure(looksLikeLogin(html) ? 'session-expired' : 'unavailable');
  const data = new URLSearchParams();
  for (const input of elements(forms[0], 'input')) {
    const attrs = attributes(input);
    if (!attrs.name || ['submit', 'button', 'image', 'file'].includes((attrs.type ?? '').toLowerCase())) continue;
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(attrs.name) || data.has(attrs.name)
        || (attrs.value ?? '').length > 4096 || data.size >= 16) throw failure();
    data.append(attrs.name, attrs.value ?? '');
  }
  if (data.get('sysID') !== 'score_query' || data.get('from') !== 'alcat' || !data.get('uid') || !data.get('chk')) throw failure();
  const body = data.toString();
  if (Buffer.byteLength(body) > 16_384) throw failure();
  return body;
}

export function createPuOfficialCreditAuditSource(options: {
  fetchImpl?: FetchLike; now?: () => number; timeoutMs?: number;
} = {}) {
  const fetchImpl = options.fetchImpl ?? createPuRelayFetch() ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs! > 0
    ? Math.min(options.timeoutMs!, MAX_READ_MS) : MAX_READ_MS;
  return {
    async read(cookies: Jar, studentId: string, readOptions: { signal?: AbortSignal; mypuCookies?: Jar | null } = {}): Promise<{
      report: PuOfficialCreditAudit; mypuCookies: Jar;
    }> {
      const canonicalStudentId = canonicalizePuStudentId(studentId);
      if (!canonicalStudentId || studentId !== canonicalStudentId) throw failure('identity-mismatch');
      const expectedStudentId: string = canonicalStudentId;
      const alcatCookies = cookieJar(cookies);
      let mypuCookies = cookieJar(readOptions.mypuCookies ?? {});
      const controller = new AbortController();
      const deadline = now() + timeoutMs;
      const cancel = () => controller.abort();
      readOptions.signal?.addEventListener('abort', cancel, { once: true });
      if (readOptions.signal?.aborted) controller.abort();
      const timer = setTimeout(cancel, timeoutMs);
      timer.unref?.();
      let totalBytes = 0;
      const stopped = () => failure(readOptions.signal?.aborted ? 'cancelled' : 'unavailable');
      function checkActive() {
        if (controller.signal.aborted || now() >= deadline) throw stopped();
      }
      async function active<T>(work: Promise<T>): Promise<T> {
        let rejectAbort: (() => void) | undefined;
        const abort = new Promise<never>((_, reject) => {
          rejectAbort = () => reject(stopped());
          controller.signal.addEventListener('abort', rejectAbort, { once: true });
          if (controller.signal.aborted || now() >= deadline) rejectAbort();
        });
        try { return await Promise.race([work, abort]); }
        finally { if (rejectAbort) controller.signal.removeEventListener('abort', rejectAbort); }
      }
      async function bodyText(response: Response): Promise<string> {
        if (!response.body) return '';
        const upstream = response.body.getReader();
        let target: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>;
        const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
          start(value) { target = value; },
          async pull(value) {
            try {
              const item = await upstream.read();
              if (item.done) value.close();
              else if (item.value.byteLength > MAX_BYTES) throw failure();
              else value.enqueue(new Uint8Array(item.value));
            } catch { try { value.error(stopped()); } catch { /* already cancelled */ } }
          },
          cancel() { return upstream.cancel().catch(() => {}); },
        });
        const abort = () => {
          try { target.error(stopped()); } catch { /* already closed */ }
          void upstream.cancel().catch(() => {});
        };
        controller.signal.addEventListener('abort', abort, { once: true });
        try {
          const bytes = await active(boundedBytes({ headers: response.headers, body }, MAX_BYTES));
          totalBytes += bytes.byteLength;
          if (totalBytes > MAX_TOTAL_BYTES) throw failure();
          checkActive();
          return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } finally {
          controller.signal.removeEventListener('abort', abort);
          void upstream.cancel().catch(() => {}).finally(() => { try { upstream.releaseLock(); } catch { /* pending read */ } });
        }
      }
      async function request(url: string, method: 'GET' | 'POST', jar: Jar, body?: string, identity?: string) {
        checkActive();
        assertPuEcampusCreditAuditRequestAllowed(url, method, expectedStudentId);
        const headers = new Headers({ Accept: identity ? 'application/json' : 'text/html' });
        if (Object.keys(jar).length) headers.set('Cookie', Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; '));
        if (method === 'POST') headers.set('Content-Type', 'application/x-www-form-urlencoded');
        if (identity) {
          headers.set('X-Requested-With', 'XMLHttpRequest');
          headers.set('X-Grade-Identity', identity);
        }
        const response = await active(fetchImpl(url, { method, headers, body, redirect: 'manual', signal: controller.signal }));
        checkActive();
        updateCookies(jar, response, new URL(url).origin, now());
        return { response, text: await bodyText(response) };
      }
      async function connectMypu() {
        if (!Object.keys(alcatCookies).length) throw failure('session-expired');
        let url = SSO_START;
        let form: string | null = null;
        for (let hop = 0; hop < 3; hop++) {
          const result = await request(url, 'GET', alcatCookies);
          if (REDIRECTS.has(result.response.status)) {
            const location = result.response.headers.get('location');
            if (!location) throw failure();
            const next = new URL(location, url).href;
            if (next !== SSO_FORM && next !== SSO_START) throw failure();
            url = next;
          } else {
            if (result.response.status === 401 || result.response.status === 403) throw failure('session-expired');
            if (result.response.status !== 200) throw failure();
            form = ssoFields(result.text, url);
            break;
          }
        }
        if (!form) throw failure();
        mypuCookies = {};
        const posted = await request(SSO_POST, 'POST', mypuCookies, form);
        if (posted.response.status === 401 || posted.response.status === 403) throw failure('session-expired');
        if (!(posted.response.ok || REDIRECTS.has(posted.response.status)) || !Object.keys(mypuCookies).length) throw failure();
        // The score redirect only establishes the MYPU session. Never follow it.
      }
      async function loadConfig(): Promise<AuditConfig> {
        const result = await request(PU_OFFICIAL_CREDIT_AUDIT_URL, 'GET', mypuCookies);
        if (REDIRECTS.has(result.response.status) || result.response.status === 401 || result.response.status === 403)
          throw failure('session-expired');
        if (result.response.status !== 200) throw failure();
        return parseConfig(result.text, expectedStudentId);
      }
      try {
        let config: AuditConfig;
        if (Object.keys(mypuCookies).length) {
          try { config = await loadConfig(); }
          catch (error) {
            if (codeOf(error) !== 'session-expired') throw error;
            await connectMypu();
            config = await loadConfig();
          }
        } else {
          await connectMypu();
          config = await loadConfig();
        }
        const tabs: Record<1 | 2 | 3 | 4, string | null> = { 1: null, 2: null, 3: null, 4: null };
        async function readTab(tab: 1 | 2 | 3 | 4): Promise<string | null> {
          try {
            const query = new URLSearchParams({ stno: config.studentId, year: config.year });
            const result = await request(`${AUDIT_BASE}/tab/${tab}?${query}`, 'GET', mypuCookies, undefined, config.identity);
            if (REDIRECTS.has(result.response.status) || result.response.status === 401 || result.response.status === 403)
              throw failure('session-expired');
            if (result.response.status !== 200) return null;
            let data: unknown;
            try { data = JSON.parse(result.text); } catch {
              if (looksLikeLogin(result.text)) throw failure('session-expired');
              return null;
            }
            if (!object(data) || data.success !== true || !object(data.data) || typeof data.data.html !== 'string') {
              if (object(data) && typeof data.message === 'string' && looksLikeLogin(data.message)) throw failure('session-expired');
              return null;
            }
            if (looksLikeLogin(data.data.html)) throw failure('session-expired');
            return data.data.html;
          } catch (error) {
            if (codeOf(error) === 'session-expired' || codeOf(error) === 'identity-mismatch' || readOptions.signal?.aborted) throw error;
            return null;
          }
        }
        function report() {
          return decodePuOfficialCreditAudit(parsePuOfficialCreditAudit({
            studentId: expectedStudentId, cohortYear: config.year, fetchedAt: new Date(now()).toISOString(), tabs,
          }));
        }
        tabs[1] = await readTab(1);
        if (!tabs[1] || report()?.summaryAvailability !== 'available') throw failure();
        const rest = await Promise.all(([2, 3, 4] as const).map(async tab => [tab, await readTab(tab)] as const));
        for (const [tab, html] of rest) tabs[tab] = html;
        // A valid overview survives optional-tab failures, including the shared deadline.
        // Explicit caller cancellation and any session/identity failure still reject the read.
        if (readOptions.signal?.aborted) throw failure('cancelled');
        const parsed = report();
        if (!parsed || parsed.summaryAvailability !== 'available') throw failure();
        return { report: parsed, mypuCookies: { ...mypuCookies } };
      } catch (error) {
        const code = codeOf(error);
        if (code === 'session-expired' || code === 'identity-mismatch' || code === 'cancelled') throw failure(code);
        throw stopped();
      } finally {
        clearTimeout(timer);
        readOptions.signal?.removeEventListener('abort', cancel);
        controller.abort();
      }
    },
  };
}

export const puOfficialCreditAuditSource = createPuOfficialCreditAuditSource();
