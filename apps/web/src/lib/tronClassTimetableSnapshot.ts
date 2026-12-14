'use client';

import { sha256 } from 'js-sha256';
import {
  decodeTronClassCourseIndex,
  type TronClassCourseIndex,
  type TronClassCourseSummary,
} from '@campus/shared/src/tronClassCourseIndex';
import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import { isCourseCredit } from '@campus/shared/src/courseCredits';
import { parseTronClassSemester } from '@campus/shared/src/imports/tronClassTimetable';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import {
  createTronClassClient,
  tronClassErrorMessage,
  TronClassRequestError,
} from './tronClassIntegrationClient';
import type { TronClassConnection } from './tronClassIntegrationTypes';
import { subscribeTronClassConnectionSettled } from './tronClassSnapshotContinuity';
import {
  clearTronClassTimetableAuthority,
  isTronClassTimetableAuthorityStorageKey,
  rejectedTronClassTimetableAuthority,
  subscribeTronClassTimetableAuthority,
} from './tronClassTimetableAuthority';

export type TronClassTimetableScope = {
  accountId: string;
  context: string;
  schoolId: 'pu';
  loginRevision?: string;
};

/** Display data only. Saved timetable rows never carry course-action grants. */
export type SavedTronClassTimetable = Omit<TronClassCourseIndex, 'kind' | 'courses'> & {
  kind: 'saved-timetable';
  courses: Omit<TronClassCourseSummary, 'courseRole' | 'studentAuthorized'>[];
};

export type TronClassTimetableView = {
  phase: 'disabled' | 'checking' | 'reading' | 'ready' | 'error' | 'disconnected';
  connection: TronClassConnection | null;
  snapshot: SavedTronClassTimetable | null;
  message: string;
  reconnect: boolean;
};

type StoredTimetable = {
  version: 1;
  scopeKey: string;
  revision: string;
  attemptedAt: number;
  snapshot: SavedTronClassTimetable | null;
  message: string;
  reconnect: boolean;
};
type TimetableClient = Pick<ReturnType<typeof createTronClassClient>, 'status' | 'courses'>;
const PREFIX = 'nuni-tronclass-timetable:v1:';
const REVISION = /^[a-f0-9]{32}$/;
const HASH = /^[a-f0-9]{64}$/;
const MAX_BYTES = 2_000_000;
const MAX_STORES = 8;
const NEW_RESPONSE_MAX_AGE_MS = 5 * 60_000;
const CLOCK_SKEW_MS = 60_000;
const INCOMPLETE = '部分上課時間尚未取得，請手動更新課表。';
const FAILED = '課表尚未完成同步，請手動更新。';
const initial: TronClassTimetableView = {
  phase: 'checking',
  connection: null,
  snapshot: null,
  message: '',
  reconnect: false,
};
export const DISABLED_TRONCLASS_TIMETABLE: TronClassTimetableView = {
  ...initial,
  phase: 'disabled',
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function only(value: Record<string, unknown>, fields: string[]): boolean {
  return Object.keys(value).every((key) => fields.includes(key));
}
function scopeValid(scope: TronClassTimetableScope): boolean {
  return (
    scope.schoolId === 'pu' &&
    typeof scope.accountId === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/.test(scope.accountId) &&
    typeof scope.context === 'string' &&
    scope.context.length > 0 &&
    scope.context.length <= 4096 &&
    !/[\s\u0000-\u001f\u007f]/.test(scope.context) &&
    (scope.loginRevision === undefined || REVISION.test(scope.loginRevision))
  );
}
function loginKey(scope: TronClassTimetableScope): string {
  // Login metadata can arrive after a linked-account read. The verified binding
  // below, not the optional cookie hint, identifies each saved snapshot.
  return sha256(JSON.stringify([scope.accountId, scope.schoolId, scope.context]));
}
function snapshotKey(scope: TronClassTimetableScope, revision: string): string {
  return sha256(JSON.stringify([scope.accountId, scope.schoolId, scope.context, revision]));
}
function activeConnection(
  connection: TronClassConnection | null,
  now = Date.now(),
): connection is TronClassConnection & { revision: string } {
  return (
    !!connection?.connected &&
    connection.schoolId === 'pu' &&
    typeof connection.revision === 'string' &&
    REVISION.test(connection.revision) &&
    (connection.expiresAt === null || Date.parse(connection.expiresAt) > now)
  );
}
function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function decodePuTimetableIndex(value: unknown): TronClassCourseIndex | null {
  const index = decodeTronClassCourseIndex(value);
  // The shared contract supports other schools; this store and its binding are PU-only.
  return index?.courses.every(
    (course) => course.href === `https://tronclass.pu.edu.tw/course/${course.id}/content`,
  )
    ? index
    : null;
}

/** Decode persisted input separately from the live coursework contract. */
export function decodeSavedTronClassTimetable(
  value: unknown,
  revision: string,
  now = Date.now(),
): SavedTronClassTimetable | null {
  if (
    !record(value) ||
    !only(value, ['kind', 'revision', 'fetchedAt', 'courses', 'errors', 'partial']) ||
    value.kind !== 'saved-timetable' ||
    value.revision !== revision ||
    !Array.isArray(value.courses) ||
    value.courses.some(
      (course) => !record(course) || 'courseRole' in course || 'studentAuthorized' in course,
    )
  )
    return null;
  const decoded = decodePuTimetableIndex({ ...value, kind: 'course-index' });
  if (!decoded || Date.parse(decoded.fetchedAt) > now + CLOCK_SKEW_MS) return null;
  return { ...decoded, kind: 'saved-timetable' };
}

function savedFromResponse(value: unknown, revision: string, now: number): SavedTronClassTimetable {
  const index = decodePuTimetableIndex(value);
  if (index && index.revision !== revision) {
    throw new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '連接已變更，請重新確認後再讀取。');
  }
  const age = index ? now - Date.parse(index.fetchedAt) : NaN;
  if (!index || !Number.isFinite(age) || age < -CLOCK_SKEW_MS || age >= NEW_RESPONSE_MAX_AGE_MS) {
    throw new TronClassRequestError(
      'INVALID_RESPONSE',
      index ? '校方課表時間已失效，請重新讀取。' : '本次課表回覆無法確認，已保留上次資料。',
    );
  }
  const unresolved = index.courses.some(
    (course) => course.courseRole !== 'teacher' && !authorizedTronClassStudentCourse(course),
  );
  const errors = [...index.errors];
  if (unresolved && !errors.length)
    errors.push({ courseId: null, area: 'courses', message: '部分課程的修課身分尚未確認。' });
  const courses = index.courses.filter(authorizedTronClassStudentCourse).map((course) => {
    const display = { ...course };
    delete display.courseRole;
    delete display.studentAuthorized;
    return display;
  });
  return {
    kind: 'saved-timetable',
    revision,
    fetchedAt: index.fetchedAt,
    courses,
    errors,
    partial: errors.length > 0,
  };
}

function retainPartialMeetings(
  previous: SavedTronClassTimetable,
  incoming: SavedTronClassTimetable,
): SavedTronClassTimetable {
  if (!previous.partial) {
    const fresh = new Map(incoming.courses.map(course => [course.id, course]));
    const courses = previous.courses.map(course => {
      const next = fresh.get(course.id);
      const term = parseTronClassSemester(course.semester);
      const nextTerm = parseTronClassSemester(next?.semester);
      if (!next || !term || !nextTerm || term.academicYear !== nextTerm.academicYear ||
        term.semester !== nextTerm.semester || !isCourseCredit(next.credit) || next.credit === course.credit) return course;
      // A failed timing supplement must not discard an independently confirmed course weight.
      return { ...course, credit: next.credit };
    });
    return courses.some((course, index) => course !== previous.courses[index]) ? { ...previous, courses } : previous;
  }
  const courses = new Map(previous.courses.map((course) => [course.id, course]));
  for (const course of incoming.courses) {
    const prior = courses.get(course.id);
    if (!prior) {
      if (courses.size < 1000) courses.set(course.id, course);
      continue;
    }
    const merged = { ...prior, ...course };
    if (prior.datedMeetings !== undefined && course.datedMeetings !== undefined) {
      const meetings = [
        ...new Map(
          [...prior.datedMeetings, ...course.datedMeetings].map((meeting) => [
            JSON.stringify([
              meeting.date,
              meeting.startTime,
              meeting.endTime,
              meeting.location ?? '',
            ]),
            meeting,
          ]),
        ).values(),
      ];
      merged.datedMeetings = meetings.length <= 500 ? meetings : prior.datedMeetings;
      if (
        prior.scheduleWindow?.startDate !== course.scheduleWindow?.startDate ||
        prior.scheduleWindow?.endDate !== course.scheduleWindow?.endDate ||
        merged.datedMeetings.some(
          (meeting) =>
            merged.scheduleWindow &&
            (meeting.date < merged.scheduleWindow.startDate ||
              meeting.date > merged.scheduleWindow.endDate),
        )
      )
        delete merged.scheduleWindow;
    } else if (prior.datedMeetings !== undefined && course.datedMeetings === undefined) {
      merged.datedMeetings = prior.datedMeetings;
      if (prior.scheduleWindow) merged.scheduleWindow = prior.scheduleWindow;
      else delete merged.scheduleWindow;
    } else if (course.datedMeetings === undefined) {
      const before = prior.schedule?.trim() || prior.scheduleText?.trim() || '';
      const after = course.schedule?.trim() || course.scheduleText?.trim() || '';
      const combined = [...new Set([before, after].filter(Boolean))].join('；');
      merged.schedule = combined.length <= 500 ? combined : before;
    }
    courses.set(course.id, merged);
  }
  // Partial enrichment can add confirmed rows but cannot claim a new complete
  // coverage window or move the last successful timestamp forward.
  return { ...previous, courses: [...courses.values()], errors: incoming.errors, partial: true };
}

function readStored(scope: TronClassTimetableScope, revision: string): StoredTimetable | null {
  const target = storage();
  if (!target) return null;
  const scopeKey = snapshotKey(scope, revision);
  const key = PREFIX + scopeKey;
  let raw: string | null;
  try {
    raw = target.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    if (raw.length > MAX_BYTES || new TextEncoder().encode(raw).length > MAX_BYTES)
      throw new Error();
    const value: unknown = JSON.parse(raw);
    if (
      !record(value) ||
      !only(value, [
        'version',
        'scopeKey',
        'revision',
        'attemptedAt',
        'snapshot',
        'message',
        'reconnect',
      ]) ||
      value.version !== 1 ||
      value.scopeKey !== scopeKey ||
      value.revision !== revision ||
      typeof value.attemptedAt !== 'number' ||
      !Number.isSafeInteger(value.attemptedAt) ||
      value.attemptedAt <= 0 ||
      value.attemptedAt > Date.now() + CLOCK_SKEW_MS ||
      typeof value.message !== 'string' ||
      value.message.length > 1000 ||
      typeof value.reconnect !== 'boolean'
    )
      throw new Error();
    const snapshot =
      value.snapshot === null ? null : decodeSavedTronClassTimetable(value.snapshot, revision);
    if (value.snapshot !== null && !snapshot) throw new Error();
    if (value.reconnect && snapshot) throw new Error();
    return {
      version: 1,
      scopeKey,
      revision,
      attemptedAt: value.attemptedAt,
      snapshot,
      message: value.message,
      reconnect: value.reconnect,
    };
  } catch {
    try {
      if (target.getItem(key) === raw) target.removeItem(key);
    } catch {
      /* Untrusted input stays hidden. */
    }
    return null;
  }
}

function writeStored(value: StoredTimetable): boolean {
  const target = storage();
  if (!target) return false;
  try {
    const raw = JSON.stringify(value);
    if (raw.length > MAX_BYTES || new TextEncoder().encode(raw).length > MAX_BYTES) return false;
    target.setItem(PREFIX + value.scopeKey, raw);
    return target.getItem(PREFIX + value.scopeKey) === raw;
  } catch {
    return false;
  }
}
function removeStored(scope: TronClassTimetableScope, revision: string | null) {
  if (!revision) return;
  try {
    storage()?.removeItem(PREFIX + snapshotKey(scope, revision));
  } catch {
    /* Hidden even if storage is unavailable. */
  }
}

/** One bounded request per login/binding, shared by every mounted timetable consumer. */
export class TronClassTimetableStore {
  private value: TronClassTimetableView = initial;
  private readonly listeners = new Set<() => void>();
  private pending: Promise<void> | null = null;
  private controller: AbortController | null = null;
  private generation = 0;
  private knownRevision: string | null = null;
  private attempted: StoredTimetable | null = null;
  private retired = false;
  private expiry: ReturnType<typeof setTimeout> | undefined;
  private cleanup: (() => void) | null = null;
  private readonly unlistenAuthority: () => void;

  constructor(
    readonly scope: TronClassTimetableScope,
    private readonly client: TimetableClient,
  ) {
    this.scope = Object.freeze({ ...scope });
    this.unlistenAuthority = subscribeTronClassTimetableAuthority(
      scope.context,
      (revision, message) => {
        if (revision !== null && this.knownRevision !== revision) return;
        this.reject(message);
      },
    );
  }
  getSnapshot = (): TronClassTimetableView => this.value;
  getServerSnapshot = (): TronClassTimetableView => initial;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.cleanup && !this.retired && typeof window !== 'undefined') this.attach();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.cleanup?.();
        this.cleanup = null;
      }
      // A route unmount does not cancel another consumer or restart the login sync.
    };
  };
  private publish(value: TronClassTimetableView) {
    this.value = value;
    for (const listener of [...this.listeners]) listener();
  }
  private attach() {
    const recheck = () => {
      if (document.visibilityState !== 'hidden') void this.load(false);
    };
    const changed = () => {
      ++this.generation;
      this.controller?.abort();
      this.pending = null;
      this.publish({ ...initial, message: '校方連線已更新，正在重新確認…' });
      recheck();
    };
    const unlisten = subscribeTronClassConnectionSettled(
      { kind: 'platform', ...this.scope },
      changed,
    );
    const saved = (event: StorageEvent) => {
      if (isTronClassTimetableAuthorityStorageKey(event.key) && this.knownRevision) {
        const denial = rejectedTronClassTimetableAuthority(this.scope.context, this.knownRevision);
        if (denial) {
          this.reject(denial);
          return;
        }
      }
      if (
        event.key === null ||
        (this.knownRevision && event.key === PREFIX + snapshotKey(this.scope, this.knownRevision))
      )
        recheck();
    };
    window.addEventListener('focus', recheck);
    window.addEventListener('pageshow', recheck);
    window.addEventListener('storage', saved);
    document.addEventListener('visibilitychange', recheck);
    this.cleanup = () => {
      unlisten();
      window.removeEventListener('focus', recheck);
      window.removeEventListener('pageshow', recheck);
      window.removeEventListener('storage', saved);
      document.removeEventListener('visibilitychange', recheck);
    };
  }
  private watchExpiry(connection: TronClassConnection) {
    clearTimeout(this.expiry);
    if (connection.expiresAt === null) return;
    const check = () => {
      if (this.retired || this.value.connection?.revision !== connection.revision) return;
      const remaining = Date.parse(connection.expiresAt!) - Date.now();
      if (remaining > 0) {
        this.expiry = setTimeout(check, Math.min(remaining, 60_000));
        return;
      }
      this.reject('校方連線已到期，請重新連接 TronClass。');
    };
    this.expiry = setTimeout(
      check,
      Math.min(Math.max(0, Date.parse(connection.expiresAt) - Date.now()), 60_000),
    );
  }

  private reject(message: string) {
    ++this.generation;
    this.controller?.abort();
    this.pending = null;
    if (this.knownRevision) {
      this.attempted = {
        version: 1,
        scopeKey: snapshotKey(this.scope, this.knownRevision),
        revision: this.knownRevision,
        attemptedAt: Date.now(),
        snapshot: null,
        message,
        reconnect: true,
      };
      writeStored(this.attempted);
    }
    this.publish({ ...initial, phase: 'disconnected', reconnect: true, message });
  }

  load = (manual = false): Promise<void> => {
    if (this.retired || !scopeValid(this.scope)) return Promise.resolve();
    if (this.pending) return this.pending;
    const controller = new AbortController();
    this.controller = controller;
    const generation = ++this.generation;
    const current = () =>
      !this.retired && generation === this.generation && !controller.signal.aborted;
    // Assign the shared promise before starting any await, including status.
    const pending = Promise.resolve()
      .then(async () => {
        let connection = this.value.connection;
        let stored = this.attempted;
        const previous = this.value;
        this.publish({
          ...previous,
          phase: previous.snapshot ? 'ready' : 'checking',
          message: manual ? '' : previous.message,
        });
        try {
          connection = await this.client.status(controller.signal);
          if (!current()) return;
          if (!activeConnection(connection)) {
            if (
              !this.knownRevision &&
              connection.account &&
              connection.revision &&
              REVISION.test(connection.revision)
            ) {
              this.knownRevision = connection.revision;
            }
            if (this.knownRevision) this.reject('校方連線已到期，請重新連接 TronClass。');
            this.publish({
              ...initial,
              phase: 'disconnected',
              reconnect: !!connection.account,
              message: connection.account ? '校方連線已到期，請重新連接 TronClass。' : '',
            });
            return;
          }
          const changed = this.knownRevision !== null && this.knownRevision !== connection.revision;
          if (changed) {
            removeStored(this.scope, this.knownRevision);
            this.attempted = null;
          }
          this.knownRevision = connection.revision;
          // A login revision is a refresh hint; verified status owns the binding.
          const denial = rejectedTronClassTimetableAuthority(
            this.scope.context,
            connection.revision,
          );
          if (denial) {
            this.reject(denial);
            return;
          }
          stored = readStored(this.scope, connection.revision) ?? this.attempted;
          if (stored?.revision !== connection.revision) stored = null;
          this.attempted = stored;
          this.watchExpiry(connection);
          if (stored?.reconnect) {
            this.publish({
              ...initial,
              phase: 'disconnected',
              reconnect: true,
              message: stored.message,
            });
            return;
          }
          if (!manual && stored) {
            this.publish({
              phase: stored.snapshot ? 'ready' : 'error',
              connection,
              snapshot: stored.snapshot,
              message: stored.message,
              reconnect: false,
            });
            return;
          }
          const revision = connection.revision;
          stored = {
            version: 1,
            scopeKey: snapshotKey(this.scope, revision),
            revision,
            attemptedAt: Date.now(),
            snapshot: stored?.snapshot ?? null,
            message: FAILED,
            reconnect: false,
          };
          this.attempted = stored;
          writeStored(stored); // The attempt marker survives navigation, StrictMode and a failed request.
          this.publish({ ...initial, phase: 'reading', connection, snapshot: stored.snapshot });
          const response = await this.client.courses(controller.signal, revision, true);
          if (!current()) return;
          if (!activeConnection(connection)) {
            this.publish({
              ...initial,
              phase: 'disconnected',
              reconnect: true,
              message: '校方連線已到期，請重新連接 TronClass。',
            });
            return;
          }
          const incoming = savedFromResponse(response, revision, Date.now());
          // A partial response must not replace a previously saved complete timetable with missing rows.
          const snapshot =
            incoming.partial && stored.snapshot
              ? retainPartialMeetings(stored.snapshot, incoming)
              : incoming;
          const message = incoming.partial ? incoming.errors[0]?.message || INCOMPLETE : '';
          stored = { ...stored, snapshot, message };
          this.attempted = stored;
          const saved = writeStored(stored);
          if (!current()) return;
          this.publish({
            ...initial,
            phase: 'ready',
            connection,
            snapshot,
            message:
              message || (saved ? '' : '課表已讀取，但此瀏覽器無法保存，重新開啟時需再讀取。'),
          });
        } catch (error) {
          if (!current()) return;
          const code = error instanceof TronClassRequestError ? error.code : '';
          if (code === 'TRONCLASS_BINDING_CHANGED') {
            const message = tronClassErrorMessage(error);
            if (this.knownRevision) {
              this.attempted = {
                version: 1,
                scopeKey: snapshotKey(this.scope, this.knownRevision),
                revision: this.knownRevision,
                attemptedAt: Date.now(),
                snapshot: null,
                message,
                reconnect: false,
              };
              writeStored(this.attempted);
            }
            this.publish({ ...initial, phase: 'error', message });
            return;
          }
          if (
            code === 'TRONCLASS_DISABLED' ||
            code === 'TRONCLASS_RECONNECT_REQUIRED' ||
            code === 'TRONCLASS_SOURCE_MISMATCH' ||
            isTronClassActorRevoked(code)
          ) {
            if (this.knownRevision) {
              this.attempted = {
                version: 1,
                scopeKey: snapshotKey(this.scope, this.knownRevision),
                revision: this.knownRevision,
                attemptedAt: Date.now(),
                snapshot: null,
                message: tronClassErrorMessage(error),
                reconnect: true,
              };
              writeStored(this.attempted);
            }
            this.publish({
              ...initial,
              phase: code === 'TRONCLASS_DISABLED' ? 'disabled' : 'disconnected',
              reconnect: code !== 'TRONCLASS_DISABLED',
              message: tronClassErrorMessage(error),
            });
            return;
          }
          const snapshot =
            activeConnection(connection) && connection.revision === this.knownRevision
              ? (stored?.snapshot ?? previous.snapshot)
              : null;
          const message = tronClassErrorMessage(error);
          if (stored && stored.revision === connection?.revision) {
            this.attempted = { ...stored, message };
            writeStored(this.attempted);
          }
          this.publish({
            ...initial,
            phase: 'error',
            connection: activeConnection(connection) ? connection : null,
            snapshot,
            message,
          });
        }
      })
      .finally(() => {
        if (this.pending === pending) {
          this.pending = null;
          this.controller = null;
        }
      });
    this.pending = pending;
    return pending;
  };

  retire() {
    this.retired = true;
    ++this.generation;
    this.controller?.abort();
    this.cleanup?.();
    this.unlistenAuthority();
    this.cleanup = null;
    clearTimeout(this.expiry);
    this.attempted = null;
    this.publish(DISABLED_TRONCLASS_TIMETABLE);
  }

  discardLogin() {
    removeStored(this.scope, this.knownRevision);
    this.retire();
  }
}

const stores = new Map<string, TronClassTimetableStore>();
export function retireTronClassTimetableLogin(scope: TronClassTimetableScope): void {
  const key = loginKey(scope);
  stores.get(key)?.discardLogin();
  stores.delete(key);
}
export function getTronClassTimetableStore(
  scope: TronClassTimetableScope,
): TronClassTimetableStore | null {
  if (typeof window === 'undefined' || !scopeValid(scope)) return null;
  const key = loginKey(scope);
  let value = stores.get(key);
  if (!value) {
    value = new TronClassTimetableStore(
      scope,
      createTronClassClient({ kind: 'platform', context: scope.context }),
    );
    stores.set(key, value);
    while (stores.size > MAX_STORES) {
      const first = stores.keys().next().value!;
      stores.get(first)?.retire();
      stores.delete(first);
    }
  }
  return value;
}

/** Platform logout/account replacement is separate from volatile coursework invalidation. */
export function clearTronClassTimetableSnapshots(): void {
  for (const store of stores.values()) store.retire();
  stores.clear();
  clearTronClassTimetableAuthority();
  const target = storage();
  if (!target) return;
  try {
    const keys = Array.from({ length: target.length }, (_, index) => target.key(index));
    for (const key of keys)
      if (key?.startsWith(PREFIX) && HASH.test(key.slice(PREFIX.length))) target.removeItem(key);
  } catch {
    /* Retired stores cannot publish private rows even when storage is blocked. */
  }
}
