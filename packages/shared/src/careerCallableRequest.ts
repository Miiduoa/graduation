export type CareerCallableOptions = {
  endpoint: string;
  authHeaders: () => Promise<Record<string, string>>;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

/** One deadline covers authentication, fetching and response decoding. */
export function createCareerCallableRequest<Reply>(
  { endpoint, authHeaders, fetcher = fetch, timeoutMs = 15000 }: CareerCallableOptions,
  readResponse: (response: Response) => Promise<Reply>,
  cancellationCode?: string,
) {
  return async (
    schoolId: string,
    command: object,
    options?: { signal?: AbortSignal },
  ): Promise<Reply> => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const signal = options?.signal;
    const timeout = setTimeout(
      abort,
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000,
    );
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    let rejectAbort = () => {};
    const cancelled = new Promise<never>((_resolve, reject) => {
      rejectAbort = () => {
        const error = new Error('職涯操作已取消或等候逾時，請重新整理後重試。');
        if (cancellationCode !== undefined) Object.assign(error, { code: cancellationCode });
        reject(error);
      };
      controller.signal.addEventListener('abort', rejectAbort, { once: true });
      if (controller.signal.aborted) rejectAbort();
    });
    try {
      return await Promise.race([
        cancelled,
        (async () => {
          if (controller.signal.aborted) return await cancelled;
          const headers = await authHeaders();
          if (controller.signal.aborted) return await cancelled;
          const response = await fetcher(endpoint, {
            method: 'POST',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ data: { ...command, schoolId } }),
          });
          if (controller.signal.aborted) return await cancelled;
          return readResponse(response);
        })(),
      ]);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      controller.signal.removeEventListener('abort', rejectAbort);
    }
  };
}
