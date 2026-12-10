import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCachedClassmates, getCachedCourseRelations } from '../../services/postLoginDataRouter';
import { getAnyCachedCourses, getAnyCachedTCCourses } from '../../services/puDataCache';
import { clearUserScopedStorage, getScopedStorageKey } from '../../services/scopedStorage';
import { readCourseStudents, ROSTER_SESSION_REQUIRED } from '../../services/smartAttendanceEngine';
import {
  buildMyStudyProfile,
  createStudyGroup,
  deleteStudyGroup,
  getStudyBuddyMatches,
  getStudyBuddyRoster,
  getStudyGroups,
  initFromPostLoginContext,
  isRosterConnectionError,
  type StudyGroup,
} from '../../services/studyBuddyEngine';
import { getTCSessionUserId } from '../../services/tronClassClient';

jest.mock('../../services/puDataCache', () => ({
  getAnyCachedCourses: jest.fn(),
  getAnyCachedGrades: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(),
}));
jest.mock('../../services/postLoginDataRouter', () => ({
  getCachedClassmates: jest.fn(),
  getCachedCourseRelations: jest.fn(),
}));
jest.mock('../../services/tronClassClient', () => ({ getTCSessionUserId: jest.fn() }));
jest.mock('../../services/smartAttendanceEngine', () => ({
  readCourseStudents: jest.fn(async () => []),
  ROSTER_SESSION_REQUIRED: 'tronclass/session-required',
}));

/** 舊版整台裝置共用的位置。 */
const LEGACY_GROUPS_KEY = '@study_buddy:groups';
const groupsKey = (uid: string) =>
  getScopedStorageKey('study_buddy_groups_v1', { uid, schoolId: null });
const ALICE = 'pu-alice';
const BOB = 'pu-bob';
/** 帳號記下自己名冊編號的位置。 */
const selfRosterIdKey = (uid: string) =>
  getScopedStorageKey('study_buddy_roster_self_v1', { uid, schoolId: null });
/** 沒有玩課雲連線時，逐門課讀名冊得到的錯誤。 */
const sessionRequired = () =>
  Object.assign(new Error('TronClass session required'), { code: ROSTER_SESSION_REQUIRED });
const courses = ['資料結構', '統計學', '英文'].map((name, index) => ({
  name,
  code: `C${index + 1}`,
  dayOfWeek: index + 1,
  periods: [1, 2],
}));

type Member = [id: string, name: string, role?: string];

function members(list: Member[]) {
  return list.map(([id, name, role = 'student']) => ({ id, name, role, avatarUrl: null }));
}

/** 登入後預載的同學名單：只有編號與姓名，沒有課程。 */
function classmates(...list: Member[]) {
  return members(list) as never;
}

/** 登入後預載的一門課與它的名冊。 */
function relation(courseName: string, list: Member[], userRole = 'student') {
  return {
    courseCode: courseName,
    courseName,
    teacherName: '',
    teacherEmail: '',
    teacherTCId: null,
    tcCourseId: 1,
    students: members(list),
    userRole,
  };
}

function relations(...list: ReturnType<typeof relation>[]) {
  return list as never;
}

const LIN: Member = ['48213', '林同學'];
const CHEN: Member = ['48214', '陳同學'];
const WANG: Member = ['48215', '王同學'];

/** 名冊同學除了姓名與同修課程以外，其他欄位一律是空的。 */
function rosterMatch(userId: string, displayName: string, sharedCourses: string[]) {
  return {
    userId,
    accountUid: null,
    isSample: false,
    displayName,
    department: '',
    matchScore: null,
    matchReasons: [],
    reasons: [],
    sharedCourses,
    complementarySubjects: [],
    complementaryPairs: [],
    commonFreeSlots: [],
    commonTimeSlots: [],
    compatibility: null,
  };
}

function group(change: Partial<StudyGroup> = {}): StudyGroup {
  return {
    id: 'sg_1790000000000',
    name: '演算法戰隊',
    courseName: '演算法',
    courseCode: 'CSIE2001',
    members: [{ userId: 'pu-alice', displayName: '小艾', role: 'organizer', joinedAt: 1 }],
    maxMembers: 6,
    meetingSchedule: [{ dayOfWeek: 3, startHour: 14, endHour: 16 }],
    location: '圖書館 B1 討論室',
    style: 'collaborative',
    createdAt: 1,
    isActive: true,
    ...change,
  };
}

/** 舊版依課表產生、建立讀書會時被一併存進裝置的範例。 */
const legacySample = group({
  id: 'sg_real_1',
  name: '資料結構讀書會',
  courseName: '資料結構',
  members: [{ userId: 'placeholder_0', displayName: '等待加入', role: 'organizer', joinedAt: 1 }],
});

function createGroup(name = '統計學共讀', uid = ALICE) {
  return createStudyGroup(
    '統計學',
    'STAT1001',
    name,
    uid,
    '小艾',
    [{ dayOfWeek: 2, startHour: 18, endHour: 20 }],
    '圖書館 B1 討論室',
    'discussion',
  );
}

async function stored(key: string) {
  const raw = await AsyncStorage.getItem(key);
  return raw ? JSON.parse(raw) : null;
}

/** 由 Bob 建立的讀書會。 */
const bobGroup = group({
  id: 'sg_1790000000001',
  name: '微積分讀書會',
  members: [{ userId: BOB, displayName: '小柏', role: 'organizer', joinedAt: 1 }],
});

/** 讓指定位置的讀取失敗一次，其他位置照常。 */
function failReadOnce(key: string, failure: Error) {
  const read = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
  let failed = false;
  jest.mocked(AsyncStorage.getItem).mockImplementation((requested: string, ...rest: never[]) => {
    if (requested === key && !failed) {
      failed = true;
      return Promise.reject(failure);
    }
    return read(requested, ...rest);
  });
  return () => jest.mocked(AsyncStorage.getItem).mockImplementation(read);
}

beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await AsyncStorage.clear();
  jest.mocked(getAnyCachedCourses).mockResolvedValue({ courses } as never);
  jest.mocked(getAnyCachedTCCourses).mockResolvedValue(null as never);
  jest.mocked(getCachedClassmates).mockResolvedValue(null as never);
  jest.mocked(getCachedCourseRelations).mockResolvedValue(null as never);
  jest.mocked(readCourseStudents).mockResolvedValue([]);
  jest.mocked(getTCSessionUserId).mockResolvedValue(null);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('getStudyBuddyMatches：名冊同學只列名冊上有的事', () => {
  test('沒有名冊時回傳空清單，不拿示範配對充數', async () => {
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([]);
  });

  test('只列對方確實在名冊裡的課，不計分，也不拿自己的課表、成績替對方推估', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN]), relation('統計學', [LIN])));
    jest.mocked(getCachedClassmates).mockResolvedValue(classmates(LIN, CHEN));

    // 自己修資料結構、統計學、英文三門；英文的名冊沒有這兩位，不能算在他們頭上。
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([
      rosterMatch('48213', '林同學', ['資料結構', '統計學']),
      rosterMatch('48214', '陳同學', ['資料結構']),
    ]);
  });

  test('只同修一門課的同學也會列出', async () => {
    jest.mocked(getAnyCachedCourses).mockResolvedValue({
      courses: ['資料結構', '統計學', '英文', '微積分', '管理學'].map((name, index) => ({
        name,
        code: `C${index + 1}`,
        dayOfWeek: 1 + (index % 5),
        periods: [1, 2],
      })),
    } as never);
    jest.mocked(getCachedCourseRelations).mockResolvedValue(relations(relation('管理學', [WANG])));

    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([
      rosterMatch('48215', '王同學', ['管理學']),
    ]);
  });

  test('同修越多門越前面，一樣多時依姓名排', async () => {
    jest.mocked(getCachedCourseRelations).mockResolvedValue(
      relations(
        relation('資料結構', [WANG, CHEN, LIN]),
        relation('統計學', [CHEN, WANG]),
        relation('英文', [WANG]),
      ),
    );
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(matches.map((match) => [match.displayName, match.sharedCourses.length])).toEqual([
      ['王同學', 3],
      ['陳同學', 2],
      ['林同學', 1],
    ]);

    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [WANG, LIN, CHEN])));
    const tied = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    const expected = ['王同學', '林同學', '陳同學'].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    expect(tied.map((match) => match.displayName)).toEqual(expected);
  });

  test('名冊裡的老師與助教不是同學；自己任教的課，名冊裡的學生也不是同學', async () => {
    jest.mocked(getCachedCourseRelations).mockResolvedValue(
      relations(
        relation('資料結構', [LIN, ['900', '張老師', 'teacher'], ['901', '李助教', 'ta']]),
        relation('統計學', [CHEN], 'teacher'),
        relation('英文', [WANG], 'ta'),
      ),
    );
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(matches.map((match) => match.userId)).toEqual(['48213']);
  });

  test('只有同學名單、不知道是哪一門課時，照實不列課程', async () => {
    jest.mocked(getCachedClassmates).mockResolvedValue(classmates(LIN));
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([
      rosterMatch('48213', '林同學', []),
    ]);
  });

  test('名冊沒有姓名時照實標示，不編一個名字', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [['48213', '  ']])));
    const [match] = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(match.displayName).toBe('未提供姓名');
  });

  test('名冊裡的自己不會出現在自己的清單', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN])));
    jest.mocked(getTCSessionUserId).mockResolvedValue(48213);
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(matches.map((match) => match.userId)).toEqual(['48214']);
  });

  test.each([
    ['還不知道自己的名冊編號', () => jest.mocked(getTCSessionUserId).mockResolvedValue(null)],
    [
      '讀不到自己的名冊編號',
      () => jest.mocked(getTCSessionUserId).mockRejectedValue(new Error('secure storage unavailable')),
    ],
  ])('%s時，名冊照常列出', async (_label, arrange) => {
    arrange();
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN])));
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(matches.map((match) => match.userId)).toEqual(['48213', '48214']);
  });

  test('連線中斷後問不到自己的編號時，用上次記下的，自己仍不會出現在清單', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN])));
    jest.mocked(getTCSessionUserId).mockResolvedValue(48213);
    await getStudyBuddyMatches(ALICE, '小艾', '資管系');
    expect(await AsyncStorage.getItem(selfRosterIdKey(ALICE))).toBe('48213');

    // 玩課雲連線中斷：問不到編號，但預載的名冊還在。
    jest.mocked(getTCSessionUserId).mockResolvedValue(null);
    const matches = await getStudyBuddyMatches(ALICE, '小艾', '資管系');
    expect(matches.map((match) => match.userId)).toEqual(['48214']);
  });

  test('記下的編號只屬於那個帳號：同一台裝置換帳號後，不會把前一個人從名冊裡排除', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN])));
    await AsyncStorage.setItem(selfRosterIdKey(ALICE), '48213');
    const matches = await getStudyBuddyMatches(BOB, '小柏', '資管系');
    expect(matches.map((match) => match.userId)).toEqual(['48213', '48214']);
  });

  test('登出清除之後，不再記得自己的名冊編號', async () => {
    await AsyncStorage.setItem(selfRosterIdKey(ALICE), '48213');
    await clearUserScopedStorage({ uid: ALICE, schoolId: 'pu' });
    expect(await AsyncStorage.getItem(selfRosterIdKey(ALICE))).toBeNull();
  });

  test('沒有登入時不記編號', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN])));
    jest.mocked(getTCSessionUserId).mockResolvedValue(48213);
    const matches = await getStudyBuddyMatches('guest', '同學', '');
    expect(matches.map((match) => match.userId)).toEqual(['48214']);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  test('測試帳號的名冊是種子資料，標示為示範', async () => {
    jest.mocked(getCachedClassmates).mockResolvedValue(
      classmates(['test-student-002', '測試同學二'], ['test-student-003', '測試同學三']),
    );
    const matches = await getStudyBuddyMatches('test-student-001', '測試同學一', '資管系');
    expect(matches.map((match) => [match.userId, match.isSample])).toEqual([
      ['test-student-002', true],
      ['test-student-003', true],
    ]);
    expect(matches.every((match) => match.matchScore === null && match.accountUid === null)).toBe(true);
  });

  test('種子同學的編號看不出是測試資料時，測試帳號看到的仍標示為示範', async () => {
    // 實際的種子名冊：第一位是測試帳號自己，其餘是 mock-student-N。
    jest
      .mocked(getAnyCachedTCCourses)
      .mockResolvedValue([{ id: 7, name: '資料結構', role: 'student' }] as never);
    jest.mocked(readCourseStudents).mockResolvedValue([
      { id: 'test-student-001', name: '測試學生', avatarUrl: null },
      { id: 'mock-student-2', name: '王小明', avatarUrl: null },
    ]);
    const matches = await getStudyBuddyMatches('test-student-001', '測試學生', '資管系');
    expect(matches.map((match) => [match.userId, match.isSample])).toEqual([['mock-student-2', true]]);
  });

  test('一般帳號看到同樣的編號時是名冊同學，不標示為示範', async () => {
    jest
      .mocked(getCachedClassmates)
      .mockResolvedValue(classmates(['mock-student-2', '王小明']));
    const [match] = await getStudyBuddyMatches(ALICE, '小艾', '資管系');
    expect(match.isSample).toBe(false);
  });

  test('沒有預載的名冊時，改讀各門課的名冊，同修課程照各門課的名冊算', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue([
      { id: 7, name: '資料結構', role: 'student' },
      { id: 8, name: '統計學', role: 'student' },
    ] as never);
    jest.mocked(readCourseStudents).mockImplementation(async (courseId: number) =>
      courseId === 7
        ? [
            { id: '48213', name: '林同學', avatarUrl: null },
            { id: '48214', name: '陳同學', avatarUrl: null },
          ]
        : [{ id: '48213', name: '林同學', avatarUrl: null }],
    );
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(jest.mocked(readCourseStudents).mock.calls).toEqual([[7], [8]]);
    expect(matches).toEqual([
      rosterMatch('48213', '林同學', ['資料結構', '統計學']),
      rosterMatch('48214', '陳同學', ['資料結構']),
    ]);
  });

  test('預載的名冊讀取出錯時，改讀各門課的名冊', async () => {
    jest.mocked(getCachedCourseRelations).mockRejectedValue(new Error('cache unavailable'));
    jest
      .mocked(getAnyCachedTCCourses)
      .mockResolvedValue([{ id: 7, name: '資料結構', role: 'student' }] as never);
    jest
      .mocked(readCourseStudents)
      .mockResolvedValue([{ id: '48213', name: '林同學', avatarUrl: null }]);
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([
      rosterMatch('48213', '林同學', ['資料結構']),
    ]);
  });

  test('其中一門課的名冊讀不到時略過那一門，其他課照常', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue([
      { id: 7, name: '資料結構', role: 'student' },
      { id: 8, name: '統計學', role: 'student' },
    ] as never);
    jest.mocked(readCourseStudents).mockImplementation(async (courseId: number) => {
      if (courseId === 7) throw new Error('roster 7 unavailable');
      return [{ id: '48213', name: '林同學', avatarUrl: null }];
    });
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([
      rosterMatch('48213', '林同學', ['統計學']),
    ]);
  });

  test('每一門課的名冊都讀不到時回報失敗，不當成沒有同學', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue([
      { id: 7, name: '資料結構', role: 'student' },
      { id: 8, name: '統計學', role: 'student' },
    ] as never);
    jest.mocked(readCourseStudents).mockRejectedValue(new Error('session expired'));
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).rejects.toThrow(
      'course rosters unavailable',
    );
  });

  test('名冊讀得到但上面沒有人時是空清單，不是失敗', async () => {
    jest
      .mocked(getAnyCachedTCCourses)
      .mockResolvedValue([{ id: 7, name: '資料結構', role: 'student' }] as never);
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([]);
  });

  test('逐門課讀名冊時，自己是老師、助教或角色不明的課不讀', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue([
      { id: 7, name: '資料結構', role: 'teacher' },
      { id: 8, name: '統計學', role: 'ta' },
      { id: 9, name: '線性代數' },
      { id: 10, name: '演算法', role: 'student' },
    ] as never);
    jest
      .mocked(readCourseStudents)
      .mockResolvedValue([{ id: '48213', name: '林同學', avatarUrl: null }]);
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([
      rosterMatch('48213', '林同學', ['演算法']),
    ]);
    expect(jest.mocked(readCourseStudents).mock.calls).toEqual([[10]]);
  });

  test('逐門課讀名冊最多讀 6 門', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue(
      Array.from({ length: 8 }, (_, index) => ({
        id: index + 1,
        name: `課程 ${index + 1}`,
        role: 'student',
      })) as never,
    );
    await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(jest.mocked(readCourseStudents).mock.calls).toEqual([[1], [2], [3], [4], [5], [6]]);
  });

  test('讀不到名冊時回報失敗，不當成沒有同學', async () => {
    const failure = new Error('roster unavailable');
    jest.mocked(getAnyCachedTCCourses).mockRejectedValue(failure);
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).rejects.toBe(failure);
  });

  test('查名冊只在裝置上記自己的名冊編號，名冊內容和同學資料都不存', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN])));
    await getStudyBuddyMatches(ALICE, '小艾', '資管系');
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();

    jest.mocked(getTCSessionUserId).mockResolvedValue(48213);
    await getStudyBuddyMatches(ALICE, '小艾', '資管系');
    expect(jest.mocked(AsyncStorage.setItem).mock.calls).toEqual([[selfRosterIdKey(ALICE), '48213']]);
  });
});

describe('getStudyBuddyRoster：名冊不完整時照實回報', () => {
  const twoCourses = [
    { id: 7, name: '資料結構', role: 'student' },
    { id: 8, name: '統計學', role: 'student' },
  ];
  const lin = [{ id: '48213', name: '林同學', avatarUrl: null }];

  test('每一門課的名冊都讀到時，名單是完整的', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue(twoCourses as never);
    jest.mocked(readCourseStudents).mockResolvedValue(lin);
    await expect(getStudyBuddyRoster(ALICE, '小艾', '資管系')).resolves.toEqual({
      matches: [rosterMatch('48213', '林同學', ['資料結構', '統計學'])],
      partial: false,
    });
  });

  test('沒有修任何課時是完整的空名單', async () => {
    await expect(getStudyBuddyRoster(ALICE, '小艾', '資管系')).resolves.toEqual({
      matches: [],
      partial: false,
    });
  });

  test('其中一門課的名冊讀不到時，名單標示為不完整', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue(twoCourses as never);
    jest.mocked(readCourseStudents).mockImplementation(async (courseId: number) => {
      if (courseId === 7) throw new Error('roster 7 unavailable');
      return lin;
    });
    await expect(getStudyBuddyRoster(ALICE, '小艾', '資管系')).resolves.toEqual({
      matches: [rosterMatch('48213', '林同學', ['統計學'])],
      partial: true,
    });
  });

  test('修的課超過一次讀取的門數時，沒讀到的那幾門讓名單標示為不完整', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue(
      Array.from({ length: 7 }, (_, index) => ({
        id: index + 1,
        name: `課程 ${index + 1}`,
        role: 'student',
      })) as never,
    );
    jest.mocked(readCourseStudents).mockResolvedValue(lin);
    const roster = await getStudyBuddyRoster(ALICE, '小艾', '資管系');
    expect(roster.partial).toBe(true);
    expect(roster.matches[0].sharedCourses).toHaveLength(6);
  });

  test('剛好讀滿上限的門數時，名單是完整的', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => ({
        id: index + 1,
        name: `課程 ${index + 1}`,
        role: 'student',
      })) as never,
    );
    jest.mocked(readCourseStudents).mockResolvedValue(lin);
    expect((await getStudyBuddyRoster(ALICE, '小艾', '資管系')).partial).toBe(false);
  });

  test('自己任教的課不算沒讀到', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue([
      ...twoCourses,
      ...Array.from({ length: 6 }, (_, index) => ({
        id: index + 20,
        name: `任教 ${index + 1}`,
        role: 'teacher',
      })),
    ] as never);
    jest.mocked(readCourseStudents).mockResolvedValue(lin);
    expect((await getStudyBuddyRoster(ALICE, '小艾', '資管系')).partial).toBe(false);
  });

  test('預載的名冊裡有一門課沒有載到名冊時，名單標示為不完整', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN]), relation('統計學', [])));
    await expect(getStudyBuddyRoster(ALICE, '小艾', '資管系')).resolves.toEqual({
      matches: [rosterMatch('48213', '林同學', ['資料結構'])],
      partial: true,
    });
  });

  test('預載的名冊每一門都有載到時，名單是完整的；自己任教的課沒有學生不算', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(
        relations(relation('資料結構', [LIN]), relation('程式設計', [], 'teacher')),
      );
    expect((await getStudyBuddyRoster(ALICE, '小艾', '資管系')).partial).toBe(false);
  });

  test('每一門都因為沒有玩課雲連線而讀不到時，回報需要重新連接，不當成沒有同學', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue(twoCourses as never);
    jest.mocked(readCourseStudents).mockRejectedValue(sessionRequired());
    const failure = await getStudyBuddyRoster(ALICE, '小艾', '資管系').catch((e) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(isRosterConnectionError(failure)).toBe(true);
  });

  test.each([
    ['每一門都是其他原因', () => new Error('session expired'), () => new Error('session expired')],
    ['只有其中一門是沒有連線', sessionRequired, () => new Error('server error')],
  ])('%s而讀不到時是一般的讀取失敗，可以重試', async (_label, first, second) => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue(twoCourses as never);
    jest.mocked(readCourseStudents).mockImplementation(async (courseId: number) => {
      throw courseId === 7 ? first() : second();
    });
    const failure = await getStudyBuddyRoster(ALICE, '小艾', '資管系').catch((e) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(isRosterConnectionError(failure)).toBe(false);
  });

  test.each([null, undefined, 'failed', new Error('x'), { code: 'unavailable' }])(
    '其他錯誤（%p）不是需要重新連接',
    (value) => {
      expect(isRosterConnectionError(value)).toBe(false);
    },
  );
});

describe('initFromPostLoginContext：登入後記下自己的名冊編號', () => {
  const bootstrap = (uid: string) => ({ uid, primaryRole: 'student' }) as never;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test('玩課雲連線還在時，記在帳號自己的位置', async () => {
    jest.mocked(getTCSessionUserId).mockResolvedValue(48213);
    initFromPostLoginContext(bootstrap(ALICE));
    await settle();
    expect(await AsyncStorage.getItem(selfRosterIdKey(ALICE))).toBe('48213');
    expect(await AsyncStorage.getAllKeys()).toEqual([selfRosterIdKey(ALICE)]);
  });

  test.each([
    ['還不知道編號', () => jest.mocked(getTCSessionUserId).mockResolvedValue(null)],
    ['讀不到編號', () => jest.mocked(getTCSessionUserId).mockRejectedValue(new Error('unavailable'))],
  ])('%s時不寫入，也不出錯', async (_label, arrange) => {
    arrange();
    initFromPostLoginContext(bootstrap(ALICE));
    await settle();
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  test('沒有帳號時不讀也不寫', async () => {
    jest.mocked(getTCSessionUserId).mockResolvedValue(48213);
    initFromPostLoginContext(bootstrap(''));
    initFromPostLoginContext(undefined as never);
    await settle();
    expect(getTCSessionUserId).not.toHaveBeenCalled();
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });
});

describe('getStudyBuddyMatches：示範配對只在明確要求時出現', () => {
  test('要求示範配對時才補上，每一筆都標示為示範，而且有分數', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.9);
    const matches = await getStudyBuddyMatches('demo_student', '示範同學', '資管系', {
      includeSamples: true,
    });
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) {
      expect(match.userId).toMatch(/^mock_\d+$/);
      expect(match.isSample).toBe(true);
      expect(match.matchScore).toBeGreaterThan(15);
      expect(['excellent', 'good', 'fair']).toContain(match.compatibility);
    }
    const scores = matches.map((match) => match.matchScore as number);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  test('補上示範配對時，名冊同學排在前面，仍照實標示為不是示範', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.9);
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN])));
    const matches = await getStudyBuddyMatches('demo_student', '示範同學', '資管系', {
      includeSamples: true,
    });
    expect(matches[0]).toEqual(rosterMatch('48213', '林同學', ['資料結構']));
    const samples = matches.slice(1);
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every((match) => match.isSample && /^mock_\d+$/.test(match.userId))).toBe(true);
  });

  test('名冊已有三人以上時，即使要求也不再補示範配對', async () => {
    jest
      .mocked(getCachedCourseRelations)
      .mockResolvedValue(relations(relation('資料結構', [LIN, CHEN, WANG])));
    const matches = await getStudyBuddyMatches('demo_student', '示範同學', '資管系', {
      includeSamples: true,
    });
    expect(matches.map((match) => match.userId).sort()).toEqual(['48213', '48214', '48215']);
  });

  test('示範模式讀不到名冊時仍以示範配對呈現', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.9);
    jest.mocked(getAnyCachedTCCourses).mockRejectedValue(new Error('roster unavailable'));
    const matches = await getStudyBuddyMatches('demo_student', '示範同學', '資管系', {
      includeSamples: true,
    });
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.every((match) => match.isSample)).toBe(true);
  });
});

describe('buildMyStudyProfile：學習檔案不另外存一份', () => {
  test('由快取的課表整理，不寫入裝置', async () => {
    const profile = await buildMyStudyProfile('pu-alice', '小艾', '資管系');
    expect(profile).toMatchObject({
      userId: 'pu-alice',
      displayName: '小艾',
      department: '資管系',
      courses: ['資料結構', '統計學', '英文'],
    });
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });
});

describe('getStudyGroups：只有這個帳號在這台裝置建立的讀書會', () => {
  test.each([null, undefined, ''])('沒有登入（%p）就沒有讀書會，也不讀取裝置', async (uid) => {
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([group()]));
    jest.mocked(AsyncStorage.getItem).mockClear();
    await expect(getStudyGroups(uid)).resolves.toEqual([]);
    expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  });

  test('沒有建立過時是空的，不依課表產生範例讀書會，讀取也不寫入', async () => {
    await expect(getStudyGroups(ALICE)).resolves.toEqual([]);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  test('同一台裝置換帳號，看不到前一個人建立的讀書會', async () => {
    const created = await createGroup();
    await expect(getStudyGroups(BOB)).resolves.toEqual([]);
    await expect(getStudyGroups(ALICE)).resolves.toEqual([created]);
  });

  test('新建立的排在前面', async () => {
    const older = group({ id: 'sg_1', createdAt: 1 });
    const newer = group({ id: 'sg_2', createdAt: 2 });
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([older, newer]));
    await expect(getStudyGroups(ALICE)).resolves.toEqual([newer, older]);
  });

  test('舊版共用位置裡的讀書會：只搬移自己建立的，別人的留在原處也看不到', async () => {
    const mine = group();
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([legacySample, mine, bobGroup]));

    await expect(getStudyGroups(ALICE)).resolves.toEqual([mine]);
    expect(await stored(groupsKey(ALICE))).toEqual([mine]);
    // 範例不是任何人建立的，不再留著；Bob 的還在舊位置等他自己來搬。
    expect(await stored(LEGACY_GROUPS_KEY)).toEqual([bobGroup]);

    await expect(getStudyGroups(BOB)).resolves.toEqual([bobGroup]);
    expect(await stored(groupsKey(BOB))).toEqual([bobGroup]);
    expect(await stored(LEGACY_GROUPS_KEY)).toBeNull();
    // 搬完之後 Alice 仍只看得到自己的。
    await expect(getStudyGroups(ALICE)).resolves.toEqual([mine]);
  });

  test('舊位置裡已經搬過的讀書會不會重複出現', async () => {
    const mine = group();
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([mine]));
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([mine]));
    await expect(getStudyGroups(ALICE)).resolves.toEqual([mine]);
  });

  test('搬移寫入失敗時，資料仍留在舊位置，這次照樣列出', async () => {
    const mine = group();
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([mine]));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));

    await expect(getStudyGroups(ALICE)).resolves.toEqual([mine]);
    expect(await stored(LEGACY_GROUPS_KEY)).toEqual([mine]);
    expect(await stored(groupsKey(ALICE))).toBeNull();
  });

  test('舊位置讀不到時回報失敗，不把可能不完整的清單當成全部', async () => {
    const mine = group();
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([mine]));
    const failure = new Error('legacy unreadable');
    const restore = failReadOnce(LEGACY_GROUPS_KEY, failure);
    await expect(getStudyGroups(ALICE)).rejects.toBe(failure);
    restore();
    // 下一次讀得到時照常列出。
    await expect(getStudyGroups(ALICE)).resolves.toEqual([mine]);
  });

  test('帳號自己的位置裡混進別人建立的讀書會時，不顯示出來', async () => {
    const mine = group();
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([bobGroup, mine]));
    await expect(getStudyGroups(ALICE)).resolves.toEqual([mine]);
  });

  test('登出清除之後，同一個帳號再登入也沒有讀書會，舊位置一併清掉', async () => {
    await createGroup();
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([bobGroup]));
    await clearUserScopedStorage({ uid: ALICE, schoolId: 'pu' });
    await expect(getStudyGroups(ALICE)).resolves.toEqual([]);
    await expect(getStudyGroups(BOB)).resolves.toEqual([]);
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });

  test('讀不到儲存空間時回報失敗，不當成沒有讀書會', async () => {
    const failure = new Error('storage unavailable');
    const restore = failReadOnce(groupsKey(ALICE), failure);
    await expect(getStudyGroups(ALICE)).rejects.toBe(failure);
    restore();
  });

  test.each([
    ['內容損毀', 'not json'],
    ['不是清單', JSON.stringify({ id: 'sg_1790000000000' })],
    ['項目不完整', JSON.stringify([null, 'sg_1', { id: 'sg_1790000000000' }, { members: [] }])],
  ])('儲存的%s時視為沒有讀書會', async (_label, raw) => {
    await AsyncStorage.setItem(groupsKey(ALICE), raw);
    await expect(getStudyGroups(ALICE)).resolves.toEqual([]);
  });
});

describe('createStudyGroup：存在建立者帳號自己的位置', () => {
  test('第一次建立時只存這一筆，建立者是召集人，不寫進舊的共用位置', async () => {
    const created = await createGroup();
    expect(created).toMatchObject({
      name: '統計學共讀',
      courseName: '統計學',
      courseCode: 'STAT1001',
      location: '圖書館 B1 討論室',
      style: 'discussion',
      meetingSchedule: [{ dayOfWeek: 2, startHour: 18, endHour: 20 }],
    });
    expect(created.members).toEqual([
      { userId: ALICE, displayName: '小艾', role: 'organizer', joinedAt: expect.any(Number) },
    ]);
    expect(await stored(groupsKey(ALICE))).toEqual([created]);
    expect(await stored(LEGACY_GROUPS_KEY)).toBeNull();
    await expect(getStudyGroups(ALICE)).resolves.toEqual([created]);
  });

  test('保留先前建立的，並把舊位置裡自己建立的一併搬過來；舊版範例不再寫回', async () => {
    const mine = group();
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([legacySample, mine]));
    const created = await createGroup();
    expect(await stored(groupsKey(ALICE))).toEqual([mine, created]);
    expect(await stored(LEGACY_GROUPS_KEY)).toBeNull();
  });

  test('不會動到同一台裝置上其他帳號的讀書會', async () => {
    await AsyncStorage.setItem(groupsKey(BOB), JSON.stringify([bobGroup]));
    await createGroup();
    expect(await stored(groupsKey(BOB))).toEqual([bobGroup]);
  });

  test.each(['', '   '])('沒有帳號（%p）時不建立，也不寫進任何人共用的位置', async (uid) => {
    jest.mocked(AsyncStorage.setItem).mockClear();
    await expect(
      createStudyGroup('統計學', 'STAT1001', '統計學共讀', uid, '小艾', [], '', 'discussion'),
    ).rejects.toThrow('study groups need a signed-in account');
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });

  test('示範帳號也存在自己的位置，一般帳號看不到', async () => {
    const created = await createStudyGroup(
      '統計學',
      'STAT1001',
      '統計學共讀',
      'demo_student_kuchih',
      '示範同學',
      [],
      '',
      'discussion',
    );
    expect(await stored(groupsKey('demo_student_kuchih'))).toEqual([created]);
    await expect(getStudyGroups(ALICE)).resolves.toEqual([]);
  });

  test('連續建立兩個讀書會，兩個都留著，後寫的不會蓋掉先寫的', async () => {
    const [first, second] = await Promise.all([
      createStudyGroup('統計學', 'STAT1001', '第一組', ALICE, '小艾', [], '', 'discussion'),
      createStudyGroup('英文', 'ENG1001', '第二組', ALICE, '小艾', [], '', 'discussion'),
    ]);
    expect(first.id).not.toBe(second.id);
    expect(await stored(groupsKey(ALICE))).toEqual([first, second]);
  });

  test('重新整理（搬移舊資料）和建立同時進行時，兩邊的讀書會都留著', async () => {
    const mine = group();
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([mine]));
    const [listed, created] = await Promise.all([getStudyGroups(ALICE), createGroup()]);
    expect(listed).toEqual([mine]);
    expect(await stored(groupsKey(ALICE))).toEqual([mine, created]);
    expect(await stored(LEGACY_GROUPS_KEY)).toBeNull();
  });

  test('一次建立失敗之後，下一次照常可以建立', async () => {
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
    await expect(createGroup()).rejects.toThrow('disk full');
    const created = await createGroup();
    expect(await stored(groupsKey(ALICE))).toEqual([created]);
  });

  test('讀不到既有讀書會時不寫入，避免蓋掉原本的資料', async () => {
    const mine = group();
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([mine]));
    jest.mocked(AsyncStorage.setItem).mockClear();
    const failure = new Error('storage unavailable');
    const restore = failReadOnce(groupsKey(ALICE), failure);

    await expect(createGroup()).rejects.toBe(failure);
    restore();
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(await stored(groupsKey(ALICE))).toEqual([mine]);
  });
});

describe('deleteStudyGroup：只刪這個帳號自己的讀書會', () => {
  test('刪掉指定的一筆，其他的留著', async () => {
    const older = group({ id: 'sg_1', createdAt: 1 });
    const newer = group({ id: 'sg_2', createdAt: 2 });
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([older, newer]));
    await deleteStudyGroup(ALICE, 'sg_1');
    expect(await stored(groupsKey(ALICE))).toEqual([newer]);
    await expect(getStudyGroups(ALICE)).resolves.toEqual([newer]);
  });

  test('刪掉最後一筆之後沒有讀書會，位置也不留空清單', async () => {
    const created = await createGroup();
    await deleteStudyGroup(ALICE, created.id);
    await expect(getStudyGroups(ALICE)).resolves.toEqual([]);
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });

  test('清單裡沒有這一筆時不寫入，也不算失敗', async () => {
    const mine = group();
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([mine]));
    jest.mocked(AsyncStorage.setItem).mockClear();
    await expect(deleteStudyGroup(ALICE, 'sg_missing')).resolves.toBeUndefined();
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(await stored(groupsKey(ALICE))).toEqual([mine]);
  });

  test('不會刪到同一台裝置上其他帳號的讀書會，即使編號相同', async () => {
    await AsyncStorage.setItem(groupsKey(BOB), JSON.stringify([bobGroup]));
    await deleteStudyGroup(ALICE, bobGroup.id);
    expect(await stored(groupsKey(BOB))).toEqual([bobGroup]);
  });

  test('先前搬移沒有完成、舊位置還留著同一筆時，一併移除，不會再被搬回來', async () => {
    const mine = group();
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([mine]));
    await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([mine, bobGroup]));
    await deleteStudyGroup(ALICE, mine.id);
    expect(await stored(LEGACY_GROUPS_KEY)).toEqual([bobGroup]);
    await expect(getStudyGroups(ALICE)).resolves.toEqual([]);
  });

  test('寫不進去時回報失敗，讀書會還在', async () => {
    const older = group({ id: 'sg_1', createdAt: 1 });
    const newer = group({ id: 'sg_2', createdAt: 2 });
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([older, newer]));
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
    await expect(deleteStudyGroup(ALICE, 'sg_1')).rejects.toThrow('disk full');
    expect(await stored(groupsKey(ALICE))).toEqual([older, newer]);
  });

  test('讀不到時回報失敗，不寫入', async () => {
    const mine = group();
    await AsyncStorage.setItem(groupsKey(ALICE), JSON.stringify([mine]));
    jest.mocked(AsyncStorage.setItem).mockClear();
    const failure = new Error('storage unavailable');
    const restore = failReadOnce(groupsKey(ALICE), failure);
    await expect(deleteStudyGroup(ALICE, mine.id)).rejects.toBe(failure);
    restore();
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(await stored(groupsKey(ALICE))).toEqual([mine]);
  });

  test.each(['', '  '])('沒有帳號（%p）時不刪除', async (uid) => {
    await expect(deleteStudyGroup(uid, 'sg_1')).rejects.toThrow(
      'study groups need a signed-in account',
    );
  });
});
