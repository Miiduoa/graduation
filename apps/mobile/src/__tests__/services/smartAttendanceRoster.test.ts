/** @jest-environment node */
import { loadMockAuthSession } from '../../services/mockAuth';
import {
  getCourseStudents,
  readCourseStudents,
  ROSTER_SESSION_REQUIRED,
} from '../../services/smartAttendanceEngine';
import { hasTCSession, tcFetchCourseMembers } from '../../services/tronClassClient';

jest.mock('../../services/release', () => ({
  getReleaseConfig: jest.fn(() => ({ appEnv: 'development' })),
}));
jest.mock('../../firebase', () => ({ isFirebaseMockMode: jest.fn(() => true), getDb: jest.fn() }));
jest.mock('../../services/tronClassClient', () => ({
  hasTCSession: jest.fn(),
  tcFetchCourseMembers: jest.fn(),
}));
jest.mock('../../services/puDataCache', () => ({}));
jest.mock('../../services/mockAuth', () => ({ loadMockAuthSession: jest.fn() }));
jest.mock('../../services/testSeedData', () => ({
  isTestAccount: (uid: string) => uid.startsWith('test-'),
  // 和實際的種子名冊一樣：第一位是測試帳號自己，其餘的編號看不出是測試資料。
  getTestClassRoster: () => [
    { uid: 'test-student-001', displayName: '測試學生' },
    { uid: 'mock-student-2', displayName: '王小明' },
  ],
}));

const members = [
  { id: 48213, name: '林同學', role: 'student', avatar_url: 'https://example.test/a.png' },
  { id: 48214, name: '陳同學', role: 'student' },
  { id: 9001, name: '王老師', role: 'teacher' },
  { id: 9002, name: '張助教', role: 'ta' },
];
const students = [
  { id: '48213', name: '林同學', avatarUrl: 'https://example.test/a.png' },
  { id: '48214', name: '陳同學', avatarUrl: null },
];
const seedRoster = [
  { id: 'test-student-001', name: '測試學生', avatarUrl: null },
  { id: 'mock-student-2', name: '王小明', avatarUrl: null },
];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.mocked(hasTCSession).mockResolvedValue(true);
  jest.mocked(tcFetchCourseMembers).mockResolvedValue(members as never);
  jest.mocked(loadMockAuthSession).mockResolvedValue(null as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('readCourseStudents：讀不到名冊時往外拋', () => {
  test('只回傳名冊上的學生，老師與助教不算', async () => {
    await expect(readCourseStudents(7)).resolves.toEqual(students);
    expect(tcFetchCourseMembers).toHaveBeenCalledWith(7);
  });

  test('名冊讀取失敗時把錯誤交給呼叫端，不當成名冊上沒有人', async () => {
    const failure = new Error('session expired');
    jest.mocked(tcFetchCourseMembers).mockRejectedValue(failure);
    await expect(readCourseStudents(7)).rejects.toBe(failure);
  });

  test('有連線但讀取失敗時，不拿測試帳號的共用名冊頂替', async () => {
    jest.mocked(loadMockAuthSession).mockResolvedValue({ uid: 'test-student-001' } as never);
    jest.mocked(tcFetchCourseMembers).mockRejectedValue(new Error('session expired'));
    await expect(readCourseStudents(7)).rejects.toThrow('session expired');
  });

  test('沒有玩課雲連線時，測試帳號回傳共用名冊', async () => {
    jest.mocked(hasTCSession).mockResolvedValue(false);
    jest.mocked(loadMockAuthSession).mockResolvedValue({ uid: 'test-student-001' } as never);
    await expect(readCourseStudents(7)).resolves.toEqual(seedRoster);
    expect(tcFetchCourseMembers).not.toHaveBeenCalled();
  });

  test('沒有玩課雲連線的一般帳號讀不到名冊：往外拋並標明原因，不回傳空清單', async () => {
    jest.mocked(hasTCSession).mockResolvedValue(false);
    jest.mocked(loadMockAuthSession).mockResolvedValue({ uid: 'pu-alice' } as never);
    await expect(readCourseStudents(7)).rejects.toMatchObject({ code: ROSTER_SESSION_REQUIRED });
    expect(tcFetchCourseMembers).not.toHaveBeenCalled();
  });

  test('沒有登入任何帳號、也沒有玩課雲連線時一樣往外拋', async () => {
    jest.mocked(hasTCSession).mockResolvedValue(false);
    await expect(readCourseStudents(7)).rejects.toMatchObject({ code: ROSTER_SESSION_REQUIRED });
  });
});

describe('getCourseStudents：點名用的名冊讀取維持原本的行為', () => {
  test('讀得到時回傳名冊上的學生', async () => {
    await expect(getCourseStudents(7)).resolves.toEqual(students);
  });

  test('讀取失敗時回傳空清單，不往外拋', async () => {
    jest.mocked(tcFetchCourseMembers).mockRejectedValue(new Error('session expired'));
    await expect(getCourseStudents(7)).resolves.toEqual([]);
  });

  test('讀取失敗的測試帳號改用共用名冊', async () => {
    jest.mocked(tcFetchCourseMembers).mockRejectedValue(new Error('session expired'));
    jest.mocked(loadMockAuthSession).mockResolvedValue({ uid: 'test-student-001' } as never);
    await expect(getCourseStudents(7)).resolves.toEqual(seedRoster);
  });
});
