import { NuniError } from '@campus/shared/src/nuni';
import type { NativeTronClassClient } from './tronClassIntegration';
import type { TronClassConnection } from './tronClassIntegrationTypes';
import {
  noteTronClassReconnected,
  publishTronClassAnnouncements,
  publishTronClassConnection,
  publishTronClassSnapshot,
} from './tronClassCourseworkStore';
import {
  forgetTronClassLogin,
  readRememberedTronClassLogin,
  rememberTronClassLogin,
  tronClassRememberChoice,
} from './tronClassRememberedLogin';

/** One silent school login per owner in this window, whatever its outcome. */
export const TRONCLASS_AUTO_RECONNECT_INTERVAL_MS = 10 * 60_000;
const attempts = new Map<string, number>();
const inFlight = new Map<string, Promise<TronClassConnection | null>>();

export function resetTronClassAutoReconnect(): void {
  attempts.clear();
  inFlight.clear();
}

function claimAttempt(owner: string, now = Date.now()): boolean {
  const last = attempts.get(owner);
  if (last !== undefined && now >= last && now - last < TRONCLASS_AUTO_RECONNECT_INTERVAL_MS) return false;
  attempts.set(owner, now);
  return true;
}

/** Expired, not unlinked: unlinking removes the account from the status. */
function reconnectable(connection: TronClassConnection): boolean {
  return !connection.connected && !!connection.account && connection.revision !== null;
}

function schoolRejected(error: unknown): boolean {
  return error instanceof NuniError && error.code === 'TRONCLASS_RECONNECT_REQUIRED';
}

/**
 * Every screen talks to TronClass through this wrapper, so a connection,
 * all-course read or announcement digest seen anywhere updates Today, the
 * calendar and the assistant, and an expired binding reconnects from the
 * device's remembered login when the student opted in.
 */
export function withTronClassContinuity(client: NativeTronClassClient): NativeTronClassClient {
  const owner = client.owner;
  const publish = (value: TronClassConnection) => {
    if (client.isCurrent()) publishTronClassConnection(owner, value);
    return value;
  };

  const reconnect = (observed: TronClassConnection): Promise<TronClassConnection | null> => {
    const running = inFlight.get(owner);
    if (running) return running;
    const attempt = (async () => {
      if (!reconnectable(observed) || !client.isCurrent()) return null;
      const saved = await readRememberedTronClassLogin(owner, observed.account);
      if (!saved || !client.isCurrent() || !claimAttempt(owner)) return null;
      try {
        const next = publish(await client.connect(saved.account, saved.password, observed.revision));
        noteTronClassReconnected(owner);
        return next;
      } catch (failure) {
        // A changed or wrong school password must never be retried silently.
        if (failure instanceof NuniError && failure.code === 'TRONCLASS_INVALID_CREDENTIALS')
          await forgetTronClassLogin(owner).catch(() => undefined);
        return null;
      }
    })().finally(() => inFlight.delete(owner));
    inFlight.set(owner, attempt);
    return attempt;
  };

  const recoverAfterRejection = async () => {
    try {
      const value = publish(await client.status());
      if (reconnectable(value)) await reconnect(value);
    } catch {
      // The next status check reports the connection state.
    }
  };

  const guarded = <A extends unknown[], R>(read: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    try {
      return await read(...args);
    } catch (failure) {
      if (schoolRejected(failure)) void recoverAfterRejection();
      throw failure;
    }
  };

  return {
    ...client,
    async status() {
      const value = publish(await client.status());
      if (!reconnectable(value)) return value;
      return (await reconnect(value)) ?? value;
    },
    async connect(account, password, expectedRevision, signal) {
      const value = publish(await client.connect(account, password, expectedRevision, signal));
      const remember = tronClassRememberChoice(owner);
      if (remember === true) {
        await rememberTronClassLogin(owner, value.account || account, password).catch(() => false);
      } else if (remember === false) {
        await forgetTronClassLogin(owner).catch(() => undefined);
      }
      attempts.delete(owner);
      return value;
    },
    async disconnect(expectedRevision) {
      const value = publish(await client.disconnect(expectedRevision));
      // Unlinking is the student withdrawing this connection; forget the login too.
      await forgetTronClassLogin(owner).catch(() => undefined);
      return value;
    },
    courses: guarded(client.courses),
    exams: guarded(client.exams),
    courseGrades: guarded(client.courseGrades),
    sync: guarded(async (expectedRevision: string, courseId?: number, signal?: AbortSignal) => {
      const value = await client.sync(expectedRevision, courseId, signal);
      if (courseId === undefined && client.isCurrent()) publishTronClassSnapshot(owner, value);
      return value;
    }),
    announcements: guarded(async (expectedRevision: string) => {
      const value = await client.announcements(expectedRevision);
      if (client.isCurrent()) publishTronClassAnnouncements(owner, value);
      return value;
    }),
  };
}
