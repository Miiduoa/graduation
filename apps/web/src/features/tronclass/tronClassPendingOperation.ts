/** Store only the opaque operation ID. Drafts and school receipts stay out of browser storage. */
export function pendingOperationKey(owner: string, studentKey: string | null | undefined,
  revision: string, courseId: number, homeworkId: number): string {
  const student = studentKey && /^[a-f0-9]{64}$/.test(studentKey) ? studentKey : `revision-${revision}`;
  return `nuni.tronclass.pending:v2:${encodeURIComponent(owner)}:${student}:${courseId}:${homeworkId}`;
}

export function legacyPendingOperationKey(owner: string, courseId: number, homeworkId: number) {
  return `nuni.tronclass.pending:${owner}:${courseId}:${homeworkId}`;
}

export function pendingOperationId(value: string | null): string | null {
  return value && /^[A-Za-z0-9_-]{16,80}$/.test(value) ? value : null;
}

function sharedId(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function readPendingOperation(key: string) {
  return pendingOperationId(sessionStorage.getItem(key)) ?? pendingOperationId(sharedId(key));
}

export function savePendingOperation(key: string, id: string): boolean {
  const saved = sessionStorage.getItem(key);
  const shared = sharedId(key);
  if ((saved !== null && saved !== id) || (shared !== null && shared !== id)) return false;
  sessionStorage.setItem(key, id);
  // Some browsers disallow durable storage. The tab record and the server lookup still work.
  try { localStorage.setItem(key, id); } catch { /* Session record is mandatory. */ }
  return true;
}

export function clearPendingOperation(key: string, id: string): 'cleared' | 'changed' {
  const saved = sessionStorage.getItem(key);
  const shared = sharedId(key);
  if ((saved !== null && saved !== id) || (saved === null && shared !== null && shared !== id)) return 'changed';
  sessionStorage.removeItem(key);
  // A verified tab may finish while a different operation is staged in another tab.
  // Remove only its own marker; leave the other tab's recovery ID intact.
  if (sharedId(key) === id) localStorage.removeItem(key);
  return sessionStorage.getItem(key) === null && sharedId(key) !== id ? 'cleared' : 'changed';
}
