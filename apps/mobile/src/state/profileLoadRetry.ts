/** Transient Firestore read failures that a later retry can recover from. */
export function isTransientFirestoreReadError(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    code === 'unavailable' ||
    code === 'firestore/unavailable' ||
    /client is offline/i.test(message) ||
    /network[- ]?request[- ]?failed/i.test(message)
  );
}

export const PROFILE_LOAD_RETRY_TIMEOUT_MS = 70_000;

export async function retryTransientFirestoreRead<T>(
  load: () => Promise<T>,
  options: {
    isCancelled?: () => boolean;
    timeoutMs?: number;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? PROFILE_LOAD_RETRY_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + timeoutMs;
  let delay = 400;
  let lastError: unknown;
  let hasWaitedForRetry = false;
  while (true) {
    if (options.isCancelled?.()) {
      throw lastError instanceof Error ? lastError : new Error('profile-load-cancelled');
    }
    if (hasWaitedForRetry && now() >= deadline) throw lastError;
    try {
      return await load();
    } catch (error) {
      lastError = error;
      const remaining = deadline - now();
      if (!isTransientFirestoreReadError(error) || remaining <= 0) throw error;
      await wait(Math.min(delay, remaining));
      delay = Math.min(delay * 2, 4_000);
      hasWaitedForRetry = true;
    }
  }
}
