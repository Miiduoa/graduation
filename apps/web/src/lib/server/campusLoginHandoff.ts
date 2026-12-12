import { createHash } from 'node:crypto';
import { NuniError } from '@campus/shared/src/nuni';
import { getFirebaseAdmin } from './firebaseAdmin';
import type { RateLimitFirestore } from './loginRateLimit';

export const CAMPUS_LOGIN_HANDOFF_COLLECTION = '_campusLoginHandoffs';
export const CAMPUS_LOGIN_HANDOFF_TTL_MS = 60_000;
export const CAMPUS_LOGIN_INTENT_TTL_MS = 180_000;

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function expiry(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value === 'object' && 'toMillis' in value &&
      typeof value.toMillis === 'function') return value.toMillis();
  return 0;
}

/** Only high-entropy hashes and expiry are stored; no source credentials or identity claims. */
export function createCampusLoginHandoffStore(db: RateLimitFirestore) {
  const browserRef = (browserFlow: string) => db.doc(`${CAMPUS_LOGIN_HANDOFF_COLLECTION}/browser_${digest(browserFlow)}`);
  async function beginIntent(browserFlow: string, state: string, now: number, requireUncreated: boolean) {
    await db.runTransaction(async tx => {
      const existing = await tx.get(browserRef(browserFlow));
      // Delivery retries must not replace a newer browser epoch before discovering
      // that their one-time state was already created/consumed by another request.
      if (requireUncreated && (await tx.get(db.doc(`${CAMPUS_LOGIN_HANDOFF_COLLECTION}/${digest(state)}`))).exists)
        throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
      const previous = existing.exists ? existing.data() : null;
      if (previous && typeof previous.issuedAt === 'number' && previous.issuedAt > now &&
          expiry(previous.expiresAt) > now) throw new NuniError(409, 'SESSION_CHANGED');
      tx.set(browserRef(browserFlow), { stateHash: digest(state), issuedAt: now,
        expiresAt: new Date(now + CAMPUS_LOGIN_INTENT_TTL_MS), delivered: false });
    });
  }
  return {
    async begin(browserFlow: string, state: string, now: number): Promise<void> {
      await beginIntent(browserFlow, state, now, false);
    },
    async beginUnclaimed(browserFlow: string, state: string, now: number): Promise<void> {
      await beginIntent(browserFlow, state, now, true);
    },
    async create(state: string, handle: string, expiresAt: number, browserFlow: string): Promise<void> {
      const ref = db.doc(`${CAMPUS_LOGIN_HANDOFF_COLLECTION}/${digest(state)}`);
      await db.runTransaction(async (tx) => {
        const existing = await tx.get(ref);
        const browser = await tx.get(browserRef(browserFlow));
        const intent = browser.exists ? browser.data() : null;
        if (existing.exists || !intent || intent.stateHash !== digest(state) || intent.delivered !== false ||
            expiry(intent.expiresAt) <= expiresAt - CAMPUS_LOGIN_HANDOFF_TTL_MS)
          throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
        tx.set(ref, {
          sessionHash: digest(handle), browserHash: digest(browserFlow),
          expiresAt: new Date(expiresAt), consumed: false,
        });
        tx.set(browserRef(browserFlow), { expiresAt: new Date(expiresAt) }, { merge: true });
      });
    },
    async consume(state: string, handle: string, now: number, browserFlow: string): Promise<void> {
      const ref = db.doc(`${CAMPUS_LOGIN_HANDOFF_COLLECTION}/${digest(state)}`);
      await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        const value = snapshot.exists ? snapshot.data() : null;
        if (!value || value.consumed !== false || value.sessionHash !== digest(handle) ||
            value.browserHash !== digest(browserFlow) ||
            expiry(value.expiresAt) <= now || expiry(value.expiresAt) > now + CAMPUS_LOGIN_HANDOFF_TTL_MS) {
          throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
        }
        tx.set(ref, { consumed: true }, { merge: true });
      });
    },
    async claimDelivery(browserFlow: string, state: string, now: number): Promise<void> {
      const ref = browserRef(browserFlow);
      await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        const current = snapshot.exists ? snapshot.data() : null;
        const handoff = await tx.get(db.doc(`${CAMPUS_LOGIN_HANDOFF_COLLECTION}/${digest(state)}`));
        const receipt = handoff.exists ? handoff.data() : null;
        if (!current || current.stateHash !== digest(state) || current.delivered !== false ||
            !receipt || receipt.consumed !== true || receipt.browserHash !== digest(browserFlow) ||
            expiry(receipt.expiresAt) <= now ||
            expiry(current.expiresAt) <= now || expiry(current.expiresAt) > now + CAMPUS_LOGIN_HANDOFF_TTL_MS)
          throw new NuniError(409, 'SESSION_CHANGED');
        tx.set(ref, { delivered: true }, { merge: true });
      });
    },
  };
}

export async function campusLoginHandoffStore() {
  const admin = await getFirebaseAdmin();
  if (!admin) throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
  // The adapter uses document reads only; the Admin SDK also overloads get(Query).
  return createCampusLoginHandoffStore(admin.db as unknown as RateLimitFirestore);
}
