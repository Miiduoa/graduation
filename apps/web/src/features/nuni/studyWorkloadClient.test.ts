import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CourseworkWorkloadRequest } from '@campus/shared/src/courseworkWorkload';
import { parseStudyWorkloadPreview, requestStudyWorkload } from './studyWorkloadClient';
import { todayAgentFollowupStorageKey } from '@/lib/todayAgentFollowups';
import { clearTronClassSnapshotContinuity, invalidateTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';

const scope = { context: 'a'.repeat(43), accountId: 'student', schoolId: 'pu' };
const now = Date.parse('2026-12-11T09:00:00+08:00');
const request: CourseworkWorkloadRequest = {
  tasks: [{ workspaceId: 'course-a', taskId: 'report', kind: 'assignment', estimatedMinutes: 60 }],
  dailyBudgetMinutes: 120,
  sessionMinutes: 30,
  fromTime: '18:00',
  toTime: '22:00',
};
function preview() {
  const sessions = ['18:00', '18:35'].map((time, index) => ({
    workspaceId: 'course-a',
    taskId: 'report',
    kind: 'assignment' as const,
    startAt: `2026-12-11T${time}:00+08:00`,
    endAt: `2026-12-11T${index ? '19:05' : '18:30'}:00+08:00`,
    minutes: 30,
    cardIndex: index as number | null,
  }));
  return {
    version: 2,
    dataRead: true,
    modelCalls: 0,
    answer: '已產生準備時段。',
    expiresAt: now + 300000,
    cards: sessions.map((session, index) => ({
      tool: 'propose_personal_event',
      schoolId: 'pu',
      coursework: true,
      token: `signed-${index}`,
      mutationId: `av2_${String(index).repeat(32)}`,
      destination: '個人行事曆',
      args: {
        title: '準備作業：期末報告',
        date: '2026-12-11',
        allDay: false,
        startTime: session.startAt.slice(11, 16),
        endTime: session.endAt.slice(11, 16),
      },
    })),
    workload: {
      ...request,
      version: 1,
      schoolId: 'pu',
      fromDate: '2026-12-11',
      toDate: '2026-12-17',
      sourceCoverage: 'complete',
      plannedMinutes: 60,
      unplannedMinutes: 0,
      tasks: [
        {
          ...request.tasks[0],
          title: '期末報告',
          courseTitle: '資料庫',
          dueAt: '2026-12-13T23:59:00+08:00',
          plannedMinutes: 60,
          unplannedMinutes: 0,
          reasons: [] as string[],
        },
      ],
      sessions,
    },
  };
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const bootstrap = {
  bootstrap: true,
  conversationId: 'server-bound-conversation',
  routeToken: 'signed-route',
};
function trackingEntry(index = 1) {
  return { issuedContext: 'a'.repeat(43), conversationId: 'original-conversation',
    verifiedAt: '2026-12-10T08:00:00.000Z', card: {
      tool: 'propose_personal_event', token: 'original.signed-proof',
      mutationId: `av2_${String(index).padStart(32, '0')}`, schoolId: scope.schoolId,
      destination: '個人行事曆', args: { title: '準備作業：期末報告', date: '2026-12-11',
        allDay: false, startTime: '16:00', endTime: '16:30' },
    } };
}
function saveTracking(entries = [trackingEntry()]) {
  const target = { owner: 'platform:' + scope.accountId, schoolId: scope.schoolId };
  window.localStorage.setItem(todayAgentFollowupStorageKey(target),
    JSON.stringify({ version: 1, ...target, entries }));
}
beforeEach(() => {
  window.localStorage.clear();
  clearTronClassSnapshotContinuity();
  vi.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('binds every validated action to the server-bootstrapped conversation', () => {
  const result = parseStudyWorkloadPreview(preview(), scope, request, bootstrap.conversationId);
  expect(result.cards.map((card) => card.conversationId)).toEqual([
    'server-bound-conversation',
    'server-bound-conversation',
  ]);
  expect(result.workload.plannedMinutes).toBe(60);
  expect(result.expiresAt).toBe(now + 300000);
});

it.each(['dataRead', 'modelCalls', 'simulation', 'version'])(
  'rejects an unverified %s envelope',
  (field) => {
    const raw = {
      ...preview(),
      [field]: { dataRead: false, modelCalls: 1, simulation: true, version: 1 }[field],
    };
    expect(() => parseStudyWorkloadPreview(raw, scope, request, 'conversation')).toThrow();
  },
);

it.each(['school', 'tool', 'coursework', 'token', 'mutation', 'duplicate'])(
  'rejects a card with invalid %s provenance',
  (field) => {
    const raw = preview();
    if (field === 'school') raw.cards[0].schoolId = 'nthu';
    if (field === 'tool') raw.cards[0].tool = 'propose_food_order';
    if (field === 'coursework') raw.cards[0].coursework = false;
    if (field === 'token') raw.cards[0].token = '';
    if (field === 'mutation') raw.cards[0].mutationId = 'unknown';
    if (field === 'duplicate') raw.cards[1].mutationId = raw.cards[0].mutationId;
    expect(() => parseStudyWorkloadPreview(raw, scope, request, 'conversation')).toThrow();
  },
);

it.each([now - 1, now + 15000, now + 310001, null, 'soon'])(
  'does not expose cards with unsafe expiry %s',
  (expiresAt) => {
    expect(() =>
      parseStudyWorkloadPreview({ ...preview(), expiresAt }, scope, request, 'conversation'),
    ).toThrow();
  },
);

it.each(['identity', 'estimate', 'totals', 'source', 'deadline', 'overlap', 'cardTime', 'mapping'])(
  'rejects a mismatched %s workload instead of showing unverifiable success',
  (change) => {
    const raw = preview();
    if (change === 'identity' && raw.workload.tasks[0].source !== 'tronclass') raw.workload.tasks[0].workspaceId = 'another-course';
    if (change === 'estimate') raw.workload.tasks[0].estimatedMinutes = 100;
    if (change === 'totals') raw.workload.plannedMinutes = 59;
    if (change === 'source') raw.workload.tasks[0].reasons = ['source_unavailable'];
    if (change === 'deadline') raw.workload.tasks[0].dueAt = '2026-12-11T18:20:00+08:00';
    if (change === 'overlap') {
      raw.workload.sessions[1].startAt = '2026-12-11T18:15:00+08:00';
      raw.workload.sessions[1].endAt = '2026-12-11T18:45:00+08:00';
      raw.cards[1].args.startTime = '18:15';
      raw.cards[1].args.endTime = '18:45';
    }
    if (change === 'cardTime') raw.cards[0].args.startTime = '17:00';
    if (change === 'mapping') raw.workload.sessions[0].cardIndex = 1;
    expect(() => parseStudyWorkloadPreview(raw, scope, request, 'conversation')).toThrow();
  },
);

it('retains a read-only preview without manufacturing write cards or expiry', () => {
  const raw = preview();
  raw.cards = [];
  raw.workload.sessions.forEach((session) => {
    session.cardIndex = null;
  });
  const result = parseStudyWorkloadPreview(raw, scope, request, 'conversation');
  expect(result.cards).toEqual([]);
  expect(result.expiresAt).toBeNull();
  expect(result.workload.plannedMinutes).toBe(60);
});

it('bootstraps and previews only the explicitly selected IDs and estimates', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(json(bootstrap))
    .mockResolvedValueOnce(json(preview()));
  vi.stubGlobal('fetch', fetcher);
  const result = await requestStudyWorkload(scope, request, new AbortController().signal);
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [url, options] of fetcher.mock.calls) {
    expect(url).toBe('/api/nuni/assistant/workload');
    expect(options).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'X-Campus-Session': scope.context },
    });
    const body = JSON.parse(options.body);
    expect(body.schoolId).toBe(scope.schoolId);
    expect(body.workload).toEqual({ ...request, existingPlans: [] });
    expect(Object.keys(body.workload.tasks[0])).toEqual([
      'workspaceId',
      'taskId',
      'kind',
      'estimatedMinutes',
    ]);
  }
  const second = JSON.parse(fetcher.mock.calls[1][1].body);
  expect(second).toMatchObject({
    conversationId: bootstrap.conversationId,
    routeToken: bootstrap.routeToken,
  });
  expect(result.cards[0].conversationId).toBe(bootstrap.conversationId);
});

it.each([
  { ...bootstrap, bootstrap: false },
  { ...bootstrap, conversationId: '../other' },
  { ...bootstrap, routeToken: '' },
  preview(),
])('never follows an untrusted bootstrap with another request', async (response) => {
  const fetcher = vi.fn().mockResolvedValue(json(response));
  vi.stubGlobal('fetch', fetcher);
  await expect(
    requestStudyWorkload(scope, request, new AbortController().signal),
  ).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('rejects bad selection before contacting the server', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  await expect(
    requestStudyWorkload(scope, { ...request, tasks: [] }, new AbortController().signal),
  ).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

it('does not continue preview when its owner aborts after bootstrap', async () => {
  const controller = new AbortController();
  const fetcher = vi.fn(async () => {
    controller.abort();
    return json(bootstrap);
  });
  vi.stubGlobal('fetch', fetcher);
  await expect(requestStudyWorkload(scope, request, controller.signal)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([401, 403, 409, 429, 503])(
  'maps HTTP %s without exposing upstream response text',
  async (status) => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response('private upstream contents', { status }));
    vi.stubGlobal('fetch', fetcher);
    await expect(
      requestStudyWorkload(scope, request, new AbortController().signal),
    ).rejects.toThrow(
      status === 401
        ? '登入狀態'
        : status === 403
          ? '權限'
          : status === 409
            ? '已變更'
            : status === 429
              ? '稍後再試'
              : '稍後重試',
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it('treats a successful non-JSON upstream response as invalid, never as an empty plan', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('<html>upstream error</html>', { status: 200 })),
  );
  await expect(requestStudyWorkload(scope, request, new AbortController().signal)).rejects.toThrow(
    '安排結果無法核對',
  );
});

it('sends complete stored source proofs for server verification instead of trusting saved minute totals', async () => {
  const entry = trackingEntry();
  saveTracking([entry]);
  const fetcher = vi.fn().mockResolvedValueOnce(json(bootstrap)).mockResolvedValueOnce(json(preview()));
  vi.stubGlobal('fetch', fetcher);
  await requestStudyWorkload(scope, request, new AbortController().signal);
  for (const [, options] of fetcher.mock.calls) {
    expect(JSON.parse(options.body).workload.existingPlans).toEqual([{
      issuedContext: entry.issuedContext, conversationId: entry.conversationId,
      token: entry.card.token, args: entry.card.args,
    }]);
  }
});

it('blocks a new preview when the existing proof store cannot be read instead of assuming no prior work', async () => {
  const target = { owner: 'platform:' + scope.accountId, schoolId: scope.schoolId };
  window.localStorage.setItem(todayAgentFollowupStorageKey(target), '{broken');
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  await expect(requestStudyWorkload(scope, request, new AbortController().signal)).rejects.toThrow('追蹤紀錄');
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['bootstrap', 'preview'] as const)('discards a result when tracking changes during the %s request', async phase => {
  let release!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  const fetcher = phase === 'bootstrap'
    ? vi.fn().mockReturnValueOnce(pending)
    : vi.fn().mockResolvedValueOnce(json(bootstrap)).mockReturnValueOnce(pending);
  vi.stubGlobal('fetch', fetcher);
  const result = requestStudyWorkload(scope, request, new AbortController().signal);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(phase === 'bootstrap' ? 1 : 2));
  saveTracking();
  release(json(phase === 'bootstrap' ? bootstrap : preview()));
  await expect(result).rejects.toThrow('追蹤紀錄已變更');
  expect(fetcher).toHaveBeenCalledTimes(phase === 'bootstrap' ? 1 : 2);
});

it('discards a result when tracking becomes unreadable while the preview is pending', async () => {
  let release!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  const fetcher = vi.fn().mockResolvedValueOnce(json(bootstrap)).mockReturnValueOnce(pending);
  vi.stubGlobal('fetch', fetcher);
  const result = requestStudyWorkload(scope, request, new AbortController().signal);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  window.localStorage.setItem(todayAgentFollowupStorageKey({
    owner: 'platform:' + scope.accountId, schoolId: scope.schoolId,
  }), '{broken');
  release(json(preview()));
  await expect(result).rejects.toThrow('追蹤紀錄');
});

it('does not truncate oversized tracking evidence to make a request fit', async () => {
  const entries = Array.from({ length: 24 }, (_, index) => {
    const entry = trackingEntry(index);
    entry.conversationId = 'c'.repeat(100);
    entry.card.token = 't'.repeat(2046) + '.s';
    entry.card.args.title = '課'.repeat(200);
    return entry;
  });
  saveTracking(entries);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  await expect(requestStudyWorkload(scope, request, new AbortController().signal)).rejects.toThrow('追蹤紀錄超過');
  expect(fetcher).not.toHaveBeenCalled();
});

it('validates reserved minutes and keeps them separate from the newly proposed sessions', () => {
  const raw = preview();
  const entry = trackingEntry();
  const creditedRequest: CourseworkWorkloadRequest = { ...request, existingPlans: [{
    issuedContext: entry.issuedContext, conversationId: entry.conversationId, token: entry.card.token, args: entry.card.args,
  }] };
  raw.cards = [raw.cards[0]];
  raw.workload.sessions = [raw.workload.sessions[0]];
  raw.workload.plannedMinutes = 30;
  raw.workload.tasks[0].plannedMinutes = 30;
  const result = parseStudyWorkloadPreview({ ...raw, workload: { ...raw.workload,
    reservedMinutes: 30, tasks: [{ ...raw.workload.tasks[0], reservedMinutes: 30 }],
  } }, scope, creditedRequest, bootstrap.conversationId);
  expect(result.workload.reservedMinutes).toBe(30);
  expect(result.workload.plannedMinutes).toBe(30);
  expect(result.cards).toHaveLength(1);
});

const schoolIdentity = { source: 'tronclass' as const, courseId: 101, homeworkId: 501,
  revision: 'b'.repeat(32), kind: 'assignment' as const };
const schoolRequest: CourseworkWorkloadRequest = { ...request,
  tasks: [{ ...schoolIdentity, estimatedMinutes: 60 }] };
function schoolPreview() {
  const raw = preview(), row = raw.workload.tasks[0];
  return { ...raw, workload: { ...raw.workload,
    tasks: [{ ...schoolRequest.tasks[0], title: row.title, courseTitle: row.courseTitle,
      dueAt: row.dueAt, plannedMinutes: row.plannedMinutes, unplannedMinutes: row.unplannedMinutes, reasons: row.reasons }],
    sessions: raw.workload.sessions.map(session => ({ ...schoolIdentity, startAt: session.startAt,
      endAt: session.endAt, minutes: session.minutes, cardIndex: session.cardIndex })),
  } };
}

it('sends the real school selector and validates source-qualified result sessions', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json(bootstrap)).mockResolvedValueOnce(json(schoolPreview()));
  vi.stubGlobal('fetch', fetcher);
  const result = await requestStudyWorkload(scope, schoolRequest, new AbortController().signal);
  expect(result.workload.tasks[0]).toMatchObject(schoolIdentity);
  for (const [, options] of fetcher.mock.calls) {
    expect(JSON.parse(options.body).workload.tasks).toEqual(schoolRequest.tasks);
    expect(JSON.parse(options.body).workload.tasks[0]).not.toHaveProperty('workspaceId');
  }
});

it.each(['bootstrap', 'preview'] as const)('rejects a school plan invalidated during %s', async phase => {
  let release!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  const fetcher = phase === 'bootstrap' ? vi.fn().mockReturnValueOnce(pending)
    : vi.fn().mockResolvedValueOnce(json(bootstrap)).mockReturnValueOnce(pending);
  vi.stubGlobal('fetch', fetcher);
  const result = requestStudyWorkload(scope, schoolRequest, new AbortController().signal);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(phase === 'bootstrap' ? 1 : 2));
  invalidateTronClassSnapshot({ kind: 'platform', accountId: scope.accountId, context: scope.context, schoolId: 'pu' });
  release(json(phase === 'bootstrap' ? bootstrap : schoolPreview()));
  await expect(result).rejects.toThrow('校方連接已變更');
});

it('does not dispatch school coursework in a different campus scope', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  await expect(requestStudyWorkload({ ...scope, schoolId: 'nthu' }, schoolRequest, new AbortController().signal)).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
