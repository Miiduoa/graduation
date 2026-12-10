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
  name: string,
  init: {
    body?: unknown;
    headers?: Record<string, string>;
    method?: string;
  } = {},
): Request {
  return new Request(`https://nuni.tw/api/fn/${name}`, {
    method: init.method ?? 'POST',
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
    ['schools/pu/members/member', { role: 'member', status: 'active' }],
    ['schools/pu/members/inactive-admin', { role: 'admin', status: 'inactive' }],
    ['users/admin', { status: 'active' }],
    ['users/member', { status: 'active' }],
    ['users/inactive-admin', { status: 'active' }],
    [
      'groups/course-1',
      {
        schoolId: 'pu',
        type: 'course',
        name: '資料庫系統',
        createdBy: 'teacher',
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        memberCount: 1,
        verification: { status: 'unverified' },
      },
    ],
    ['groups/course-1/members/teacher', { role: 'owner', status: 'active' }],
    ['schools/pu/members/teacher', { role: 'member', status: 'active' }],
    ['users/teacher', { status: 'active' }],
    ...extras,
  ]);
}

function runtime(options?: {
  uid?: string;
  token?: string;
  store?: ReturnType<typeof createMemoryGroupStore>;
}): { runtime: FnRuntime; store: ReturnType<typeof createMemoryGroupStore> } {
  const store = options?.store ?? seedStore();
  return {
    store,
    runtime: {
      db: store.db as FnRuntime['db'],
      verifyIdToken: async (token: string) => {
        if (token !== (options?.token ?? 'valid-token')) throw new Error('bad token');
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

it('hosts course verification on this Next.js app without a Functions URL', () => {
  for (const name of ['listCourseVerifications', 'decideCourseVerification'] as const) {
    expect(HOSTED_WEB_CALLABLES).toContain(name);
    expect(getCloudFunctionUrl(name, { env: {} })).toBe(`/api/fn/${name}`);
    expect(
      getCloudFunctionUrl(name, { env: { NEXT_PUBLIC_FUNCTIONS_BASE_URL: fly } }),
    ).toBe(`/api/fn/${name}`);
  }
});

it('rejects listCourseVerifications without a bearer token', async () => {
  const { runtime: deps } = runtime();
  const res = await dispatchFnRequest(
    'listCourseVerifications',
    request('listCourseVerifications', { body: { data: { schoolId: 'pu' } } }),
    deps,
  );
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({
    error: { status: 'UNAUTHENTICATED', message: '請先登入。' },
  });
});

it('rejects listCourseVerifications with an invalid Firebase ID token', async () => {
  const { runtime: deps } = runtime();
  const res = await dispatchFnRequest(
    'listCourseVerifications',
    request('listCourseVerifications', {
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer nope' },
    }),
    deps,
  );
  expect(res.status).toBe(401);
  expect((await res.json()).error.status).toBe('UNAUTHENTICATED');
});

it('refuses a non-admin member listing or deciding course verification', async () => {
  const { runtime: deps } = runtime({ uid: 'member' });
  const list = await dispatchFnRequest(
    'listCourseVerifications',
    request('listCourseVerifications', {
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(list.status).toBe(403);
  expect(await list.json()).toEqual({
    error: {
      status: 'PERMISSION_DENIED',
      message: '只有本校管理員可以處理課程認證。',
      details: { reason: 'not-school-admin' },
    },
  });
  const decide = await dispatchFnRequest(
    'decideCourseVerification',
    request('decideCourseVerification', {
      body: {
        data: {
          schoolId: 'pu',
          groupId: 'course-1',
          decision: 'approve',
          expectedStatus: 'unverified',
        },
      },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(decide.status).toBe(403);
  expect((await decide.json()).error.details).toEqual({ reason: 'not-school-admin' });
});

it('refuses an inactive school-admin membership', async () => {
  const { runtime: deps } = runtime({ uid: 'inactive-admin' });
  const res = await dispatchFnRequest(
    'listCourseVerifications',
    request('listCourseVerifications', {
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(403);
  expect((await res.json()).error.details).toEqual({ reason: 'not-school-admin' });
});

it('lists school course groups for an active admin', async () => {
  const { runtime: deps } = runtime();
  const res = await dispatchFnRequest(
    'listCourseVerifications',
    request('listCourseVerifications', {
      body: { data: { schoolId: 'pu' } },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    result: {
      truncated: false,
      courses: [
        {
          id: 'course-1',
          name: '資料庫系統',
          createdBy: 'teacher',
          verification: { status: 'unverified' },
        },
      ],
    },
  });
});

it('lets an active admin approve a course verification', async () => {
  const { runtime: deps, store } = runtime();
  const res = await dispatchFnRequest(
    'decideCourseVerification',
    request('decideCourseVerification', {
      body: {
        data: {
          schoolId: 'pu',
          groupId: 'course-1',
          decision: 'approve',
          expectedStatus: 'unverified',
        },
      },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    result: { success: true, groupId: 'course-1', status: 'verified_teacher', alreadyDecided: false },
  });
  expect(store.docs.get('groups/course-1')?.verification).toMatchObject({
    status: 'verified_teacher',
    decidedBy: 'admin',
  });
});

it('rejects a cross-school groupId as course-not-found without writing', async () => {
  const { runtime: deps, store } = runtime({
    store: seedStore([
      [
        'groups/course-ntu',
        {
          schoolId: 'ntu',
          type: 'course',
          name: '他校課程',
          createdBy: 'x',
          verification: { status: 'unverified' },
        },
      ],
    ]),
  });
  const before = structuredClone(store.docs.get('groups/course-ntu'));
  const res = await dispatchFnRequest(
    'decideCourseVerification',
    request('decideCourseVerification', {
      body: {
        data: {
          schoolId: 'pu',
          groupId: 'course-ntu',
          decision: 'approve',
          expectedStatus: 'unverified',
        },
      },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({
    error: {
      status: 'NOT_FOUND',
      message: '找不到這門課，可能已刪除或不屬於本校。',
      details: { reason: 'course-not-found' },
    },
  });
  expect(store.docs.get('groups/course-ntu')).toEqual(before);
});

it('rejects malformed decideCourseVerification input before writing', async () => {
  const { runtime: deps, store } = runtime();
  const before = structuredClone(store.docs.get('groups/course-1'));
  const res = await dispatchFnRequest(
    'decideCourseVerification',
    request('decideCourseVerification', {
      body: {
        data: {
          schoolId: 'pu',
          groupId: 'course-1',
          decision: 'revoke',
          expectedStatus: 'unverified',
        },
      },
      headers: { Authorization: 'Bearer valid-token' },
    }),
    deps,
  );
  expect(res.status).toBe(400);
  expect((await res.json()).error).toMatchObject({
    status: 'INVALID_ARGUMENT',
    message: 'Invalid decision',
  });
  expect(store.docs.get('groups/course-1')).toEqual(before);
});
