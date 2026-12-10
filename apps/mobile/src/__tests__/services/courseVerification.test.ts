import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  courseVerificationErrorMessage,
  decideCourseVerification,
  listCourseVerifications,
} from '../../services/courseVerification';

const mockGetIdToken = jest.fn(async () => 'course-id-token');
let mockCurrentUser: { uid: string; getIdToken: typeof mockGetIdToken } | null = {
  uid: 'admin-a',
  getIdToken: mockGetIdToken,
};
let mockMode = false;

jest.mock('../../firebase', () => ({
  getAuthInstance: () => ({ currentUser: mockCurrentUser }),
  isFirebaseMockMode: () => mockMode,
}));

const originalFetch = globalThis.fetch;

beforeEach(() => {
  mockMode = false;
  mockCurrentUser = { uid: 'admin-a', getIdToken: mockGetIdToken };
  mockGetIdToken.mockReset().mockResolvedValue('course-id-token');
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ result: { courses: [], truncated: false } }),
  }) as jest.Mock;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

test('lists course verifications through the nuni-web hosted route', async () => {
  jest.mocked(globalThis.fetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({
      result: { courses: [{ id: 'course-1', name: '資料庫系統' }], truncated: false },
    }),
  } as Response);
  await expect(listCourseVerifications('pu')).resolves.toEqual({
    courses: [{ id: 'course-1', name: '資料庫系統' }],
    truncated: false,
  });
  expect(globalThis.fetch).toHaveBeenCalledWith(
    'https://nuni.tw/api/fn/listCourseVerifications',
    expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer course-id-token' },
      body: JSON.stringify({ data: { schoolId: 'pu' } }),
    }),
  );
});

test('decides course verification through the nuni-web hosted route', async () => {
  jest.mocked(globalThis.fetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({
      result: { success: true, groupId: 'course-1', status: 'verified_teacher', alreadyDecided: false },
    }),
  } as Response);
  await expect(
    decideCourseVerification({
      schoolId: 'pu',
      groupId: 'course-1',
      decision: 'approve',
      expectedStatus: 'unverified',
    }),
  ).resolves.toEqual({
    success: true,
    groupId: 'course-1',
    status: 'verified_teacher',
    alreadyDecided: false,
  });
  expect(globalThis.fetch).toHaveBeenCalledWith(
    'https://nuni.tw/api/fn/decideCourseVerification',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        data: {
          schoolId: 'pu',
          groupId: 'course-1',
          decision: 'approve',
          expectedStatus: 'unverified',
        },
      }),
    }),
  );
});

test('maps hosted callable errors including details.reason', async () => {
  jest.mocked(globalThis.fetch).mockResolvedValueOnce({
    ok: false,
    status: 403,
    json: async () => ({
      error: {
        status: 'PERMISSION_DENIED',
        message: '只有本校管理員可以處理課程認證。',
        details: { reason: 'not-school-admin' },
      },
    }),
  } as Response);
  await expect(listCourseVerifications('pu')).rejects.toMatchObject({
    code: 'functions/permission-denied',
    details: { reason: 'not-school-admin' },
  });
});

test('a list failure with not-found is not the single-course missing-course copy', () => {
  expect(courseVerificationErrorMessage({ code: 'functions/not-found' })).toBe(
    '課程認證暫時無法處理，請稍後再試。',
  );
  expect(courseVerificationErrorMessage({ code: 'functions/not-found' })).not.toMatch(/找不到這門課/);
  expect(
    courseVerificationErrorMessage({
      code: 'functions/not-found',
      details: { reason: 'course-not-found' },
    }),
  ).toMatch(/找不到這門課/);
});

test('skips the hosted route in mock mode', async () => {
  mockMode = true;
  await expect(listCourseVerifications('pu')).rejects.toMatchObject({ code: 'functions/unavailable' });
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test('does not import httpsCallable or a Functions host', () => {
  const source = readFileSync(path.resolve(__dirname, '../../services/courseVerification.ts'), 'utf8');
  expect(source).not.toMatch(/httpsCallable/);
  expect(source).not.toMatch(/getCloudFunctionUrl/);
  expect(source).not.toMatch(/getFunctionsInstance/);
  expect(source).toMatch(/listCourseVerifications/);
  expect(source).toMatch(/decideCourseVerification/);
});
