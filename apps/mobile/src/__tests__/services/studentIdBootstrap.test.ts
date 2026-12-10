// Exercise the enabled parsing/ownership contract independently of the release pause.
jest.mock('@campus/shared/src/puEcampusDataPolicy', () => ({
  ...jest.requireActual('@campus/shared/src/puEcampusDataPolicy'),
  isPuEcampusDataFetchEnabled: () => true,
  assertPuEcampusDataFetchEnabled: () => {},
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { secureSetItem } from '../../services/secureStorage';
import { executeSmartAction } from '../../services/aiSmartActions';
import Constants from 'expo-constants';
import { signInWithCustomToken, signOut } from 'firebase/auth';
import { getAdapter } from '../../data/apiAdapters';
import { PUAdapter } from '../../data/apiAdapters/PUAdapter';
import { captureSchoolSessionAssertion, clearPUSession, signInWithStudentId } from '../../services/studentIdAuth';
import {
  clearMockAuthSession,
  loadMockAuthSession,
  updateMockAuthRole,
  saveMockAuthSession,
} from '../../services/mockAuth';
import {
  clearPUCache,
  getAnyCachedCourses,
  getAnyCachedTCCourses,
  getAnyCachedGrades,
  seedCachedGrades,
} from '../../services/puDataCache';
import { puLogin, puFetchCourses, puFetchGrades } from '../../services/puDirectScraper';
import {
  clearTCSession,
  getTCBackendSessionId,
  setTCBackendSession,
  tcFetchProfile,
  tcLogin,
} from '../../services/tronClassClient';
import { routePostLoginData } from '../../services/postLoginDataRouter';
import { syncPostLoginContextFromCaches } from '../../services/postLoginContextFromCaches';
import type { PostLoginContext } from '../../data/postLoginTypes';
import * as postLoginContextHolder from '../../services/postLoginContextHolder';
import { getVerifiedSchoolAiScope, isVerifiedSchoolAiScopeCurrent } from '../../services/verifiedSchoolAiScope';
import { registerAccountSwitchCleanup, type NextSchoolAccount } from '../../services/accountSwitch';
import { registerProfileRefreshHandler } from '../../services/profileRefreshRequests';

const serverUid = 'pu-canonical-owner';
const mockSchoolUser = { uid: serverUid, getIdToken: jest.fn(async () => 'owner-id-token') };
const mockAuth = { currentUser: null as typeof mockSchoolUser | null };
let mockFirebaseConfigured = true;

jest.mock('../../firebase', () => ({
  getAuthInstance: () => mockAuth,
  hasUsableFirebaseConfig: () => mockFirebaseConfigured,
}));
jest.mock('firebase/auth', () => ({ signInWithCustomToken: jest.fn(), signOut: jest.fn() }));
jest.mock('../../data/apiAdapters', () => ({ getAdapter: jest.fn() }));
jest.mock('../../services/testSeedData', () => ({ seedTestData: jest.fn() }));
jest.mock('../../services/postLoginContextFromCaches', () => ({
  syncPostLoginContextFromCaches: jest.fn(async () => undefined),
}));
jest.mock('../../services/postLoginDataRouter', () => ({
  clearPostLoginCache: jest.fn(async () => undefined),
  routePostLoginData: jest.fn(async () => ({ roleInference: { inferredRole: 'student' } })),
  routePostLoginDataWithContext: jest.fn(async () => undefined),
}));
jest.mock('../../services/secureStorage', () => ({
  secureGetItem: async () => null,
  secureSetItem: jest.fn(async () => undefined),
  secureDeleteItem: async () => undefined,
  secureDeleteMany: async () => undefined,
}));
jest.mock('../../services/mockAuth', () => {
  const actual = jest.requireActual('../../services/mockAuth');
  return {
    ...actual,
    clearMockAuthSession: jest.fn(actual.clearMockAuthSession),
    saveMockAuthSession: jest.fn(actual.saveMockAuthSession),
  };
});
jest.mock('../../services/puDirectScraper', () => {
  const actual = jest.requireActual('../../services/puDirectScraper');
  return {
    ...actual,
    puLogin: jest.fn(async () => ({ success: false, error: 'native unavailable' })),
    puFetchCourses: jest.fn(),
    puFetchGrades: jest.fn(),
  };
});
jest.mock('../../services/tronClassClient', () => {
  const actual = jest.requireActual('../../services/tronClassClient');
  return {
    ...actual,
    setTCBackendSession: jest.fn(actual.setTCBackendSession),
    clearTCSession: jest.fn(actual.clearTCSession),
    tcLogin: jest.fn(async () => ({ success: false })),
    tcFetchProfile: jest.fn(async () => {
      throw new Error('unexpected profile preflight');
    }),
  };
});

const primary = 'https://legacy.functions.test';
const hosted = 'https://nuni.tw/api/fn';
const params = { studentId: 'B11234567', password: 'school-password', schoolId: 'pu' };
const course = {
  code: 'CS101',
  classOffered: '資工一',
  name: '資料庫',
  nameEn: 'Database',
  courseType: '必修',
  credits: 1.5,
  dayOfWeek: 1,
  periods: [1, 2],
  startTime: '08:10',
  endTime: '10:00',
  location: '資101',
  timePlaceRaw: '一(Mon)1,2:資101',
  teacherEmail: 'teacher@example.test',
};
const grades = [
  {
    semester: '1151',
    courseName: '資料庫',
    courseNameEn: '',
    className: '資工一',
    courseType: '必修',
    credits: 1.5,
    score: 88,
  },
];
const priorGrades = { grades: [], allSemesters: ['previous-account'], summary: {} };
const priorMock = {
  uid: 'previous-user',
  email: 'previous@example.test',
  schoolId: 'pu',
  displayName: '前一位同學',
  role: 'student' as const,
};
const loginPayload = {
  success: true,
  customToken: 'school-custom-token',
  uid: serverUid,
  studentId: '412345678',
  displayName: '測試同學',
  department: '資訊系',
  puSessionId: 'portal-session',
  tronClassSessionId: 'lms-session',
  tronClassUserId: 42,
  studentInfo: { studentId: '412345678', name: '測試同學', class: '資工一' },
  courses: null,
  grades: null,
  announcements: null,
};
const response = (status: number, payload: unknown = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
  json: async () => payload,
});
const mockFetch = jest.fn();
const originalFetch = globalThis.fetch;
let adapter: PUAdapter;

function route(url: string, options: RequestInit) {
  if (!url.startsWith(hosted)) return response(404);
  if (url.endsWith('/signInPuStudentId')) return response(200, loginPayload);
  const data = JSON.parse(String(options.body)).data;
  if (url.endsWith('/getMyAcademicRecords')) {
    return response(200, {
      result: {
        success: true,
        ownerUid: serverUid,
        schoolId: 'pu',
        source: 'pu-campus',
        dataType: data.dataType,
        result:
          data.dataType === 'courses'
            ? {
                success: true,
                courses: [course],
                studentInfo: { class: '資工一' },
                semester: '1151',
                totalCredits: 1.5,
              }
            : { success: true, grades, allSemesters: ['1151'], summary: {} },
      },
    });
  }
  if (url.endsWith('/getMyTronClassCourses')) {
    return response(200, {
      result: {
        success: true,
        ownerUid: serverUid,
        schoolId: 'pu',
        source: 'pu-tronclass',
        fetchedAt: '2026-10-27T00:00:00Z',
        status: data.status,
        courses: [
          {
            id: 72,
            name: '資料庫課程平台',
            code: 'CS101',
            teachers: ['王老師'],
            semester: '115-1',
            status: 'ongoing',
          },
        ],
      },
    });
  }
  throw new Error(`Unexpected hosted endpoint: ${url}`);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  Object.assign(Constants.expoConfig!, {
    extra: {
      appEnv: 'development',
      allowLocalMockAuth: false,
      firebase: { projectId: 'campus-one-tw' },
      cloudFunctionBaseUrl: primary,
      tronClassDataEnabled: true,
      release: { releasedSchoolIds: ['pu'], features: { enabled: true, sso: true } },
    },
  });
  mockFirebaseConfigured = true;
  mockAuth.currentUser = null;
  clearPUSession();
  await clearTCSession();
  await clearPUCache();
  await AsyncStorage.clear();
  await saveMockAuthSession(priorMock);
  await seedCachedGrades(priorGrades);
  jest.clearAllMocks();
  adapter = new PUAdapter();
  jest.mocked(getAdapter).mockReset().mockResolvedValue(adapter);
  jest
    .mocked(signInWithCustomToken)
    .mockReset()
    .mockImplementation(async () => {
      mockAuth.currentUser = mockSchoolUser;
      return { user: mockSchoolUser } as Awaited<ReturnType<typeof signInWithCustomToken>>;
    });
  jest
    .mocked(signOut)
    .mockReset()
    .mockImplementation(async () => {
      mockAuth.currentUser = null;
    });
  mockFetch
    .mockReset()
    .mockImplementation(async (url: string, options: RequestInit) => route(url, options));
  globalThis.fetch = mockFetch;
});

afterEach(() => {
  jest.useRealTimers();
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

test('real school login exchanges the hosted token, uses its actual UID and immediately reads owned course/grade/LMS data', async () => {
  const result = await signInWithStudentId(params);
  expect(mockFetch).toHaveBeenNthCalledWith(
    1,
    `${primary}/signInPuStudentId`,
    expect.objectContaining({ body: JSON.stringify(params) }),
  );
  expect(mockFetch).toHaveBeenNthCalledWith(
    2,
    `${hosted}/signInPuStudentId`,
    expect.objectContaining({ body: JSON.stringify(params) }),
  );
  expect(signInWithCustomToken).toHaveBeenCalledWith(mockAuth, 'school-custom-token');
  expect(result.uid).toBe(serverUid);
  expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
  expect(await AsyncStorage.getItem('@pu_tc_cred_fb')).toBeNull();
  expect(await AsyncStorage.getItem('@pu_cache:tc_credentials')).toBeNull();
  expect(await loadMockAuthSession()).toBeNull();
  expect(saveMockAuthSession).not.toHaveBeenCalled();
  expect(result.syncSummary?.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        key: 'timetable',
        state: 'received',
        detail: '已讀取 1 筆上課紀錄',
      }),
      expect.objectContaining({ key: 'grades', state: 'received', detail: '已讀取 1 筆成績' }),
      expect.objectContaining({ key: 'learning', state: 'received', detail: expect.stringContaining('已取得 1 門課程') }),
    ]),
  );
  expect((await getAnyCachedCourses())?.courses[0].credits).toBe(1.5);
  expect((await getAnyCachedGrades())?.grades).toEqual(grades);
  expect(syncPostLoginContextFromCaches).toHaveBeenCalledWith(
    expect.objectContaining({ uid: serverUid, assertVerifiedSession: expect.any(Function) }),
  );
  expect(routePostLoginData).toHaveBeenCalledWith('student', 'course-list', expect.objectContaining({ uid: serverUid, assertCurrent: expect.any(Function) }));
  expect(puLogin).not.toHaveBeenCalled();
  expect(puFetchCourses).not.toHaveBeenCalled();
  expect(puFetchGrades).not.toHaveBeenCalled();
  expect(tcLogin).not.toHaveBeenCalled();
  expect(tcFetchProfile).not.toHaveBeenCalled();
  expect(mockFetch.mock.calls.some(([url]) => String(url).includes('puFetchCampusData'))).toBe(
    false,
  );
  for (const [url, options] of mockFetch.mock.calls.filter(([url]) =>
    String(url).includes('getMyAcademicRecords'),
  )) {
    expect(options.headers.Authorization).toBe('Bearer owner-id-token');
    expect(JSON.parse(options.body)).toEqual({
      data: { dataType: expect.stringMatching(/^(courses|grades)$/) },
    });
    expect(options.body).not.toMatch(/portal-session|password|studentId/);
    expect(url).toMatch(/getMyAcademicRecords$/);
  }
  mockFetch.mockClear();
  expect(await adapter.listCourses(serverUid)).toHaveLength(1);
  expect(await adapter.listGrades(serverUid)).toEqual([
    expect.objectContaining({ userId: serverUid, gradeSource: 'school-official', credits: 1.5 }),
  ]);
  expect(mockFetch.mock.calls.every(([url]) => String(url).endsWith('/getMyAcademicRecords'))).toBe(
    true,
  );
});

test.each([400, 401, 403, 429, 503])(
  'hosted HTTP %i is terminal and preserves the previous local session',
  async (status) => {
    mockFetch.mockImplementation(async (url: string) =>
      response(url.startsWith(hosted) ? status : 404, { error: '尚未開放' }),
    );
    await expect(signInWithStudentId(params)).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(signInWithCustomToken).not.toHaveBeenCalled();
    expect(puLogin).not.toHaveBeenCalled();
    expect(tcLogin).not.toHaveBeenCalled();
    expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
    expect(clearTCSession).not.toHaveBeenCalled();
    expect(await loadMockAuthSession()).toEqual(expect.objectContaining({ uid: 'previous-user' }));
    expect(await getAnyCachedGrades()).toEqual(priorGrades);
  },
);

test.each([401, 403, 429, 503])(
  'primary HTTP %i cannot send credentials to another login route',
  async (status) => {
    mockFetch.mockResolvedValue(response(status, { error: '服務暫時無法使用' }));
    await expect(signInWithStudentId(params)).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(signInWithCustomToken).not.toHaveBeenCalled();
    expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
    expect(puLogin).not.toHaveBeenCalled();
  },
);

test.each([undefined, ''])(
  'a successful response without a real token (%s) cannot bootstrap or become mock login',
  async (customToken) => {
    mockFetch.mockImplementation(async (url: string) =>
      response(url.startsWith(hosted) ? 200 : 404, { ...loginPayload, customToken }),
    );
    await expect(signInWithStudentId(params)).rejects.toThrow('身分驗證');
    expect(signInWithCustomToken).not.toHaveBeenCalled();
    expect(clearMockAuthSession).not.toHaveBeenCalled();
    expect(saveMockAuthSession).not.toHaveBeenCalled();
    expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
    expect(clearTCSession).not.toHaveBeenCalled();
    expect(await getAnyCachedGrades()).toEqual(priorGrades);
  },
);

test.each([
  { firebase: { projectId: 'different-project' } },
  { firebase: { projectId: 'demo-campus' } },
  { useCloudFunctionEmulator: true },
  { allowLocalMockAuth: true },
])(
  'incompatible or local configuration cannot fall back to hosted school credentials: %j',
  async (extra) => {
    Object.assign(Constants.expoConfig!.extra!, extra);
    mockFetch.mockResolvedValue(response(404));
    await expect(signInWithStudentId(params)).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).not.toBe(`${hosted}/signInPuStudentId`);
    expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
  },
);

test.each([undefined, '', '   '])(
  'missing or blank Firebase project (%j) cannot forward school credentials to production',
  async (projectId) => {
    const originalProjectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    delete process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    try {
      Object.assign(Constants.expoConfig!.extra!, {
        firebase: projectId === undefined ? {} : { projectId },
      });
      mockFetch.mockResolvedValue(response(404));
      await expect(signInWithStudentId(params)).rejects.toThrow();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toBe(`${primary}/signInPuStudentId`);
      expect(signInWithCustomToken).not.toHaveBeenCalled();
      expect(puLogin).not.toHaveBeenCalled();
      expect(tcLogin).not.toHaveBeenCalled();
      expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
      expect(await loadMockAuthSession()).toEqual(expect.objectContaining({ uid: 'previous-user' }));
      expect(await getAnyCachedGrades()).toEqual(priorGrades);
    } finally {
      if (originalProjectId === undefined) delete process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
      else process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID = originalProjectId;
    }
  },
);

test('token exchange failure preserves previous data and cannot trigger native login', async () => {
  jest.mocked(signInWithCustomToken).mockRejectedValue(new Error('auth/custom-token-mismatch'));
  await expect(signInWithStudentId(params)).rejects.toThrow('custom-token-mismatch');
  expect(clearMockAuthSession).not.toHaveBeenCalled();
  expect(setTCBackendSession).not.toHaveBeenCalled();
  expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
  expect(clearTCSession).not.toHaveBeenCalled();
  expect(puLogin).not.toHaveBeenCalled();
  expect(await getAnyCachedGrades()).toEqual(priorGrades);
});

test('an aborted backend wait cannot store credentials or send a late hosted request', async () => {
  jest.useFakeTimers();
  const reached = deferred<void>();
  const reply = deferred<ReturnType<typeof response>>();
  mockFetch.mockImplementation(async () => {
    reached.resolve();
    return reply.promise;
  });
  try {
    const pending = signInWithStudentId(params);
    const checked = expect(pending).rejects.toThrow();
    await reached.promise;
    jest.advanceTimersByTime(80_000);
    await checked;
    reply.resolve(response(404));
    await Promise.resolve();
    await Promise.resolve();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(signInWithCustomToken).not.toHaveBeenCalled();
    expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
    expect(clearTCSession).not.toHaveBeenCalled();
    expect(await getAnyCachedGrades()).toEqual(priorGrades);
  } finally {
    jest.useRealTimers();
  }
});

test.each([false, true])(
  'UID mismatch clears only the mismatched current login (newer user: %s)',
  async (newerUser) => {
    const wrong = { ...mockSchoolUser, uid: 'wrong-owner' };
    const newer = { ...mockSchoolUser, uid: 'newer-owner' };
    jest.mocked(signInWithCustomToken).mockImplementation(async () => {
      mockAuth.currentUser = newerUser ? newer : wrong;
      return { user: wrong } as Awaited<ReturnType<typeof signInWithCustomToken>>;
    });
    await expect(signInWithStudentId(params)).rejects.toThrow('身分不一致');
    expect(signOut).toHaveBeenCalledTimes(newerUser ? 0 : 1);
    expect(mockAuth.currentUser).toBe(newerUser ? newer : null);
    expect(clearMockAuthSession).not.toHaveBeenCalled();
    expect(setTCBackendSession).not.toHaveBeenCalled();
    expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
    expect(clearTCSession).not.toHaveBeenCalled();
    expect(await getAnyCachedGrades()).toEqual(priorGrades);
  },
);

test('a newer Firebase user while hosted login is pending blocks the late token exchange', async () => {
  const reached = deferred<void>();
  const reply = deferred<ReturnType<typeof response>>();
  mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
    if (url === `${hosted}/signInPuStudentId`) {
      reached.resolve();
      return reply.promise;
    }
    return route(url, options);
  });
  const pending = signInWithStudentId(params);
  const checked = expect(pending).rejects.toThrow('帳號已變更');
  await reached.promise;
  mockAuth.currentUser = { ...mockSchoolUser, uid: 'newer-owner' };
  reply.resolve(response(200, loginPayload));
  await checked;
  expect(signInWithCustomToken).not.toHaveBeenCalled();
  expect(clearMockAuthSession).not.toHaveBeenCalled();
  expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
  expect(clearTCSession).not.toHaveBeenCalled();
  expect(await getAnyCachedGrades()).toEqual(priorGrades);
});

test('logout during token exchange cannot be undone by a late credential', async () => {
  const reached = deferred<void>();
  const token = deferred<void>();
  jest.mocked(signInWithCustomToken).mockImplementation(async () => {
    reached.resolve();
    await token.promise;
    mockAuth.currentUser = mockSchoolUser;
    return { user: mockSchoolUser } as Awaited<ReturnType<typeof signInWithCustomToken>>;
  });
  const pending = signInWithStudentId(params);
  const checked = expect(pending).rejects.toThrow('登入已取消');
  await reached.promise;
  clearPUSession();
  token.resolve();
  await checked;
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(mockAuth.currentUser).toBeNull();
  expect(clearMockAuthSession).not.toHaveBeenCalled();
  expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
  expect(await getAnyCachedGrades()).toEqual(priorGrades);
});

test('an account switch while adapter loading is pending cannot seed or publish the old bootstrap', async () => {
  const reached = deferred<void>();
  const ready = deferred<PUAdapter>();
  jest.mocked(getAdapter).mockImplementation(async () => {
    reached.resolve();
    return ready.promise;
  });
  const pending = signInWithStudentId(params);
  const checked = expect(pending).rejects.toThrow('帳號已變更');
  await reached.promise;
  mockAuth.currentUser = { ...mockSchoolUser, uid: 'newer-owner' };
  ready.resolve(adapter);
  await checked;
  expect(setTCBackendSession).not.toHaveBeenCalled();
  expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(syncPostLoginContextFromCaches).not.toHaveBeenCalled();
  expect(await getAnyCachedGrades()).toEqual(priorGrades);
});

test('hosted login without an LMS session completes only school data and does not resend the password', async () => {
  mockFetch.mockImplementation(async (url: string, options: RequestInit) =>
    url === `${hosted}/signInPuStudentId`
      ? response(200, { ...loginPayload, tronClassSessionId: null })
      : route(url, options),
  );
  const result = await signInWithStudentId(params);
  expect(result.syncSummary?.items.find((item) => item.key === 'learning')?.state).toBe(
    'unavailable',
  );
  expect(result.syncSummary?.items.find((item) => item.key === 'grades')?.state).toBe('received');
  expect(tcLogin).not.toHaveBeenCalled();
  expect(tcFetchProfile).not.toHaveBeenCalled();
  expect(mockFetch.mock.calls.some(([url]) => /TronClass/.test(String(url)))).toBe(false);
});

test('cloud sign-in with a verified LMS session fetches the course list without detailed requests', async () => {
  mockFetch.mockResolvedValueOnce(response(200, loginPayload));
  const result = await signInWithStudentId(params);
  expect(result.syncSummary?.items.find((item) => item.key === 'learning')?.state).toBe('received');
  const lmsRequests = mockFetch.mock.calls.filter(([url]) => /TronClass/i.test(String(url)));
  expect(lmsRequests.map(([url]) => url)).toEqual([
    `${primary}/puFetchTronClassData`, `${hosted}/getMyTronClassCourses`,
  ]);
  expect(JSON.parse(lmsRequests[0][1].body).dataType).toBe('courses');
  expect(tcFetchProfile).not.toHaveBeenCalled();
  expect(routePostLoginData).toHaveBeenCalledWith('student', 'course-list', expect.objectContaining({ uid: serverUid, assertCurrent: expect.any(Function) }));
});

test.each(['cloud', 'native'] as const)(
  '%s login with only campus proof cannot read the previous LMS session or its courses',
  async (source) => {
    await setTCBackendSession('previous-lms-session', 81);
    if (source === 'cloud') {
      mockFetch.mockResolvedValueOnce(response(200, { ...loginPayload, tronClassSessionId: null }));
    } else {
      mockFetch.mockRejectedValueOnce(new Error('campus login temporarily offline'));
      jest.mocked(puLogin).mockResolvedValueOnce({
        success: true, session: { loggedIn: true, studentName: '測試同學' },
      });
    }
    const result = await signInWithStudentId(params);
    expect(result.syncSummary?.items.find((item) => item.key === 'learning')?.state).toBe('unavailable');
    expect(tcLogin).toHaveBeenCalledTimes(1);
    expect(tcFetchProfile).not.toHaveBeenCalled();
    expect(mockFetch.mock.calls.some(([url]) => /TronClass/i.test(String(url)))).toBe(false);
    expect(routePostLoginData).toHaveBeenCalledWith('student', 'none', expect.objectContaining({ assertCurrent: expect.any(Function) }));
    expect(await getAnyCachedTCCourses()).toBeNull();
    expect(await getTCBackendSessionId()).toBeNull();
  },
);

test('an owned-source failure stays unavailable while the other school source remains usable', async () => {
  mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
    if (
      url === `${hosted}/getMyAcademicRecords` &&
      JSON.parse(String(options.body)).data.dataType === 'grades'
    )
      return response(403);
    if (url === `${hosted}/getMyTronClassCourses`) return response(403);
    return route(url, options);
  });
  const result = await signInWithStudentId(params);
  expect(result.syncSummary?.items.find((item) => item.key === 'timetable')?.state).toBe(
    'received',
  );
  expect(result.syncSummary?.items.find((item) => item.key === 'grades')?.state).toBe(
    'unavailable',
  );
  expect(result.syncSummary?.items.find((item) => item.key === 'learning')?.state).toBe(
    'unavailable',
  );
  expect(await getAnyCachedGrades()).toBeNull();
  await expect(adapter.listCourseSpaces(serverUid)).rejects.toThrow();
  expect(tcLogin).not.toHaveBeenCalled();
});

test('disabled LMS bootstrap never requests a course platform endpoint', async () => {
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: false });
  const result = await signInWithStudentId(params);
  expect(result.syncSummary?.items.find((item) => item.key === 'learning')?.state).toBe('disabled');
  expect(mockFetch.mock.calls.some(([url]) => /TronClass/.test(String(url)))).toBe(false);
  expect(secureSetItem).not.toHaveBeenCalledWith('@pu_tc_cred', expect.anything());
});

test.each(['expired', 'loggedOut', 'cleared', 'user', 'localMock', 'uid', 'schoolId', 'missingExpiry', 'infiniteExpiry'] as const)(
  'successful login rejects AI cache access after session becomes %s', async (changed) => {
    const context: PostLoginContext = {
      uid: serverUid, schoolId: 'pu', origin: 'verified-school-login',
      roles: {
        primaryRole: 'student', subRoles: [], source: 'firestore',
        flags: { isStudent: true, isTeacher: false, isDeptAdmin: false, isAdmin: false },
      },
      latestAnnouncements: [], partialErrors: [], builtAt: new Date().toISOString(),
    };
    const memory = jest.spyOn(postLoginContextHolder, 'getInMemoryPostLoginContext').mockReturnValue(context);
    jest.mocked(syncPostLoginContextFromCaches).mockResolvedValueOnce(context);
    try {
      const identity = { userId: serverUid, schoolId: 'pu' };
      expect(getVerifiedSchoolAiScope(identity)).toBeNull();
      const result = await signInWithStudentId(params);
      const scope = getVerifiedSchoolAiScope(identity);
      expect(scope?.context).toBe(context);

      memory.mockReturnValue(null);
      expect(getVerifiedSchoolAiScope(identity)).toBeNull();
      memory.mockReturnValue(JSON.parse(JSON.stringify(context)));
      expect(getVerifiedSchoolAiScope(identity)).toBe(scope);

      expect(captureSchoolSessionAssertion({ uid: serverUid, schoolId: 'pu' })).not.toThrow();
      if (changed === 'expired') {
        jest.useFakeTimers();
        jest.setSystemTime(result.session.expiresAt!);
      }
      if (changed === 'loggedOut') result.session.loggedIn = false;
      if (changed === 'cleared') clearPUSession();
      if (changed === 'user') mockAuth.currentUser = { ...mockSchoolUser };
      if (changed === 'localMock') result.session.localMock = true;
      if (changed === 'uid') result.session.backendOwnerUid = 'other-owner';
      if (changed === 'schoolId') result.session.schoolId = 'nthu';
      if (changed === 'missingExpiry') result.session.expiresAt = undefined;
      if (changed === 'infiniteExpiry') result.session.expiresAt = Infinity;
      expect(isVerifiedSchoolAiScopeCurrent(scope!)).toBe(false);
      expect(getVerifiedSchoolAiScope(identity)).toBeNull();
      expect(scope!.assertCurrent).toThrow();
      await expect(executeSmartAction('query_grades', identity)).resolves.toEqual(
        expect.objectContaining({ success: false, title: '學校資料尚未就緒' }),
      );
    } finally {
      memory.mockRestore();
    }
  },
);


test('a missing school session is rejected and logout invalidates its assertion', () => {
  const assertCurrent = captureSchoolSessionAssertion({ uid: serverUid, schoolId: 'pu' });
  expect(assertCurrent).toThrow('學校 session 無效或已過期');
  clearPUSession();
  expect(assertCurrent).toThrow('學校登入已變更');
});

test('a restored school session assertion cannot survive a new login round for the same owner', async () => {
  const assertCurrent = captureSchoolSessionAssertion({ uid: serverUid, schoolId: 'pu' });
  await signInWithStudentId(params);
  expect(assertCurrent).toThrow('學校登入已變更');
});


test('successful login sets a conservative expiry using the backend 30-day TTL for login and restoration', async () => {
  const startedAt = Date.now();
  const result = await signInWithStudentId(params);
  expect(result.session.expiresAt).toBeGreaterThanOrEqual(startedAt + 30 * 24 * 60 * 60 * 1000);
  expect(result.session.expiresAt).toBeLessThanOrEqual(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const assertCurrent = captureSchoolSessionAssertion({ uid: serverUid, schoolId: 'pu' });
  expect(assertCurrent).not.toThrow();
  jest.useFakeTimers();
  jest.setSystemTime(result.session.expiresAt!);
  expect(assertCurrent).toThrow('學校 session 無效或已過期');
});


test('an older inferred mock role cannot replace a different account signing in during the write', async () => {
  const entered = deferred<void>();
  const release = deferred<void>();
  const original = AsyncStorage.setItem.bind(AsyncStorage);
  const delayed = jest.spyOn(AsyncStorage, 'setItem').mockImplementationOnce(async (key, value) => {
    entered.resolve();
    await release.promise;
    return original(key, value);
  });
  let current = true;
  try {
    const old = expect(updateMockAuthRole(priorMock.uid, 'pu', 'teacher', () => {
      if (!current) throw new Error('changed owner');
    })).rejects.toThrow('changed owner');
    await entered.promise;
    current = false;
    const next = { ...priorMock, uid: 'new-owner' };
    const replacement = saveMockAuthSession(next);
    release.resolve();
    await Promise.all([old, replacement]);
    expect(await loadMockAuthSession()).toMatchObject({ uid: 'new-owner', role: 'student' });
  } finally {
    release.resolve();
    delayed.mockRestore();
  }
});

describe('signing in as another account', () => {
  const previousFirebaseUser = { ...mockSchoolUser, uid: 'previous-firebase-owner' };
  const unregister: Array<() => void> = [];
  afterEach(() => {
    unregister.splice(0).forEach((done) => done());
  });

  test('signs the previous account out before exchanging the new identity, then refreshes the profile last', async () => {
    const order: string[] = [];
    mockAuth.currentUser = previousFirebaseUser;
    const cleanup = jest.fn(async (_next: NextSchoolAccount) => {
      order.push('cleanup');
      // AuthProvider 的登出流程：解除推播 token、清快取、Firebase signOut。
      mockAuth.currentUser = null;
      return true;
    });
    const refresh = jest.fn(async () => {
      order.push('refresh');
    });
    unregister.push(registerAccountSwitchCleanup(cleanup), registerProfileRefreshHandler(refresh));
    jest.mocked(signInWithCustomToken).mockImplementation(async () => {
      order.push('exchange');
      mockAuth.currentUser = mockSchoolUser;
      return { user: mockSchoolUser } as Awaited<ReturnType<typeof signInWithCustomToken>>;
    });
    jest.mocked(routePostLoginData).mockImplementation(async () => {
      order.push('route');
      return { roleInference: { inferredRole: 'student' } } as Awaited<ReturnType<typeof routePostLoginData>>;
    });

    const result = await signInWithStudentId(params);

    expect(result.uid).toBe(serverUid);
    expect(cleanup).toHaveBeenCalledWith({ uid: serverUid });
    expect(order[0]).toBe('cleanup');
    expect(order.indexOf('exchange')).toBeGreaterThan(order.indexOf('cleanup'));
    expect(order.indexOf('route')).toBeGreaterThan(order.indexOf('exchange'));
    expect(order[order.length - 1]).toBe('refresh');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('a cleanup that cannot finish keeps the previous account and never exchanges the identity', async () => {
    mockAuth.currentUser = previousFirebaseUser;
    const blocked = Object.assign(new Error('pending offline data'), { code: 'account_switch_pending_offline_data' });
    const refresh = jest.fn(async () => undefined);
    unregister.push(
      registerAccountSwitchCleanup(async () => {
        throw blocked;
      }),
      registerProfileRefreshHandler(refresh),
    );
    await expect(signInWithStudentId(params)).rejects.toBe(blocked);
    expect(signInWithCustomToken).not.toHaveBeenCalled();
    expect(mockAuth.currentUser).toBe(previousFirebaseUser);
    expect(refresh).not.toHaveBeenCalled();
  });

  test('the sign-out cleanup does not cancel the login that requested it', async () => {
    mockAuth.currentUser = previousFirebaseUser;
    unregister.push(
      registerAccountSwitchCleanup(async () => {
        // handleSignOut 會呼叫 clearPUSession；不能因此取消正在進行的這次登入。
        clearPUSession();
        mockAuth.currentUser = null;
        return true;
      }),
    );
    const result = await signInWithStudentId(params);
    expect(result.uid).toBe(serverUid);
    expect(signInWithCustomToken).toHaveBeenCalledTimes(1);
    expect(mockAuth.currentUser).toBe(mockSchoolUser);
  });

  test('an account that appears during the cleanup still blocks the exchange', async () => {
    mockAuth.currentUser = previousFirebaseUser;
    unregister.push(
      registerAccountSwitchCleanup(async () => {
        mockAuth.currentUser = { ...mockSchoolUser, uid: 'someone-else' };
        return true;
      }),
    );
    await expect(signInWithStudentId(params)).rejects.toThrow('帳號已變更');
    expect(signInWithCustomToken).not.toHaveBeenCalled();
  });

  test('a logout after the cleanup finished still cancels the login', async () => {
    mockAuth.currentUser = previousFirebaseUser;
    unregister.push(
      registerAccountSwitchCleanup(async () => {
        clearPUSession();
        mockAuth.currentUser = null;
        return true;
      }),
    );
    const reached = deferred<void>();
    const token = deferred<void>();
    jest.mocked(signInWithCustomToken).mockImplementation(async () => {
      reached.resolve();
      await token.promise;
      mockAuth.currentUser = mockSchoolUser;
      return { user: mockSchoolUser } as Awaited<ReturnType<typeof signInWithCustomToken>>;
    });
    const pending = signInWithStudentId(params);
    const checked = expect(pending).rejects.toThrow('登入已取消');
    await reached.promise;
    // 換帳號清理結束後，使用者按下登出：仍要取消這次登入。
    clearPUSession();
    token.resolve();
    await checked;
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(mockAuth.currentUser).toBeNull();
  });

  test('a native fallback login cleans up the previous account and logs in again from a clean state', async () => {
    mockFetch.mockRejectedValueOnce(new Error('campus login temporarily offline'));
    const nativeLogin = { success: true, session: { loggedIn: true, studentName: '測試同學' } };
    jest.mocked(puLogin).mockResolvedValueOnce(nativeLogin).mockResolvedValueOnce(nativeLogin);
    const cleanup = jest
      .fn<Promise<boolean>, [NextSchoolAccount]>()
      .mockImplementationOnce(async () => {
        await clearMockAuthSession();
        return true;
      })
      .mockResolvedValue(false);
    const refresh = jest.fn(async () => undefined);
    unregister.push(registerAccountSwitchCleanup(cleanup), registerProfileRefreshHandler(refresh));
    const result = await signInWithStudentId(params);
    expect(cleanup).toHaveBeenNthCalledWith(1, { loginAccount: params.studentId });
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(puLogin).toHaveBeenCalledTimes(2);
    expect(result.uid).toBe(`pu-${params.studentId.toLowerCase()}`);
    expect(saveMockAuthSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ uid: result.uid, loginAccount: params.studentId }),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('the profile is refreshed even when no account is signed in yet', async () => {
    const refresh = jest.fn(async () => undefined);
    unregister.push(registerProfileRefreshHandler(refresh));
    await signInWithStudentId(params);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
