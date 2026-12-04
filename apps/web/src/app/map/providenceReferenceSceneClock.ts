import type { DatedProvidenceBatch } from './providenceReferenceScene';

const DAY_MS = 86_400_000;
const CLOCK_RECHECK_MS = 30_000;

// One shared clock for all loaded batches. An older batch's expiry must not
// stop the timer while a newer batch is still eligible.
export function nextProvidenceSceneWakeDelay(
  schoolId: string,
  batches: readonly (DatedProvidenceBatch | null)[],
  now: number,
): number | null {
  if (schoolId !== 'pu' || !Number.isFinite(now)) return null;
  let delay = Infinity;
  for (const batch of batches) {
    if (!batch || !/^\d{4}-\d{2}-\d{2}$/.test(batch.observedDate)) continue;
    const start = Date.parse(batch.observedDate + 'T00:00:00Z');
    if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== batch.observedDate ||
        batch.expiresAt !== start + 7 * DAY_MS || now >= batch.expiresAt) continue;
    const boundary = now < start ? start : batch.expiresAt;
    delay = Math.min(delay, Math.max(1, boundary - now), CLOCK_RECHECK_MS);
  }
  return Number.isFinite(delay) ? delay : null;
}

// Subscribe only while the historical scene is in use. Recompose with the
// supplied timestamp, not an elapsed timer or a single batch's availability.
// The caller must unsubscribe when school or loaded batches change.
export function subscribeProvidenceSceneClock(
  schoolId: string,
  batches: readonly (DatedProvidenceBatch | null)[],
  notify: (now: number) => void,
): () => void {
  if (schoolId !== 'pu') return () => {};
  let timer: number | undefined;
  let suspended = false;
  let disposed = false;
  const cancel = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  };
  const synchronize = () => {
    if (disposed || suspended) return;
    cancel();
    const now = Date.now();
    const delay = nextProvidenceSceneWakeDelay(schoolId, batches, now);
    if (delay !== null && !document.hidden) timer = window.setTimeout(synchronize, delay);
    notify(now);
  };
  const hide = () => {
    suspended = true;
    cancel();
  };
  const show = () => {
    suspended = false;
    synchronize();
  };
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  window.addEventListener('focus', synchronize);
  document.addEventListener('visibilitychange', synchronize);
  synchronize();
  return () => {
    disposed = true;
    cancel();
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
    window.removeEventListener('focus', synchronize);
    document.removeEventListener('visibilitychange', synchronize);
  };
}
