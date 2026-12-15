'use client';

import { sha256 } from 'js-sha256';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { isCourseCredit } from '@campus/shared/src/courseCredits';
import {
  decodePuTimetableConnection, decodePuTimetableRecords, decodePuTimetableSnapshot, decodePuTimetableLoginClaimResult,
  decodePuLoginImportSummary, isPuTimetableInstant, puTimetableTerm, puTimetableToRecords,
  PU_TIMETABLE_MAX_ROWS, PU_TIMETABLE_PARTIAL, PU_TIMETABLE_REVISION, PU_TIMETABLE_UNKNOWN_TERM,
  type PuLoginImportSummary, type PuTimetableConnection, type PuTimetableSnapshot,
} from './puTimetable';
import { createPuTimetableClient, PuTimetableRequestError, type PuTimetableAuthUser, type PuTimetableClient } from './puTimetableClient';
import { bindPuTimetableLogin, consumePuTimetableLogin, puTimetableLoginForScope } from './ecampusCourseTimes';

export type PuTimetableScope = { uid: string; schoolId: 'pu'; loginScope: string };
export type SavedPuTimetable = Pick<PuTimetableSnapshot, 'revision' | 'expiresAt' | 'fetchedAt' | 'semester' | 'partial'> & {
  records: PersonalImportRecord[];
};
export type PuTimetableView = {
  phase: 'disabled' | 'checking' | 'reading' | 'connecting' | 'ready' | 'error' | 'disconnected';
  connection: PuTimetableConnection | null;
  snapshot: SavedPuTimetable | null;
  message: string;
  reconnect: boolean;
  /** What the latest login brought in, only for the connection it belongs to. */
  loginImport: PuLoginImport | null;
};
export type PuLoginImport = { summary: PuLoginImportSummary; receivedAt: string };
type StoredLoginImport = { version: 1; revision: string | null; summary: PuLoginImportSummary; receivedAt: number };
type Entry = {
  version: 1; scopeKey: string; revision: string | null; attemptedAt: number;
  snapshot: SavedPuTimetable | null; denied: boolean; message: string;
  loginAttempt?: string;
  loginPending?: boolean;
  loginImport?: StoredLoginImport;
};
const PREFIX = 'nuni-pu-timetable:v1:';
const MAX_BYTES = 1_000_000;
const CLOCK_SKEW = 60_000;
const MAX_RESPONSE_AGE = 5 * 60_000;
const LOGIN_RESPONSE_AGE = 10 * 60_000;
const LOGIN_FAILED = '登入時未完成 E 校園課表同步，請手動更新。';
const initial: PuTimetableView = {
  phase: 'checking', connection: null, snapshot: null, message: '', reconnect: false, loginImport: null,
};
export const DISABLED_PU_TIMETABLE: PuTimetableView = { ...initial, phase: 'disabled' };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const scopeValid = (scope: PuTimetableScope) => scope.schoolId === 'pu' && typeof scope.uid === 'string' &&
  scope.uid.length > 0 && scope.uid.length <= 128 && !/\s/.test(scope.uid) &&
  !Array.from(scope.uid).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
  typeof scope.loginScope === 'string' && scope.loginScope.length > 0 && scope.loginScope.length <= 4096;
const keyOf = (scope: PuTimetableScope) => sha256(JSON.stringify([scope.uid, scope.schoolId, scope.loginScope]));
const local = (): Storage | null => {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
};
function live(connection: PuTimetableConnection | null): connection is PuTimetableConnection & { revision: string; expiresAt: string } {
  return !!connection?.connected && typeof connection.revision === 'string' && PU_TIMETABLE_REVISION.test(connection.revision) &&
    !!connection.expiresAt && Date.parse(connection.expiresAt) > Date.now();
}
export function decodeSavedPuTimetable(value: unknown, revision: string): SavedPuTimetable | null {
  if (!record(value) || !only(value, ['revision', 'expiresAt', 'fetchedAt', 'semester', 'partial', 'records']) ||
    value.revision !== revision || !PU_TIMETABLE_REVISION.test(revision) ||
    !isPuTimetableInstant(value.expiresAt) || !isPuTimetableInstant(value.fetchedAt) ||
    Date.parse(value.fetchedAt) > Date.now() + CLOCK_SKEW ||
    !(value.semester === null || (typeof value.semester === 'string' && value.semester.length <= 80)) ||
    typeof value.partial !== 'boolean') return null;
  const records = decodePuTimetableRecords(value.records, value.semester);
  if (!records || records.some(row => Date.parse(row.importedAt) > Date.now() + CLOCK_SKEW)) return null;
  return { revision, expiresAt: value.expiresAt, fetchedAt: value.fetchedAt, semester: value.semester,
    partial: value.partial || !puTimetableTerm(value.semester) || records.some(row => !row.startTime), records };
}
function decodeStoredLoginImport(value: unknown): StoredLoginImport | null {
  if (!record(value) || !only(value, ['version', 'revision', 'summary', 'receivedAt']) || value.version !== 1 ||
    !(value.revision === null || (typeof value.revision === 'string' && PU_TIMETABLE_REVISION.test(value.revision))) ||
    typeof value.receivedAt !== 'number' || !Number.isSafeInteger(value.receivedAt) || value.receivedAt <= 0 ||
    value.receivedAt > Date.now() + CLOCK_SKEW) return null;
  const summary = decodePuLoginImportSummary(value.summary);
  return summary ? { version: 1, revision: value.revision, summary, receivedAt: value.receivedAt } : null;
}
/** A successful manual update confirms the timetable part of an earlier login summary. */
function refreshedLoginImport(value: StoredLoginImport, snapshot: SavedPuTimetable): StoredLoginImport {
  const courses = new Set(snapshot.records.map(row => JSON.stringify([row.courseCode ?? '', row.title]))).size;
  return { ...value, summary: { ...value.summary, timetable: 'saved', courseCount: Math.min(courses, PU_TIMETABLE_MAX_ROWS) } };
}
function readEntry(scope: PuTimetableScope): Entry | null {
  const storage = local(), scopeKey = keyOf(scope), key = PREFIX + scopeKey;
  let raw: string | null = null;
  try {
    raw = storage?.getItem(key) ?? null;
    if (!raw) return null;
    if (raw.length > MAX_BYTES || new TextEncoder().encode(raw).length > MAX_BYTES) throw new Error();
    const value: unknown = JSON.parse(raw);
    if (!record(value) || !only(value, ['version', 'scopeKey', 'revision', 'attemptedAt', 'snapshot', 'denied', 'message', 'loginAttempt', 'loginPending', 'loginImport']) ||
      value.version !== 1 || value.scopeKey !== scopeKey ||
      !(value.revision === null || (typeof value.revision === 'string' && PU_TIMETABLE_REVISION.test(value.revision))) ||
      typeof value.attemptedAt !== 'number' || !Number.isSafeInteger(value.attemptedAt) || value.attemptedAt <= 0 || value.attemptedAt > Date.now() + CLOCK_SKEW ||
      typeof value.denied !== 'boolean' || typeof value.message !== 'string' || value.message.length > 1000 ||
      (value.loginAttempt !== undefined && (typeof value.loginAttempt !== 'string' || !/^[a-f0-9]{64}$/.test(value.loginAttempt))) ||
      (value.loginPending !== undefined && (typeof value.loginPending !== 'boolean' || !value.loginAttempt)) ||
      (value.revision === null && !value.denied && !value.loginAttempt) || (value.denied && value.snapshot !== null)) throw new Error();
    const snapshot = value.snapshot === null ? null : value.revision ? decodeSavedPuTimetable(value.snapshot, value.revision) : null;
    if (value.snapshot !== null && !snapshot) throw new Error();
    // An unreadable summary only hides the status line; it never discards the timetable.
    const loginImport = value.loginImport === undefined ? null : decodeStoredLoginImport(value.loginImport);
    return { version: 1, scopeKey, revision: value.revision, attemptedAt: value.attemptedAt,
      snapshot, denied: value.denied, message: value.message,
      ...(typeof value.loginAttempt === 'string' ? { loginAttempt: value.loginAttempt } : {}),
      ...(typeof value.loginPending === 'boolean' ? { loginPending: value.loginPending } : {}),
      ...(loginImport ? { loginImport } : {}) };
  } catch {
    try { if (raw && storage?.getItem(key) === raw) storage.removeItem(key); } catch { /* Invalid data remains hidden. */ }
    return null;
  }
}
function writeEntry(value: Entry): boolean {
  try {
    const raw = JSON.stringify(value), storage = local();
    if (!storage || raw.length > MAX_BYTES || new TextEncoder().encode(raw).length > MAX_BYTES) return false;
    storage.setItem(PREFIX + value.scopeKey, raw);
    return storage.getItem(PREFIX + value.scopeKey) === raw;
  } catch { return false; }
}
function removeEntry(scope: PuTimetableScope) {
  try { local()?.removeItem(PREFIX + keyOf(scope)); } catch { /* Retirement also hides the in-memory view. */ }
}
function savedFromLive(value: PuTimetableSnapshot, scope: PuTimetableScope, revision?: string, maxAge = MAX_RESPONSE_AGE): SavedPuTimetable {
  const decoded = decodePuTimetableSnapshot(value);
  if (!decoded) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
  if (decoded.ownerUid !== scope.uid || (revision && decoded.revision !== revision))
    throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
  if (Date.parse(decoded.expiresAt) <= Date.now()) throw new PuTimetableRequestError('PU_TIMETABLE_SESSION_EXPIRED', true);
  const age = Date.now() - Date.parse(decoded.fetchedAt);
  if (age < -CLOCK_SKEW || age >= maxAge) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
  return { revision: decoded.revision, expiresAt: decoded.expiresAt, fetchedAt: decoded.fetchedAt,
    semester: decoded.semester, partial: decoded.partial, records: puTimetableToRecords(decoded) };
}
type SnapshotChoice = { snapshot: SavedPuTimetable; retained?: 'unknown-term' | 'older-term' | 'older-response' };
function termOrder(value: string | null): number | null {
  const term = puTimetableTerm(value);
  return term ? Number(term.academicYear) * 2 + Number(term.semester) : null;
}
function chooseSnapshot(previous: SavedPuTimetable | null, incoming: SavedPuTimetable): SnapshotChoice {
  if (!previous) return { snapshot: incoming };
  const previousTerm = termOrder(previous.semester), incomingTerm = termOrder(incoming.semester);
  // A partial result still confirms its own semester. Never attach old-term
  // rows to it, or let a later response timestamp move the timetable backward.
  if (previousTerm !== null && incomingTerm === null) return { snapshot: previous, retained: 'unknown-term' };
  if (incomingTerm !== null && (previousTerm === null || incomingTerm > previousTerm)) return { snapshot: incoming };
  if (previousTerm !== null && incomingTerm !== null && incomingTerm < previousTerm)
    return { snapshot: previous, retained: 'older-term' };
  if (Date.parse(incoming.fetchedAt) < Date.parse(previous.fetchedAt))
    return { snapshot: previous, retained: 'older-response' };
  if (!incoming.partial) return { snapshot: incoming };
  if (!previous.partial || previous.semester !== incoming.semester) {
    if (previousTerm === null || incomingTerm !== previousTerm) return { snapshot: previous };
    const weights = new Map<string, number | null>();
    for (const row of incoming.records) {
      if (!row.courseCode || !isCourseCredit(row.credits)) continue;
      const prior = weights.get(row.courseCode);
      weights.set(row.courseCode, prior === undefined ? row.credits : prior === row.credits ? prior : null);
    }
    const records = previous.records.map(row => {
      const credit = row.courseCode ? weights.get(row.courseCode) : undefined;
      return isCourseCredit(credit) && credit !== row.credits ? { ...row, credits: credit } : row;
    });
    const knownCodes = new Set(previous.records.map(row => row.courseCode));
    const additional = incoming.records.filter(row => row.courseCode && !knownCodes.has(row.courseCode));
    if (additional.length) {
      // A newly confirmed course invalidates the old enrollment's completeness,
      // even if its meetings are unavailable. Keep every earlier verified meeting.
      const rows = new Map(records.map(row => [row.id, row]));
      for (const row of additional) if (rows.has(row.id) || rows.size < PU_TIMETABLE_MAX_ROWS) rows.set(row.id, row);
      return { snapshot: { ...previous, records: [...rows.values()], partial: true } };
    }
    return { snapshot: records.some((row, index) => row !== previous.records[index]) ? { ...previous, records } : previous };
  }
  const rows = new Map(previous.records.map(row => [row.id, row]));
  for (const row of incoming.records) {
    if (!rows.has(row.id) && rows.size >= PU_TIMETABLE_MAX_ROWS) continue;
    const priorCredit = rows.get(row.id)?.credits;
    rows.set(row.id, !isCourseCredit(row.credits) && isCourseCredit(priorCredit) ? { ...row, credits: priorCredit } : row);
  }
  return { snapshot: { ...previous, records: [...rows.values()], partial: true } };
}

/** One shared attempt for a school login. Revalidation never silently polls the school. */
export class PuTimetableStore {
  private value: PuTimetableView = initial;
  private listeners = new Set<() => void>();
  private pending: { kind: 'load' | 'connect'; promise: Promise<boolean>; receiptToken?: string } | null = null;
  private controller: AbortController | null = null;
  private generation = 0;
  private retired = false;
  private attempted: Entry | null = null;
  private knownRevision: string | null = null;
  private cleanup: (() => void) | null = null;
  private expiry: ReturnType<typeof setTimeout> | undefined;
  constructor(readonly scope: PuTimetableScope, private readonly client: PuTimetableClient) {
    this.scope = Object.freeze({ ...scope });
  }
  getSnapshot = () => this.value;
  getServerSnapshot = () => initial;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (!this.cleanup && !this.retired && typeof window !== 'undefined') this.attach();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) { this.cleanup?.(); this.cleanup = null; }
    };
  };
  private publish(value: Omit<PuTimetableView, 'loginImport'> & { loginImport?: PuLoginImport | null }) {
    const stored = this.attempted?.loginImport;
    const revision = value.connection?.revision;
    const loginImport: PuLoginImport | null = stored && revision && stored.revision === revision &&
      value.phase !== 'disabled' && value.phase !== 'disconnected'
      ? { summary: stored.summary, receivedAt: new Date(stored.receivedAt).toISOString() }
      : null;
    this.value = { ...value, loginImport };
    for (const listener of [...this.listeners]) listener();
  }
  private attach() {
    const recheck = () => { if (document.visibilityState !== 'hidden') void this.load(); };
    const stored = (event: StorageEvent) => {
      if (event.key !== null && event.key !== PREFIX + keyOf(this.scope)) return;
      const entry = readEntry(this.scope);
      if (entry?.denied && (entry.revision === null || entry.revision === this.knownRevision)) {
        // A rejected old school session must not cancel a new explicit login.
        if (entry.revision === null || this.value.phase !== 'connecting') this.reject(entry.message, entry.revision);
      } else recheck();
    };
    window.addEventListener('focus', recheck);
    window.addEventListener('pageshow', recheck);
    window.addEventListener('storage', stored);
    document.addEventListener('visibilitychange', recheck);
    this.cleanup = () => {
      window.removeEventListener('focus', recheck);
      window.removeEventListener('pageshow', recheck);
      window.removeEventListener('storage', stored);
      document.removeEventListener('visibilitychange', recheck);
    };
  }
  private watchExpiry(connection: PuTimetableConnection) {
    clearTimeout(this.expiry);
    if (!connection.expiresAt) return;
    const check = () => {
      if (this.retired || this.value.connection?.revision !== connection.revision) return;
      const remaining = Date.parse(connection.expiresAt!) - Date.now();
      if (remaining > 0) this.expiry = setTimeout(check, Math.min(remaining, 60_000));
      else this.reject('E 校園連線已到期，請重新連接。');
    };
    this.expiry = setTimeout(check, Math.min(Math.max(0, Date.parse(connection.expiresAt) - Date.now()), 60_000));
  }
  invalidatePending() {
    ++this.generation;
    this.controller?.abort();
    this.pending = null;
  }
  private reject(message: string, revision = this.knownRevision) {
    this.invalidatePending();
    this.attempted = { version: 1, scopeKey: keyOf(this.scope), revision, attemptedAt: Date.now(),
      snapshot: null, denied: true, message,
      ...(this.attempted?.loginAttempt ? { loginAttempt: this.attempted.loginAttempt, loginPending: false } : {}) };
    const newer = readEntry(this.scope);
    if (!revision || !newer?.revision || newer.revision === revision) writeEntry(this.attempted);
    this.publish({ ...initial, phase: 'disconnected', reconnect: true, message });
  }
  private commit(snapshot: SavedPuTimetable, previous: Entry | null, connecting = false): boolean {
    const persisted = readEntry(this.scope);
    if (persisted?.revision && persisted.revision !== snapshot.revision && persisted.revision !== previous?.revision)
      throw new PuTimetableRequestError('PU_TIMETABLE_SESSION_EXPIRED', true);
    if (persisted?.denied && (persisted.revision === snapshot.revision || (!connecting && persisted.revision === null)))
      throw new PuTimetableRequestError('PU_TIMETABLE_SESSION_EXPIRED', true);
    let prior = previous?.revision === snapshot.revision ? previous.snapshot : null;
    if (persisted?.revision === snapshot.revision && persisted.snapshot)
      prior = chooseSnapshot(prior, persisted.snapshot).snapshot;
    const choice = chooseSnapshot(prior, snapshot), kept = choice.snapshot;
    const message = choice.retained === 'older-term'
      ? '校方這次回傳較早學期的課表，已保留較新學期資料。'
      : choice.retained === 'unknown-term'
        ? '校方這次未提供可確認的學期，已保留上次確認的課表。'
        : choice.retained === 'older-response'
          ? '校方這次回傳較早的資料，已保留較新的課表。'
          : !puTimetableTerm(kept.semester) ? PU_TIMETABLE_UNKNOWN_TERM
            : snapshot.partial || kept.partial ? PU_TIMETABLE_PARTIAL : '';
    const priorImport = previous?.loginImport && previous.loginImport.revision === snapshot.revision
      ? previous.loginImport : undefined;
    // A login claim keeps the server's own summary; a later successful read confirms the timetable.
    const loginImport = priorImport && !connecting ? refreshedLoginImport(priorImport, kept) : priorImport;
    const entry: Entry = { version: 1, scopeKey: keyOf(this.scope), revision: snapshot.revision,
      attemptedAt: Date.now(), snapshot: kept, denied: false, message,
      ...(previous?.loginAttempt ? { loginAttempt: previous.loginAttempt, loginPending: false } : {}),
      ...(loginImport ? { loginImport } : {}) };
    this.knownRevision = snapshot.revision;
    this.attempted = entry;
    const saved = writeEntry(entry);
    const connection: PuTimetableConnection = { kind: 'pu-timetable-connection', ownerUid: this.scope.uid,
      schoolId: 'pu', connected: true, revision: snapshot.revision, expiresAt: snapshot.expiresAt };
    this.watchExpiry(connection);
    this.publish({ phase: 'ready', connection, snapshot: kept, reconnect: false,
      message: message || (saved ? '' : '課表已讀取，但此瀏覽器無法保存。') });
    return true;
  }
  private finishLoginFailure(connection: PuTimetableConnection, entry: Entry): boolean {
    if (connection.ownerUid !== this.scope.uid) throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
    if (this.keepConcurrentResult(entry)) return false;
    const persisted = readEntry(this.scope);
    if (persisted?.revision === entry.revision && persisted.snapshot)
      entry = { ...entry, snapshot: chooseSnapshot(entry.snapshot, persisted.snapshot).snapshot };
    const active = live(connection);
    const denied = !active || (entry.denied && (entry.revision === null || entry.revision === connection.revision));
    const snapshot = active && !denied && entry.revision === connection.revision && entry.snapshot &&
      Date.parse(entry.snapshot.expiresAt) > Date.now() ? entry.snapshot : null;
    this.knownRevision = connection.revision;
    this.attempted = { ...entry, revision: connection.revision, snapshot, denied, message: LOGIN_FAILED, loginPending: false };
    writeEntry(this.attempted);
    if (active && !denied) this.watchExpiry(connection);
    this.publish({ phase: active && !denied ? 'error' : 'disconnected',
      connection: active && !denied ? connection : null, snapshot, message: LOGIN_FAILED, reconnect: !active || denied });
    return false;
  }
  private keepConcurrentResult(entry: Entry): boolean {
    const persisted = readEntry(this.scope);
    if (persisted?.denied && (persisted.revision === null || persisted.revision === entry.revision)) {
      this.attempted = persisted;
      this.reject(persisted.message, persisted.revision);
      return true;
    }
    if (!persisted?.revision || persisted.revision === entry.revision) return false;
    // A newer explicit connect wins even when this older request failed. Do not
    // publish its rows until a current status response verifies that revision.
    this.invalidatePending();
    this.attempted = persisted;
    this.knownRevision = persisted.revision;
    this.publish({ ...initial, phase: 'error', message: 'E 校園連線已更新，請重新整理課表。' });
    return true;
  }
  private run(kind: 'load' | 'connect', manual = false, password?: string): Promise<boolean> {
    if (this.retired || !scopeValid(this.scope)) return Promise.resolve(false);
    const receipt = kind === 'load' && !manual ? puTimetableLoginForScope(this.scope.loginScope) : null;
    if (this.pending) {
      if (this.pending.kind === 'connect' || (kind === 'load' && (!receipt || this.pending.receiptToken === receipt.token))) return this.pending.promise;
      this.invalidatePending();
    }
    const controller = new AbortController();
    this.controller = controller;
    const generation = ++this.generation;
    const current = () => !this.retired && !controller.signal.aborted && generation === this.generation;
    const previous = this.value;
    const promise = Promise.resolve().then(async () => {
      let entry = readEntry(this.scope) ?? this.attempted;
      if (entry?.revision) this.knownRevision = entry.revision;
      if (kind === 'connect') clearTimeout(this.expiry);
      this.publish({ ...previous, ...(kind === 'connect' ? { connection: null, snapshot: null } : {}),
        phase: kind === 'connect' ? 'connecting' : previous.snapshot ? 'ready' : 'checking',
        message: manual ? '' : previous.message });
      try {
        if (kind === 'connect') {
          if (!password || password.length > 4096) throw new PuTimetableRequestError('PU_TIMETABLE_CREDENTIALS');
          const response = await this.client.connect(controller.signal, password);
          if (!current()) return false;
          const incoming = savedFromLive(response, this.scope);
          if (entry?.denied && entry.revision === incoming.revision) throw new PuTimetableRequestError('PU_TIMETABLE_SESSION_EXPIRED', true);
          return this.commit(incoming, entry, true);
        }
        if (receipt && (entry?.loginAttempt !== sha256(receipt.token) || entry.loginPending)) {
          // Persist before the first await: reloads and failed claims never trigger a second school read.
          entry = { version: 1, scopeKey: keyOf(this.scope), revision: entry?.revision ?? null,
            attemptedAt: Date.now(), snapshot: entry?.snapshot ?? null, denied: entry?.denied ?? false,
            message: LOGIN_FAILED, loginAttempt: sha256(receipt.token), loginPending: true };
          this.attempted = entry; writeEntry(entry);
          this.publish({ ...previous, phase: 'reading', message: '', snapshot: previous.snapshot });
          let result;
          try {
            if (Date.parse(receipt.expiresAt) <= Date.now() || !this.client.claimLogin)
              throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
            result = decodePuTimetableLoginClaimResult(await this.client.claimLogin(controller.signal, receipt.token));
          } catch (error) {
            if (!current()) return false;
            if (error instanceof PuTimetableRequestError && error.terminal) throw error;
            const status = decodePuTimetableConnection(await this.client.status(controller.signal));
            if (!current()) return false;
            if (!status) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
            return this.finishLoginFailure(status, entry);
          }
          if (!current()) return false;
          if (Date.parse(receipt.expiresAt) <= Date.now()) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
          if (!result) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
          if (result.ownerUid !== this.scope.uid) throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
          if (result.imported) {
            entry = { ...entry, loginImport: { version: 1, revision: result.connection.revision,
              summary: result.imported, receivedAt: Date.now() } };
          }
          const accepted = result.snapshot
            ? this.commit(savedFromLive(result.snapshot, this.scope, result.connection.revision ?? undefined, LOGIN_RESPONSE_AGE), entry, true)
            : this.finishLoginFailure(result.connection, entry);
          if (current()) {
            bindPuTimetableLogin(receipt, this.scope.loginScope);
            consumePuTimetableLogin(receipt, this.scope.loginScope);
          }
          return accepted;
        }
        const connection = decodePuTimetableConnection(await this.client.status(controller.signal));
        if (!current()) return false;
        if (!connection) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
        if (connection.ownerUid !== this.scope.uid) throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
        if (!live(connection)) {
          if (this.knownRevision || entry) this.reject('請連接 E 校園以讀取課表。');
          else this.publish({ ...initial, phase: 'disconnected', reconnect: true, message: '' });
          return false;
        }
        if (entry?.denied && (entry.revision === null || entry.revision === connection.revision)) {
          this.publish({ ...initial, phase: 'disconnected', reconnect: true, message: entry.message });
          return false;
        }
        if (entry?.revision !== connection.revision)
          entry = entry?.loginAttempt ? { ...entry, revision: connection.revision, snapshot: null, denied: false } : null;
        this.knownRevision = connection.revision;
        this.watchExpiry(connection);
        if (!manual && entry) {
          this.attempted = entry;
          this.publish({ phase: entry.snapshot ? 'ready' : 'error', connection,
            snapshot: entry.snapshot, message: entry.message, reconnect: false });
          return !!entry.snapshot;
        }
        entry = { version: 1, scopeKey: keyOf(this.scope), revision: connection.revision, attemptedAt: Date.now(),
          snapshot: entry?.snapshot ?? null, denied: false, message: '課表尚未完成同步，請手動更新。',
          ...(entry?.loginAttempt ? { loginAttempt: entry.loginAttempt, loginPending: false } : {}),
          ...(entry?.loginImport ? { loginImport: entry.loginImport } : {}) };
        this.attempted = entry;
        writeEntry(entry);
        this.publish({ ...initial, phase: 'reading', connection, snapshot: entry.snapshot });
        const response = await this.client.read(controller.signal, connection.revision);
        if (!current()) return false;
        return this.commit(savedFromLive(response, this.scope, connection.revision), entry);
      } catch (error) {
        if (!current()) return false;
        if (entry && this.keepConcurrentResult(entry)) return false;
        const issue = error instanceof PuTimetableRequestError ? error : new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
        if (issue.terminal) this.reject(issue.message);
        else {
          const connection = live(this.value.connection) ? this.value.connection : live(previous.connection) ? previous.connection : null;
          const snapshot = connection?.revision === this.knownRevision ? entry?.snapshot ?? previous.snapshot : null;
          if (entry) { this.attempted = { ...entry, message: issue.message,
            ...(entry.loginAttempt ? { loginPending: false } : {}) }; writeEntry(this.attempted); }
          this.publish({ phase: 'error', connection, snapshot, message: issue.message,
            reconnect: !connection || !!entry?.denied });
        }
        return false;
      }
    }).finally(() => {
      if (this.pending?.promise === promise) { this.pending = null; this.controller = null; }
    });
    this.pending = { kind, promise, ...(receipt ? { receiptToken: receipt.token } : {}) };
    return promise;
  }
  load = (manual = false) => this.run('load', manual);
  connect = (password: string) => this.run('connect', true, password);
  retire(remove = false) {
    this.retired = true;
    this.invalidatePending();
    this.cleanup?.(); this.cleanup = null;
    clearTimeout(this.expiry);
    this.attempted = null;
    if (remove) removeEntry(this.scope);
    this.publish(DISABLED_PU_TIMETABLE);
  }
}

const stores = new Map<string, { store: PuTimetableStore; user: PuTimetableAuthUser }>();
export function getPuTimetableStore(scope: PuTimetableScope, user: PuTimetableAuthUser): PuTimetableStore | null {
  if (typeof window === 'undefined' || !scopeValid(scope) || user.uid !== scope.uid) return null;
  const key = keyOf(scope);
  let holder = stores.get(key);
  if (!holder) {
    const current = { user, store: null as unknown as PuTimetableStore };
    current.store = new PuTimetableStore(scope, createPuTimetableClient(() => current.user));
    holder = current;
    stores.set(key, current);
    while (stores.size > 8) {
      const first = stores.keys().next().value!;
      stores.get(first)?.store.retire(); stores.delete(first);
    }
  } else if (holder.user !== user) {
    holder.store.invalidatePending(); holder.user = user;
  }
  return holder.store;
}
export function retirePuTimetableLogin(scope: PuTimetableScope) {
  const key = keyOf(scope);
  stores.get(key)?.store.retire(true); stores.delete(key);
}
export function clearPuTimetableSnapshots() {
  for (const holder of stores.values()) holder.store.retire();
  stores.clear();
  try {
    const storage = local(); if (!storage) return;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) if (key?.startsWith(PREFIX) && /^[a-f0-9]{64}$/.test(key.slice(PREFIX.length))) storage.removeItem(key);
  } catch { /* In-flight requests are already retired even if storage is unavailable. */ }
}
