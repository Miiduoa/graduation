import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCareerCallableTransport,
  createWorkstudyService,
} from '@campus/shared/src/careerWorkstudy';
import { snapshot } from '@campus/shared/testFixtures/careerWorkstudy';
import { createInternshipCallableTransport } from '@campus/shared/src/careerInternship';

it('uses existing callable envelopes and supplied auth headers without storing credentials', async () => {
  const fetcher = vi.fn(async () => ({
    ok: true,
    json: async () => ({ result: { snapshot: snapshot() } }),
  })) as unknown as typeof fetch;
  const transport = createCareerCallableTransport({
    endpoint: '/_fn/careerWorkstudy',
    authHeaders: async () => ({}),
    fetcher,
  });
  const service = createWorkstudyService('pu', transport);
  expect((await service.load('student')).opportunities).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledWith('/_fn/careerWorkstudy', {
    method: 'POST',
    signal: expect.any(AbortSignal),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: { action: 'list', audience: 'student', schoolId: 'pu' } }),
  });
});
it('shows server rejections and refuses malformed success responses', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { message: '請重新閱讀權益說明。' } }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) as unknown as typeof fetch;
  const transport = createCareerCallableTransport({
    endpoint: '/_fn/careerWorkstudy',
    authHeaders: async () => ({}),
    fetcher,
  });
  await expect(transport('pu', { action: 'list', audience: 'student' })).rejects.toThrow(
    '請重新閱讀權益說明。',
  );
  await expect(transport('pu', { action: 'list', audience: 'student' })).rejects.toThrow(
    '職涯服務回覆不完整',
  );
});

describe.each([
  { name: 'workstudy', create: createCareerCallableTransport, cancellationCode: undefined },
  {
    name: 'internship',
    create: createInternshipCallableTransport,
    cancellationCode: 'deadline-exceeded',
  },
])('$name request lifecycle', ({ create, cancellationCode }) => {
  afterEach(() => vi.useRealTimers());

  it.each(
    (['headers', 'fetch', 'json'] as const).flatMap((phase) =>
      (['abort', 'timeout'] as const).map((mode) => ({ phase, mode })),
    ),
  )('settles $mode during $phase and never starts another request', async ({ phase, mode }) => {
    vi.useFakeTimers();
    let resume = () => {};
    const wait = () =>
      new Promise<void>((resolve) => {
        resume = resolve;
      });
    const json = vi.fn(async () => {
      if (phase === 'json') await wait();
      return { result: {} };
    });
    const fetcher = vi.fn<typeof fetch>(async () => {
      if (phase === 'fetch') await wait();
      return { ok: true, json } as unknown as Response;
    });
    const controller = new AbortController();
    const transport = create({
      endpoint: '/career',
      authHeaders: async () => {
        if (phase === 'headers') await wait();
        return { Authorization: 'test-token' };
      },
      fetcher,
      timeoutMs: 50,
    });
    const result = transport(
      'pu',
      { action: 'list', audience: 'student' },
      {
        signal: controller.signal,
      },
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    if (mode === 'abort') controller.abort();
    else await vi.advanceTimersByTimeAsync(50);

    const error = await result;
    expect(error).toBeInstanceOf(Error);
    expect(error).toHaveProperty('message', '職涯操作已取消或等候逾時，請重新整理後重試。');
    if (cancellationCode) expect(error).toHaveProperty('code', cancellationCode);
    else expect(error).not.toHaveProperty('code');
    expect(vi.getTimerCount()).toBe(0);
    if (phase !== 'headers') expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);

    resume();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetcher).toHaveBeenCalledTimes(phase === 'headers' ? 0 : 1);
    expect(json).toHaveBeenCalledTimes(phase === 'json' ? 1 : 0);
  });

  it.each([false, true])(
    'cleans up after a completed response (rejected: %s)',
    async (rejected) => {
      vi.useFakeTimers();
      const fetcher = vi.fn<typeof fetch>(async () =>
        Response.json(
          rejected ? { error: { message: '請稍後再試。' } } : { result: { id: 'receipt' } },
        ),
      );
      const controller = new AbortController();
      const transport = create({
        endpoint: '/career',
        authHeaders: async () => ({}),
        fetcher,
        timeoutMs: 50,
      });
      const result = transport(
        'pu',
        { action: 'list', audience: 'student' },
        {
          signal: controller.signal,
        },
      );
      if (rejected) await expect(result).rejects.toThrow('請稍後再試。');
      else await expect(result).resolves.toEqual({ id: 'receipt' });

      expect(vi.getTimerCount()).toBe(0);
      controller.abort();
      await vi.advanceTimersByTimeAsync(100);
      expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it('does not authenticate or fetch for an already-cancelled read', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn<typeof fetch>();
    const authHeaders = vi.fn(async () => ({}));
    const transport = create({ endpoint: '/career', authHeaders, fetcher });
    await expect(
      transport(
        'pu',
        { action: 'list', audience: 'student' },
        {
          signal: controller.signal,
        },
      ),
    ).rejects.toThrow('取消或等候逾時');
    expect(authHeaders).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
