import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCachedClassmates } from '../../services/postLoginDataRouter';
import { getAnyCachedCourses, getAnyCachedTCCourses } from '../../services/puDataCache';
import { getCourseStudents } from '../../services/smartAttendanceEngine';
import {
  createStudyGroup,
  getStudyBuddyMatches,
  getStudyGroups,
  type StudyGroup,
} from '../../services/studyBuddyEngine';

jest.mock('../../services/puDataCache', () => ({
  getAnyCachedCourses: jest.fn(),
  getAnyCachedGrades: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(),
}));
jest.mock('../../services/postLoginDataRouter', () => ({ getCachedClassmates: jest.fn() }));
jest.mock('../../services/smartAttendanceEngine', () => ({
  getCourseStudents: jest.fn(async () => []),
}));

const GROUPS_KEY = '@study_buddy:groups';
const courses = ['資料結構', '統計學', '英文'].map((name, index) => ({
  name,
  code: `C${index + 1}`,
  dayOfWeek: index + 1,
  periods: [1, 2],
}));

function classmates(...ids: string[]) {
  return ids.map((id, index) => ({
    id,
    name: `同學${index + 1}`,
    role: 'student',
    avatarUrl: null,
  })) as never;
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

function createGroup(name = '統計學共讀') {
  return createStudyGroup(
    '統計學',
    'STAT1001',
    name,
    'pu-alice',
    '小艾',
    [{ dayOfWeek: 2, startHour: 18, endHour: 20 }],
    '圖書館 B1 討論室',
    'discussion',
  );
}

async function storedGroups() {
  const raw = await AsyncStorage.getItem(GROUPS_KEY);
  return raw ? JSON.parse(raw) : null;
}

beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await AsyncStorage.clear();
  jest.mocked(getAnyCachedCourses).mockResolvedValue({ courses } as never);
  jest.mocked(getAnyCachedTCCourses).mockResolvedValue(null as never);
  jest.mocked(getCachedClassmates).mockResolvedValue(null as never);
  jest.mocked(getCourseStudents).mockResolvedValue([]);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('getStudyBuddyMatches：示範配對只在明確要求時出現', () => {
  test('沒有名冊時回傳空清單，不拿示範配對充數', async () => {
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).resolves.toEqual([]);
  });

  test('名冊不足三人時只回傳名冊上的同學', async () => {
    jest.mocked(getCachedClassmates).mockResolvedValue(classmates('48213'));
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(matches.map((match) => match.userId)).toEqual(['48213']);
    expect(matches[0]).toMatchObject({ displayName: '同學1', isSample: false });
  });

  test('沒有預載的同學名冊時，改讀各門課的名冊', async () => {
    jest.mocked(getAnyCachedTCCourses).mockResolvedValue([
      { id: 7, name: '資料結構' },
      { id: 8, name: '統計學' },
    ] as never);
    jest
      .mocked(getCourseStudents)
      .mockResolvedValue([{ id: '48213', name: '同學1', avatarUrl: null }]);
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(jest.mocked(getCourseStudents).mock.calls).toEqual([[7], [8]]);
    expect(matches.map((match) => match.userId)).toEqual(['48213']);
    expect(matches[0]).toMatchObject({ isSample: false, sharedCourses: ['資料結構', '統計學'] });
  });

  test('要求示範配對時才補上，而且每一筆都標示為示範', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.9);
    const matches = await getStudyBuddyMatches('demo_student', '示範同學', '資管系', {
      includeSamples: true,
    });
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) {
      expect(match.userId).toMatch(/^mock_\d+$/);
      expect(match.isSample).toBe(true);
    }
  });

  test('補上示範配對時，名冊上的同學仍照實標示為不是示範', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.9);
    jest.mocked(getCachedClassmates).mockResolvedValue(classmates('48213'));
    const matches = await getStudyBuddyMatches('demo_student', '示範同學', '資管系', {
      includeSamples: true,
    });
    const samples = matches.filter((match) => match.isSample);
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every((match) => /^mock_\d+$/.test(match.userId))).toBe(true);
    expect(matches.filter((match) => !match.isSample).map((match) => match.userId)).toEqual([
      '48213',
    ]);
  });

  test('名冊已有三人以上時，即使要求也不再補示範配對', async () => {
    jest.mocked(getCachedClassmates).mockResolvedValue(classmates('48213', '48214', '48215'));
    const matches = await getStudyBuddyMatches('demo_student', '示範同學', '資管系', {
      includeSamples: true,
    });
    expect(matches.map((match) => match.userId).sort()).toEqual(['48213', '48214', '48215']);
  });

  test('讀不到名冊時回報失敗，不當成沒有同學', async () => {
    const failure = new Error('roster unavailable');
    jest.mocked(getAnyCachedTCCourses).mockRejectedValue(failure);
    await expect(getStudyBuddyMatches('pu-alice', '小艾', '資管系')).rejects.toBe(failure);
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

describe('getStudyGroups：只有這台裝置建立的讀書會', () => {
  test('沒有建立過時是空的，不依課表產生範例讀書會', async () => {
    await expect(getStudyGroups()).resolves.toEqual([]);
    // 讀取不會順手寫入任何東西。
    expect(await storedGroups()).toBeNull();
  });

  test('略過舊版存下的範例，只回傳自己建立的', async () => {
    const mine = group();
    await AsyncStorage.setItem(GROUPS_KEY, JSON.stringify([legacySample, mine]));
    await expect(getStudyGroups()).resolves.toEqual([mine]);
  });

  test('讀不到儲存空間時回報失敗，不當成沒有讀書會', async () => {
    const failure = new Error('storage unavailable');
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(failure);
    await expect(getStudyGroups()).rejects.toBe(failure);
  });

  test.each([
    ['內容損毀', 'not json'],
    ['不是清單', JSON.stringify({ id: 'sg_1790000000000' })],
    ['項目不完整', JSON.stringify([null, 'sg_1', { id: 'sg_1790000000000' }, { members: [] }])],
  ])('儲存的%s時視為沒有讀書會', async (_label, raw) => {
    await AsyncStorage.setItem(GROUPS_KEY, raw);
    await expect(getStudyGroups()).resolves.toEqual([]);
  });
});

describe('createStudyGroup：只存入實際建立的讀書會', () => {
  test('第一次建立時只存這一筆，建立者是召集人', async () => {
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
      { userId: 'pu-alice', displayName: '小艾', role: 'organizer', joinedAt: expect.any(Number) },
    ]);
    expect(await storedGroups()).toEqual([created]);
    await expect(getStudyGroups()).resolves.toEqual([created]);
  });

  test('保留先前建立的讀書會，舊版範例不再寫回', async () => {
    const mine = group();
    await AsyncStorage.setItem(GROUPS_KEY, JSON.stringify([legacySample, mine]));
    const created = await createGroup();
    expect(await storedGroups()).toEqual([mine, created]);
  });

  test('讀不到既有讀書會時不寫入，避免蓋掉原本的資料', async () => {
    const mine = group();
    await AsyncStorage.setItem(GROUPS_KEY, JSON.stringify([mine]));
    jest.mocked(AsyncStorage.setItem).mockClear();
    const failure = new Error('storage unavailable');
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(failure);

    await expect(createGroup()).rejects.toBe(failure);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(await storedGroups()).toEqual([mine]);
  });
});
