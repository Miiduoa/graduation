// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dispatchFnRequest, type FnRuntime } from './fnDispatch';
import { createMemoryGroupStore } from './memoryGroupStore';
import { resetFirebaseAdminForTests } from './firebaseAdmin';
import { resetUidRateLimitForTests } from './uidRateLimit';
import { HOSTED_WEB_CALLABLES } from '../hostedCallables';
import { getCloudFunctionUrl } from '../cloudFunctions';

const fly = 'https://nuni-functions.fly.dev';

function request(
  init: {
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  return new Request('https://nuni.tw/api/fn/listTeacherAppeals', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

function seedStore(
  extras: Array<[string, Record<string, unknown>]> = [],
): ReturnType<typeof createMemoryGroupStore> {
  return createMemoryGroupStore([
    ['schools/pu/members/admin', { role: 'admin', status: 'active' }],
    ['schools/pu/members/teacher', { role: 'member', status: 'active' }],
    ['schools/pu/members/inactive', { role: 'admin', status: 'inactive' }],
    ['users/admin', { displayName: '校務', status: 'active' }],
    ['users/teacher', { displayName: '王老師', status: 'active' }],
    ['users/inactive', { status: 'active' }],
    ['users/student-1', { displayName: '陳同學', studentId: 's1234567' }],
    [
      'courseAppeals/appeal-1',
      {
        schoolId: 'pu',
        offeringId: '資料庫｜王老師',
        courseName: '資料庫',
        title: '成績申訴',
        body: '請覆核',
        status: 'pending',
        teacherNote: '',
        studentUid: 'student-1',
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        updatedAt: new Date('2026-11-01T00:00:00.000Z'),
      },
    ],
    ...extras,
  ]);
}

function runtime(options?: {
  uid?: string;
  store?: ReturnType<typeof createMemoryGroupStore>;
}): { runtime: FnRuntime; store: ReturnType<typeof createMemoryGroupStore> } {
  const store = options?.store ?? seedStore();
  return {
    store,
    runtime: {
      db: store.db as FnRuntime['db'],
      verifyIdToken: async (token: string) => {
        if (token !== 'valid-token') throw new Error('bad token');
        return { uid: options?.uid ?? 'admin' };
      },
    },
  };
}

beforeEach(() => {
  resetFirebaseAdminForTests();
  resetUidRateLimitForTests();
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
});

afterEach(() => {
  resetFirebaseAdminForTests();
  resetUidRateLimitForTests();
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
});

it('hosts listTeacherAppeals on this Next.js app without a Functions URL', () => {
  expect(HOSTED_WEB_CALLABLES).toContain('listTeacherAppeals');
  expect(getCloudFunctionUrl('listTeacherAppeals', { env: {} })).toBe('/api/fn/listTeacherAppeals');
  expect(
    getCloudFunctionUrl('listTeacherAppeals', { env: { NEXT_PUBLIC_FUNCTIONS_BASE_URL: fly } }),
  ).toBe('/api/fn/listTeacherAppeals');
});

it('rejects listTeacherAppeals without a bearer token', async () => {
  const { runtime: deps } = runtime();
  const res = await dispatchFnRequest(
    'listTeacherAppeals',
    request({ body: { data: { schoolId: 'pu' } } }),
    deps,
  );
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({
    error: { status: 'UNAUTHENTICATED', message: '請先登入。' },
  });
});

it('rejects listTeacherAppeals with an invalid Firebase ID token', async () => {
  const { runtime: deps } = runtime();
  const res = await dispatchFnRequest(
    'listTeacherAppeals',
    request({
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer nope' },
    }),
    deps,
  );
  expect(res.status).toBe(401);
  expect((await res.json()).error.status).toBe('UNAUTHENTICATED');
});

it('refuses a caller who is not an active school member', async () => {
  const { runtime: deps } = runtime({ uid: 'outsider' });
  const res = await dispatchFnRequest(
    'listTeacherAppeals',
    request({
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(403);
  expect((await res.json()).error).toMatchObject({
    status: 'PERMISSION_DENIED',
    message: '不是這間學校的有效成員。',
  });
});

it('refuses an inactive school membership', async () => {
  const { runtime: deps } = runtime({ uid: 'inactive' });
  const res = await dispatchFnRequest(
    'listTeacherAppeals',
    request({
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(403);
  expect((await res.json()).error.status).toBe('PERMISSION_DENIED');
});

it('lets a teacher list only appeals for their assigned offerings', async () => {
  const { runtime: deps } = runtime({
    uid: 'teacher',
    store: seedStore([
      ['schools/pu/courseTeachers/資料庫｜王老師', { teacherUids: ['teacher'] }],
      [
        'courseAppeals/appeal-other',
        {
          schoolId: 'pu',
          offeringId: '英文｜陳老師',
          courseName: '英文',
          title: '他課申訴',
          body: '不應出現',
          status: 'pending',
          teacherNote: '',
          studentUid: 'student-1',
          createdAt: new Date('2026-11-02T00:00:00.000Z'),
          updatedAt: new Date('2026-11-02T00:00:00.000Z'),
        },
      ],
    ]),
  });
  const res = await dispatchFnRequest(
    'listTeacherAppeals',
    request({
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(200);
  const payload = await res.json();
  expect(payload).toMatchObject({
    result: {
      courses: ['資料庫（王老師）'],
      rows: [
        {
          id: 'appeal-1',
          courseName: '資料庫',
          title: '成績申訴',
        },
      ],
    },
  });
  expect(payload.result.rows).toHaveLength(1);
  expect(payload.result.rows.map((row: { id: string }) => row.id)).not.toContain('appeal-other');
});

it('lists school appeals for an active admin', async () => {
  const { runtime: deps } = runtime();
  const res = await dispatchFnRequest(
    'listTeacherAppeals',
    request({
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    result: {
      courses: null,
      rows: [
        {
          id: 'appeal-1',
          courseName: '資料庫',
          title: '成績申訴',
          studentName: '陳同學',
          studentNumber: 'S1234567',
        },
      ],
    },
  });
});

it('rejects an invalid schoolId before reading appeals', async () => {
  const { runtime: deps } = runtime();
  const res = await dispatchFnRequest(
    'listTeacherAppeals',
    request({
      body: { data: { schoolId: 'PU SCHOOL' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(400);
  expect((await res.json()).error).toMatchObject({
    status: 'INVALID_ARGUMENT',
    message: '請先選擇學校。',
  });
});
