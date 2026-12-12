import * as Crypto from 'expo-crypto';

/** A device-local navigation intent. It is never a school access grant. */
export type NativeTronClassTimetableEntry = Readonly<{
  id: string;
  accountId: string;
  context: string;
  revision: string;
  courseId: number;
  expiresAt: number;
}>;

const entries = new Map<string, NativeTronClassTimetableEntry>();
const ENTRY_LIFETIME = 5 * 60_000;

function prune() {
  for (const [key, entry] of entries) if (entry.expiresAt <= Date.now()) entries.delete(key);
}

export function createNativeTronClassTimetableEntry(input: Omit<NativeTronClassTimetableEntry, 'id'>): string | null {
  prune();
  if (!input.accountId || input.accountId.length > 200 || !input.context || input.context.length > 500 ||
    !/^[a-f0-9]{32}$/.test(input.revision) || !Number.isSafeInteger(input.courseId) || input.courseId <= 0 ||
    !Number.isFinite(input.expiresAt) || input.expiresAt <= Date.now()) return null;
  const id = Crypto.randomUUID();
  entries.set(id, Object.freeze({ ...input, id, expiresAt: Math.min(input.expiresAt, Date.now() + ENTRY_LIFETIME) }));
  while (entries.size > 20) entries.delete(entries.keys().next().value!);
  return id;
}

export function readNativeTronClassTimetableEntry(id: unknown, accountId: string, context: string): NativeTronClassTimetableEntry | null {
  prune();
  if (typeof id !== 'string') return null;
  const entry = entries.get(id);
  return entry?.accountId === accountId && entry.context === context ? entry : null;
}

/** Consume only the exact object that was looked up for this live owner. */
export function consumeNativeTronClassTimetableEntry(entry: NativeTronClassTimetableEntry): boolean {
  prune();
  if (entries.get(entry.id) !== entry) return false;
  entries.delete(entry.id);
  return true;
}
