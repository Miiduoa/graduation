import type {
  TronClassAnnouncementDigest,
  TronClassConnection,
  TronClassSnapshot,
} from './tronClassIntegrationTypes';

/**
 * One in-memory view of the signed-in owner's TronClass connection and latest
 * all-course read, shared by the workspace, Today, calendar and assistant.
 *
 * Nothing here is persisted: the server binding stays the source of truth and
 * private coursework and announcements are dropped on sign-out, owner change,
 * a new revision, or once they are older than their display window.
 */
export const TRONCLASS_SNAPSHOT_MAX_AGE_MS = 10 * 60_000;
export const TRONCLASS_AUTO_SYNC_INTERVAL_MS = 2 * 60_000;
/** Announcements change less often than homework: shown for 30 minutes, read automatically every 10. */
export const TRONCLASS_ANNOUNCEMENTS_MAX_AGE_MS = 30 * 60_000;
export const TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS = 10 * 60_000;

type Entry = {
  owner: string;
  connection: TronClassConnection | null;
  snapshot: TronClassSnapshot | null;
  storedAt: number;
  announcements: TronClassAnnouncementDigest | null;
  announcementsStoredAt: number;
};
type Shared<T> = { revision: string; promise: Promise<T> };
type Claim = { owner: string; revision: string; at: number };

let entry: Entry | null = null;
let sharedSync: Shared<TronClassSnapshot> | null = null;
let autoSync: Claim | null = null;
let sharedAnnouncements: Shared<TronClassAnnouncementDigest> | null = null;
let autoAnnouncements: Claim | null = null;
const listeners = new Set<() => void>();
const reconnectListeners = new Set<(owner: string) => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

function ownerEntry(owner: string): Entry {
  if (entry?.owner !== owner) {
    // A different nuni or Firebase owner never sees the previous owner's data.
    entry = { owner, connection: null, snapshot: null, storedAt: 0, announcements: null, announcementsStoredAt: 0 };
    sharedSync = null;
    autoSync = null;
    sharedAnnouncements = null;
    autoAnnouncements = null;
  }
  return entry;
}

function live(connection: TronClassConnection | null, now = Date.now()): boolean {
  if (!connection?.connected || !connection.revision) return false;
  return connection.expiresAt === null || Date.parse(connection.expiresAt) > now;
}

export function publishTronClassConnection(owner: string, connection: TronClassConnection): void {
  const current = ownerEntry(owner);
  current.connection = connection;
  if (!live(connection) || current.snapshot?.revision !== connection.revision) {
    current.snapshot = null;
    current.storedAt = 0;
  }
  if (!live(connection) || current.announcements?.revision !== connection.revision) {
    current.announcements = null;
    current.announcementsStoredAt = 0;
  }
  notify();
}

/** Only an all-course read may stand in for "the student's coursework". */
export function publishTronClassSnapshot(owner: string, snapshot: TronClassSnapshot): void {
  const current = ownerEntry(owner);
  if (current.connection && current.connection.revision !== snapshot.revision) return;
  if (current.snapshot && Date.parse(current.snapshot.fetchedAt) > Date.parse(snapshot.fetchedAt)) return;
  current.snapshot = snapshot;
  current.storedAt = Date.now();
  notify();
}

export function readTronClassCoursework(owner: string | null, now = Date.now()): {
  connection: TronClassConnection | null;
  snapshot: TronClassSnapshot | null;
} {
  if (!owner || entry?.owner !== owner) return { connection: null, snapshot: null };
  const fresh = entry.snapshot && now - entry.storedAt <= TRONCLASS_SNAPSHOT_MAX_AGE_MS &&
    live(entry.connection, now) && entry.snapshot.revision === entry.connection?.revision;
  return { connection: entry.connection, snapshot: fresh ? entry.snapshot : null };
}

export function subscribeTronClassCoursework(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** One request per owner and revision; every caller receives the same result. */
export function shareTronClassSync(owner: string, revision: string,
  start: () => Promise<TronClassSnapshot>): Promise<TronClassSnapshot> {
  ownerEntry(owner);
  if (sharedSync?.revision === revision) return sharedSync.promise;
  const promise = start().finally(() => {
    if (sharedSync?.promise === promise) sharedSync = null;
  });
  sharedSync = { revision, promise };
  return promise;
}

function claim(current: Claim | null, owner: string, revision: string, now: number, interval: number): boolean {
  return !(current && current.owner === owner && current.revision === revision &&
    now >= current.at && now - current.at < interval);
}

/** Automatic reads (failed ones included) are limited per binding; a manual refresh is not. */
export function claimTronClassAutoSync(owner: string, revision: string, now = Date.now()): boolean {
  ownerEntry(owner);
  if (!claim(autoSync, owner, revision, now, TRONCLASS_AUTO_SYNC_INTERVAL_MS)) return false;
  autoSync = { owner, revision, at: now };
  return true;
}

/** Only a digest of the current binding may be shown; an older read never replaces a newer one. */
export function publishTronClassAnnouncements(owner: string, digest: TronClassAnnouncementDigest): void {
  const current = ownerEntry(owner);
  if (current.connection && current.connection.revision !== digest.revision) return;
  if (current.announcements && Date.parse(current.announcements.fetchedAt) > Date.parse(digest.fetchedAt)) return;
  current.announcements = digest;
  current.announcementsStoredAt = Date.now();
  notify();
}

/** The fresh announcement digest of a live binding, or null. */
export function readTronClassAnnouncements(owner: string | null, now = Date.now()): TronClassAnnouncementDigest | null {
  if (!owner || entry?.owner !== owner || !entry.announcements) return null;
  const fresh = now - entry.announcementsStoredAt <= TRONCLASS_ANNOUNCEMENTS_MAX_AGE_MS &&
    live(entry.connection, now) && entry.announcements.revision === entry.connection?.revision;
  return fresh ? entry.announcements : null;
}

/** One announcement read per owner and revision; every caller receives the same result. */
export function shareTronClassAnnouncements(owner: string, revision: string,
  start: () => Promise<TronClassAnnouncementDigest>): Promise<TronClassAnnouncementDigest> {
  ownerEntry(owner);
  if (sharedAnnouncements?.revision === revision) return sharedAnnouncements.promise;
  const promise = start().finally(() => {
    if (sharedAnnouncements?.promise === promise) sharedAnnouncements = null;
  });
  sharedAnnouncements = { revision, promise };
  return promise;
}

/** Automatic announcement reads (failed ones included) are limited per binding. */
export function claimTronClassAutoAnnouncements(owner: string, revision: string, now = Date.now()): boolean {
  ownerEntry(owner);
  if (!claim(autoAnnouncements, owner, revision, now, TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS)) return false;
  autoAnnouncements = { owner, revision, at: now };
  return true;
}

export function noteTronClassReconnected(owner: string): void {
  for (const listener of [...reconnectListeners]) listener(owner);
}

export function onTronClassReconnected(owner: string, listener: () => void): () => void {
  const wrapped = (changed: string) => { if (changed === owner) listener(); };
  reconnectListeners.add(wrapped);
  return () => { reconnectListeners.delete(wrapped); };
}

export function clearTronClassCoursework(): void {
  entry = null;
  sharedSync = null;
  autoSync = null;
  sharedAnnouncements = null;
  autoAnnouncements = null;
  notify();
}
