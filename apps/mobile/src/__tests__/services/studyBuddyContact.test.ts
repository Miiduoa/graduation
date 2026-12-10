import { prepareDmConversation } from '../../services/dmConversations';
import { getCachedClassmates } from '../../services/postLoginDataRouter';
import { getAnyCachedCourses } from '../../services/puDataCache';
import {
  buddyContactAccess,
  buddyContactFailureMessage,
  buddyMemberSearchRoute,
  resolveBuddyChatRoute,
} from '../../services/studyBuddyContact';
import { getStudyBuddyMatches } from '../../services/studyBuddyEngine';

jest.mock('../../services/dmConversations', () => ({ prepareDmConversation: jest.fn() }));
jest.mock('../../services/puDataCache', () => ({
  getAnyCachedCourses: jest.fn(),
  getAnyCachedGrades: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(async () => null),
}));
jest.mock('../../services/postLoginDataRouter', () => ({
  getCachedClassmates: jest.fn(),
  getCachedCourseRelations: jest.fn(async () => null),
}));
jest.mock('../../services/tronClassClient', () => ({
  getTCSessionUserId: jest.fn(async () => null),
}));
jest.mock('../../services/smartAttendanceEngine', () => ({
  readCourseStudents: jest.fn(async () => []),
}));

const viewer = { uid: 'pu-alice', schoolId: 'pu' };
const peer = { viewerUid: 'pu-alice', schoolId: 'pu', peerUid: 'pu-bob' };
const NO_ACCOUNT = '課程名冊沒有這位同學的 App 帳號，所以不能從這裡直接傳訊息。';
const SAMPLE = '這是示範配對，不是實際同學，無法傳訊息。';
const DENIED = '目前無法與這位同學開啟私訊，請確認登入帳號與所屬學校。';
const FAILED = '暫時無法開啟對話，請檢查網路後再試一次。';

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('buddyContactAccess', () => {
  test('有 App 帳號的學伴，以登入者、學校與對方帳號組成私訊對象', () => {
    expect(buddyContactAccess({ accountUid: 'pu-bob', isSample: false }, viewer)).toEqual({
      allowed: true,
      peer,
    });
  });

  test.each([
    ['名冊同學沒有帳號', { accountUid: null, isSample: false }, viewer, NO_ACCOUNT],
    ['示範配對', { accountUid: null, isSample: true }, viewer, SAMPLE],
    // 就算示範資料帶了帳號欄位，也不能當成實際同學。
    ['示範配對帶有帳號欄位', { accountUid: 'pu-bob', isSample: true }, viewer, SAMPLE],
    // 沒有帳號的原因優先於登入狀態：登入後一樣無法聯絡，不該叫使用者去登入。
    [
      '沒有帳號且未登入',
      { accountUid: null, isSample: false },
      { uid: null, schoolId: 'pu' },
      NO_ACCOUNT,
    ],
    [
      '未登入',
      { accountUid: 'pu-bob', isSample: false },
      { uid: null, schoolId: 'pu' },
      '登入後才能傳訊息給學伴。',
    ],
    [
      '尚未確認學校',
      { accountUid: 'pu-bob', isSample: false },
      { uid: 'pu-alice', schoolId: '' },
      '尚未確認所屬學校，無法開啟私訊。',
    ],
    ['對象是自己', { accountUid: 'pu-alice', isSample: false }, viewer, '這是你自己的帳號。'],
  ])('%s時不允許並說明原因', (_label, match, who, reason) => {
    expect(buddyContactAccess(match, who)).toEqual({ allowed: false, reason });
  });
});

describe('buddyMemberSearchRoute：名冊同學改用名字到同校成員搜尋找人', () => {
  test('名冊同學帶著名冊上的姓名去搜尋，名冊編號不會帶過去', () => {
    const route = buddyMemberSearchRoute({
      accountUid: null,
      isSample: false,
      displayName: ' 林同學 ',
    });
    expect(route).toEqual({ initialQuery: '林同學' });
  });

  test.each([
    ['示範配對沒有可以找的人', { accountUid: null, isSample: true, displayName: '小明' }],
    ['已經有 App 帳號的學伴直接聯絡', { accountUid: 'pu-bob', isSample: false, displayName: '小柏' }],
    ['名冊上沒有姓名', { accountUid: null, isSample: false, displayName: '未提供姓名' }],
    ['姓名是空的', { accountUid: null, isSample: false, displayName: '   ' }],
  ])('%s時不提供搜尋', (_label, match) => {
    expect(buddyMemberSearchRoute(match)).toBeNull();
  });

  test('姓名超過搜尋框上限時只帶前 128 個字', () => {
    const route = buddyMemberSearchRoute({
      accountUid: null,
      isSample: false,
      displayName: '林'.repeat(200),
    });
    expect(route).toEqual({ initialQuery: '林'.repeat(128) });
  });
});

describe('resolveBuddyChatRoute', () => {
  const conversationId = 'dm_pu_pu-alice_pu-bob';

  test('已有對話時帶著對話 id 進入', async () => {
    const signal = new AbortController().signal;
    jest
      .mocked(prepareDmConversation)
      .mockResolvedValue({ conversationId, peerUid: 'pu-bob', exists: true });
    await expect(resolveBuddyChatRoute(peer, signal)).resolves.toEqual({
      peerId: 'pu-bob',
      conversationId,
    });
    expect(prepareDmConversation).toHaveBeenCalledWith(peer, signal);
  });

  test('還沒有對話時只帶對象，不自行建立對話', async () => {
    jest
      .mocked(prepareDmConversation)
      .mockResolvedValue({ conversationId, peerUid: 'pu-bob', exists: false });
    await expect(resolveBuddyChatRoute(peer, new AbortController().signal)).resolves.toEqual({
      peerId: 'pu-bob',
    });
    expect(prepareDmConversation).toHaveBeenCalledTimes(1);
  });

  test('私訊服務拒絕或失敗時原樣回報，不產生路由', async () => {
    const denied = Object.assign(new Error('denied'), { code: 'functions/permission-denied' });
    jest.mocked(prepareDmConversation).mockRejectedValue(denied);
    await expect(resolveBuddyChatRoute(peer, new AbortController().signal)).rejects.toBe(denied);
  });
});

describe('buddyContactFailureMessage', () => {
  test.each([
    [{ code: 'functions/permission-denied' }, DENIED],
    [{ code: 'permission-denied' }, DENIED],
    [{ code: 'functions/unauthenticated' }, DENIED],
    [{ code: 'functions/unavailable' }, FAILED],
    [{ code: 'cancelled' }, FAILED],
    [new TypeError('Network request failed'), FAILED],
    [new Error('尚未確認對話，請再試一次。'), FAILED],
    [null, FAILED],
  ])('%j', (error, message) => {
    expect(buddyContactFailureMessage(error)).toBe(message);
  });
});

describe('配對資料能否對應到 App 帳號', () => {
  const courses = ['資料結構', '統計學', '英文'].map((name, index) => ({
    name,
    dayOfWeek: index + 1,
    periods: [1, 2],
  }));

  beforeEach(() => {
    jest.mocked(getAnyCachedCourses).mockResolvedValue({ courses } as never);
  });

  test('課程名冊的同學只有名冊編號，沒有可私訊的帳號', async () => {
    jest.mocked(getCachedClassmates).mockResolvedValue(
      ['48213', '48214', '48215'].map((id, index) => ({
        id,
        name: `同學${index + 1}`,
        role: 'student',
        avatarUrl: null,
      })) as never,
    );
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(matches.map((match) => match.userId).sort()).toEqual(['48213', '48214', '48215']);
    for (const match of matches) {
      expect(match).toMatchObject({ accountUid: null, isSample: false });
      expect(buddyContactAccess(match, viewer)).toEqual({ allowed: false, reason: NO_ACCOUNT });
      // 能做的是用名冊上的姓名去搜尋，由使用者自己確認是不是本人。
      expect(buddyMemberSearchRoute(match)).toEqual({ initialQuery: match.displayName });
    }
  });

  test('名冊上沒有姓名的同學顯示「未提供姓名」，沒有可以搜尋的名字', async () => {
    jest
      .mocked(getCachedClassmates)
      .mockResolvedValue([{ id: '48213', name: '', role: 'student', avatarUrl: null }] as never);
    const [match] = await getStudyBuddyMatches('pu-alice', '小艾', '資管系');
    expect(match).toMatchObject({ userId: '48213', displayName: '未提供姓名' });
    expect(buddyMemberSearchRoute(match)).toBeNull();
  });

  test('示範模式補上的示範配對會標示為示範，不能聯絡', async () => {
    jest.mocked(getCachedClassmates).mockResolvedValue(null as never);
    jest.spyOn(Math, 'random').mockReturnValue(0.9);
    const matches = await getStudyBuddyMatches('pu-alice', '小艾', '資管系', {
      includeSamples: true,
    });
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) {
      expect(match.userId).toMatch(/^mock_\d+$/);
      expect(match).toMatchObject({ accountUid: null, isSample: true });
      expect(buddyContactAccess(match, viewer)).toEqual({ allowed: false, reason: SAMPLE });
      expect(buddyMemberSearchRoute(match)).toBeNull();
    }
  });
});
