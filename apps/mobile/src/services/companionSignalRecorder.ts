/**
 * Campus Companion — Signal Recorder
 *
 * 給各畫面呼叫的單一入口：recordCompanionEvent(kind, payload)
 *  - 本地佇列（AsyncStorage）→ 離線可寫
 *  - 連線時批次送 Firestore：users/{uid}/companionEvents/{eventId}
 *  - 後端 cron 每晚 aggregate → companionSignals/{date} + achievements
 *
 * 不阻擋 UI：所有 record 都是 fire-and-forget。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { getFirestore, collection, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import type { CompanionEventKind } from '@campus/shared';

import { getFirebaseApp } from '../firebase';

const QUEUE_KEY = 'companion_event_queue_v1';
const MAX_QUEUE_BYTES = 60_000; // 約 100-200 筆，保護 AsyncStorage

interface QueuedEvent {
  kind: CompanionEventKind;
  at: string;
  eventId: string;
  payload?: Record<string, unknown> | null;
  uid?: string | null;
}

// Only the last known count is needed outside storage operations; do not retain payloads.
let inMemoryQueueSize = 0;
let flushing = false;
let queueTail: Promise<void> = Promise.resolve();

// Serialize storage read/modify/write operations, not network requests.
function withQueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = queueTail.then(operation);
  queueTail = result.then(() => undefined, () => undefined);
  return result;
}

function genEventId(kind: CompanionEventKind): string {
  return `${Date.now().toString(36)}_${kind}_${Math.random().toString(36).slice(2, 8)}`;
}

// Treat persisted JSON as untrusted. Keep structurally usable events, including
// anonymous and future event kinds; do not infer ownership or validate domain payloads here.
function isQueuedEvent(value: unknown): value is QueuedEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  return typeof event.kind === 'string' && event.kind.trim().length > 0
    && typeof event.at === 'string' && event.at.trim().length > 0
    && typeof event.eventId === 'string' && event.eventId.trim().length > 0
    && (event.uid == null || typeof event.uid === 'string')
    && (event.payload == null || (typeof event.payload === 'object' && !Array.isArray(event.payload)));
}

async function loadQueue(): Promise<QueuedEvent[]> {
  // A storage read or parse failure is not an empty queue; never overwrite unread data.
  const raw = await AsyncStorage.getItem(QUEUE_KEY);
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('companion queue is unreadable');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('companion queue is unreadable');
  }
  // Do not let one damaged row prevent recovery of its valid neighbours.
  // A later successful save removes rejected rows; a read alone never rewrites storage.
  return parsed.filter(isQueuedEvent);
}

async function saveQueue(q: QueuedEvent[]): Promise<void> {
  let serialized = JSON.stringify(q);
  while (serialized.length > MAX_QUEUE_BYTES && q.length > 0) {
    // UID-less events cannot be flushed. Evict those before syncable events.
    const anonymousIndex = q.findIndex((event) => !event.uid);
    q.splice(anonymousIndex === -1 ? 0 : anonymousIndex, 1);
    serialized = JSON.stringify(q);
  }
  await AsyncStorage.setItem(QUEUE_KEY, serialized);
  // Publish the count only after persistence succeeds.
  inMemoryQueueSize = q.length;
}

/**
 * 對外主入口：紀錄一個 companion event。
 * 永遠不會丟例外，呼叫端可以「呼了就走」。
 */
export async function recordCompanionEvent(
  kind: CompanionEventKind,
  options: {
    uid?: string | null;
    payload?: Record<string, unknown>;
    /** 若這次特別重要、不想等 cron，可立即 flush */
    immediate?: boolean;
  } = {},
): Promise<void> {
  const evt: QueuedEvent = {
    kind,
    at: new Date().toISOString(),
    eventId: genEventId(kind),
    payload: options.payload,
    uid: options.uid ?? undefined,
  };
  try {
    // A single event that cannot fit must not evict the entire existing queue.
    if (JSON.stringify([evt]).length > MAX_QUEUE_BYTES) return;
    await withQueue(async () => {
      const persisted = await loadQueue();
      persisted.push(evt);
      await saveQueue(persisted);
    });
  } catch {
    /* swallow */
  }

  if (options.immediate) {
    void flushCompanionEvents();
  }
}

/**
 * 嘗試把佇列裡的 events flush 到 Firestore；網路失敗會保留在佇列。
 */
export async function flushCompanionEvents(): Promise<{ flushed: number; remaining: number }> {
  if (flushing) return { flushed: 0, remaining: inMemoryQueueSize };
  flushing = true;
  let flushed = 0;
  try {
    const persisted = await withQueue(async () => {
      const snapshot = await loadQueue();
      inMemoryQueueSize = snapshot.length;
      return snapshot;
    });
    if (persisted.length === 0) return { flushed: 0, remaining: 0 };

    const app = getFirebaseApp();
    const db = getFirestore(app);
    // Firestore document identity is scoped to the owner, not just the event ID.
    const sentIds = new Map<string, Set<string>>();
    for (const evt of persisted) {
      const uid = evt.uid;
      if (!uid) {
        // 沒有 uid 的事件先保留在佇列，登入後再 flush
        continue;
      }
      try {
        const ref = doc(collection(db, 'users', uid, 'companionEvents'), evt.eventId);
        await setDoc(
          ref,
          {
            kind: evt.kind,
            at: evt.at,
            payload: evt.payload ?? {},
            createdAt: serverTimestamp(),
          },
          { merge: true },
        );
        let ownerIds = sentIds.get(uid);
        if (!ownerIds) {
          ownerIds = new Set<string>();
          sentIds.set(uid, ownerIds);
        }
        ownerIds.add(evt.eventId);
        flushed += 1;
      } catch {
        // Keep failed events for the next flush.
      }
    }
    return await withQueue(async () => {
      // Events recorded during network I/O must survive this flush.
      const latest = await loadQueue();
      const remaining = latest.filter((evt) => !evt.uid || !sentIds.get(evt.uid)?.has(evt.eventId));
      if (sentIds.size > 0) await saveQueue(remaining);
      else inMemoryQueueSize = remaining.length;
      return { flushed, remaining: remaining.length };
    });
  } catch {
    // Leave persisted events intact when storage or Firebase initialization fails.
    return { flushed, remaining: inMemoryQueueSize };
  } finally {
    flushing = false;
  }
}

/**
 * 給 App 啟動時呼叫的 prime：更新本地佇列的最後已知筆數。
 */
export async function primeCompanionRecorder(): Promise<void> {
  try {
    await withQueue(async () => {
      inMemoryQueueSize = (await loadQueue()).length;
    });
  } catch {
    // Keep the last known count on storage failure.
  }
}

/**
 * 取得目前佇列長度（debug）
 */
export function getCompanionQueueSize(): number {
  return inMemoryQueueSize;
}
