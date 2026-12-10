import React from 'react';
import { Alert, Pressable, RefreshControl, Switch, Text, TouchableOpacity } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { rootNavigateNested2 } from '../app/rootNavigation';
import { StudyBuddyPanel } from '../screens/community/StudyBuddyPanel';
import { CampusSocialNavProvider } from '../screens/social/CampusSocialNavContext';
import {
  listCourseReviews,
  submitCourseReview,
  toggleReviewHelpful,
  type CourseReviewDoc,
} from '../services/campusCourseReviews';
import { earnXP } from '../services/gamificationEngine';
import {
  buildMyStudyProfile,
  createStudyGroup,
  deleteStudyGroup,
  getStudyBuddyRoster,
  getStudyGroups,
  type BuddyMatch,
  type StudyGroup,
} from '../services/studyBuddyEngine';

let mockUser: { uid: string; displayName: string } | null = {
  uid: 'pu-alice',
  displayName: '小艾',
};
let mockProfile: { department?: string | null; displayName?: string | null } | null = null;
let mockSchool: { id: string } | null = { id: 'pu' };
let mockFirebaseMockMode = false;
let mockRosterEnabled = true;
jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: mockUser, profile: mockProfile }),
}));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: mockSchool }) }));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => mockFirebaseMockMode }));
jest.mock('../services/tronClassDataEnabled', () => ({
  isTronClassDataFetchEnabled: () => mockRosterEnabled,
}));
jest.mock('../app/rootNavigation', () => ({ rootNavigateNested2: jest.fn(() => true) }));
jest.mock('../services/dmConversations', () => ({ prepareDmConversation: jest.fn() }));
jest.mock('../services/studyBuddyEngine', () => ({
  UNNAMED_CLASSMATE: '未提供姓名',
  getStudyBuddyRoster: jest.fn(),
  // 和實際的一樣：讀不到名冊是因為沒有玩課雲連線時，錯誤上帶著這個代碼。
  isRosterConnectionError: (error: unknown) =>
    (error as { code?: unknown } | null)?.code === 'study-buddy/roster-needs-connection',
  getStudyGroups: jest.fn(),
  buildMyStudyProfile: jest.fn(),
  createStudyGroup: jest.fn(),
  deleteStudyGroup: jest.fn(),
}));
jest.mock('../services/gamificationEngine', () => ({ earnXP: jest.fn() }));
// 平均與標籤統計用真正的 aggregateReviews；只有讀寫 Firestore 的三個函式換成假的。
jest.mock('../services/campusCourseReviews', () => ({
  ...jest.requireActual('../services/campusCourseReviews'),
  submitCourseReview: jest.fn(),
  listCourseReviews: jest.fn(),
  toggleReviewHelpful: jest.fn(),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const loadRoster = jest.mocked(getStudyBuddyRoster);
/** 名冊讀到的結果；partial 表示有課程的名冊沒有讀到。 */
const roster = (matches: BuddyMatch[], partial = false) => ({ matches, partial });
const loadGroups = jest.mocked(getStudyGroups);
const loadReviews = jest.mocked(listCourseReviews);
const stackNav = { addListener: jest.fn(() => () => {}) };

const UNAVAILABLE = '同學名單尚未開放';
const NO_MATCHES = '目前沒有同修課程的同學';
const MATCHES_FAILED = '同學名單讀取失敗';
const GROUPS_FAILED = '讀書會讀取失敗';
const DEVICE_ONLY =
  '讀書會目前只儲存在這台裝置、你的帳號底下，其他同學還看不到，也無法報名。登出後會從這台裝置清除。';
const NO_ACCOUNT = '課程名冊沒有這位同學的 App 帳號，所以不能從這裡直接傳訊息。';
const REVIEWS_FAILED = '課程評價讀取失敗';
const REVIEWS_DENIED = '這個帳號還不能使用課程評價';
const PARTLY_RATED = '難度、工作量、實用只計入有填這一項的評價。';
const GROUP_SAVE_FAILED = '儲存失敗，讀書會還沒有建立。內容還在，請再試一次。';
const ROSTER_PARTIAL = '有些課程的名冊沒有讀到，名單和同修門數可能不完整。';
const DISCONNECTED = '玩課雲目前沒有連線';
const REVIEW_SLOW =
  '還在送出，還沒有結果；網路不穩時會比較久。可以先關閉視窗：送出後會出現在清單裡，沒送出的話內容會保留。';
const REVIEW_SENDING = '有一則評價還在送出。';
const REVIEW_NOT_SENT = '上一則評價沒有送出。寫好的內容還在「寫課程評價」裡，可以再送一次。';
const REVIEW_SEND_FAILED = '評價還沒有送出，內容已保留。請檢查網路後再試一次。';
const HELPFUL_FAILED = '暫時無法更新「有幫助」，請稍後再試一次。';
const READING_REVIEWS = '正在讀取課程評價';
const NO_REVIEWS = '還沒有課程評價';
const WRITE_REVIEW = '寫課程評價';

/** 課程名冊上的同學：引擎只給姓名與同修的課，沒有分數、系所或推估的資料。 */
function buddy(change: Partial<BuddyMatch> = {}): BuddyMatch {
  return {
    userId: '48213',
    accountUid: null,
    isSample: false,
    displayName: '小柏',
    department: '',
    matchScore: null,
    matchReasons: [],
    reasons: [],
    sharedCourses: ['資料結構'],
    complementarySubjects: [],
    complementaryPairs: [],
    commonFreeSlots: [],
    commonTimeSlots: [],
    compatibility: null,
    ...change,
  };
}

/** 示範配對：整筆都是示範資料，才有分數、系所與配對理由。 */
function sample(change: Partial<BuddyMatch> = {}): BuddyMatch {
  return buddy({
    userId: 'mock_0',
    isSample: true,
    displayName: '小明',
    department: '資管系',
    matchScore: 82,
    reasons: ['共同修習 2 門課'],
    complementaryPairs: [{ subject: '統計', iCanHelp: true, theyCanHelp: false }] as never,
    compatibility: 'excellent',
    ...change,
  });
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
    location: '圖書館討論室',
    style: 'collaborative',
    createdAt: 1,
    isActive: true,
    ...change,
  };
}

function review(change: Partial<CourseReviewDoc> = {}): CourseReviewDoc {
  return {
    id: 'r1',
    courseCode: 'CSIE2001',
    courseName: '演算法',
    rating: 4,
    difficulty: 3,
    workload: 0,
    usefulness: 5,
    comment: '作業多但學得到東西',
    sentiment: 'positive',
    sentimentScore: 0.3,
    tags: ['必修'],
    authorUid: null,
    anonymous: true,
    aliasSnapshot: '匿名同學',
    helpful: 2,
    helpfulBy: [],
    ...change,
  };
}

function denied() {
  return Object.assign(new Error('Missing or insufficient permissions.'), {
    code: 'permission-denied',
  });
}

/** 讀不到名冊是因為沒有玩課雲連線。 */
function disconnected() {
  return Object.assign(new Error('course rosters unavailable'), {
    code: 'study-buddy/roster-needs-connection',
  });
}

/** 一個由測試決定何時完成或失敗的讀寫。 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderPanel() {
  return render(
    <CampusSocialNavProvider navigation={stackNav as never}>
      <StudyBuddyPanel />
    </CampusSocialNavProvider>,
  );
}

/** 換成另一個帳號登入（同一台裝置）。 */
function switchAccount(view: ReturnType<typeof renderPanel>, uid: string, displayName: string) {
  mockUser = { uid, displayName };
  view.rerender(
    <CampusSocialNavProvider navigation={stackNav as never}>
      <StudyBuddyPanel />
    </CampusSocialNavProvider>,
  );
}

/** 下拉重新整理；回傳的 promise 在重新整理結束時完成。 */
function pullToRefresh(view: ReturnType<typeof renderPanel>) {
  let refresh!: Promise<void>;
  act(() => {
    refresh = view.UNSAFE_getByType(RefreshControl).props.onRefresh();
  });
  return refresh;
}

/** 開啟面板並等到學習檔案出現，代表第一次讀取已經結束。 */
async function openPanel() {
  const view = render(
    <CampusSocialNavProvider navigation={stackNav as never}>
      <StudyBuddyPanel />
    </CampusSocialNavProvider>,
  );
  // 學習檔案用帳號資料裡的顯示名稱；沒有登入或沒有名稱時用「同學」稱呼。
  const shownName =
    mockProfile?.displayName?.trim() || mockUser?.displayName?.trim() || '同學';
  await waitFor(() => expect(view.getByText(shownName)).toBeTruthy());
  await waitFor(() => expect(loadGroups).toHaveBeenCalled());
  return view;
}

async function openGroupTab() {
  const view = await openPanel();
  fireEvent.press(view.getByText('讀書會'));
  await waitFor(() => expect(view.getByText(DEVICE_ONLY)).toBeTruthy());
  return view;
}

/** 開啟課程評價分頁，等到 settled 指定的文字出現。 */
async function openReviewTab(settled: string) {
  const view = await openPanel();
  fireEvent.press(view.getByText('課程評價'));
  await waitFor(() => expect(view.getByText(settled)).toBeTruthy());
  return view;
}

type View = Awaited<ReturnType<typeof openPanel>>;

/** 開啟「建立讀書會」視窗並填好必填的兩欄。 */
function fillGroupForm(view: View) {
  fireEvent.press(view.getByText('建立讀書會'));
  fireEvent.changeText(view.getByPlaceholderText('例：演算法戰隊'), '統計學共讀');
  fireEvent.changeText(view.getByPlaceholderText('例：演算法'), '統計學');
}

async function submitGroupForm(view: View) {
  await act(async () => {
    fireEvent.press(view.getAllByRole('button', { name: '建立讀書會' }).pop()!);
  });
}

/** 開啟「寫課程評價」視窗並填好課程名稱與整體評分。 */
function fillReviewForm(view: View) {
  fireEvent.press(view.getByText(WRITE_REVIEW));
  fireEvent.changeText(view.getByPlaceholderText('例：程式設計（一）'), '統計學');
  fireEvent.press(view.getByRole('radio', { name: '整體評分 4 顆星' }));
}

async function submitReviewForm(view: View) {
  await act(async () => {
    fireEvent.press(view.getByRole('button', { name: '送出評價' }));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockUser = { uid: 'pu-alice', displayName: '小艾' };
  mockProfile = null;
  mockSchool = { id: 'pu' };
  mockFirebaseMockMode = false;
  mockRosterEnabled = true;
  loadRoster.mockResolvedValue(roster([]));
  loadGroups.mockResolvedValue([]);
  loadReviews.mockResolvedValue([]);
  jest.mocked(buildMyStudyProfile).mockImplementation(
    async (userId, displayName, department) =>
      ({
        userId,
        displayName,
        department,
        courses: [],
        strengths: [],
        weaknesses: [],
        availableSlots: [],
        studyStyle: {
          preferGroup: true,
          preferQuiet: true,
          preferOnline: false,
          preferTeaching: false,
          preferLearning: false,
        },
        isPublic: true,
        lastActive: 0,
      }) as never,
  );
});

afterEach(() => {
  // 這個面板不再用提示視窗回報任何結果：成功、失敗、輸入不完整都留在畫面上說明。
  expect(Alert.alert).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

describe('同修同學：名冊同學的卡片只列名冊上有的事', () => {
  test('只有姓名與同修的課，沒有分數、相配程度、系所或互補科目', async () => {
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());

    expect(view.getByText('同修 1 門課')).toBeTruthy();
    expect(view.getByText('資料結構')).toBeTruthy();
    expect(view.queryByText('示範資料')).toBeNull();
    expect(view.queryByLabelText(/配對分數/)).toBeNull();
    expect(view.queryByText(/極相配|相配|尚可/)).toBeNull();
    expect(view.queryByText('互補科目')).toBeNull();
    expect(view.queryByText('同班同學')).toBeNull();
  });

  test('名冊沒有註明課程時照實說明，不補課程名稱', async () => {
    loadRoster.mockResolvedValue(roster([buddy({ sharedCourses: [] })]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(view.getByText('同班同學，名冊沒有註明是哪一門課')).toBeTruthy();
    expect(view.queryByText(/同修 \d+ 門課/)).toBeNull();
  });

  test('同修超過四門時列出前四門，並說明另有幾門', async () => {
    loadRoster.mockResolvedValue(roster([
      buddy({ sharedCourses: ['資料結構', '統計學', '演算法', '線性代數', '作業系統', '微積分'] }),
    ]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('同修 6 門課')).toBeTruthy());
    expect(view.getByText('線性代數')).toBeTruthy();
    expect(view.queryByText('作業系統')).toBeNull();
    expect(view.getByText('另有 2 門')).toBeTruthy();
  });

  test('學伴資訊卡片不是沒有實際動作的點按區', async () => {
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    // 卡片只呈現資訊，能按的只有下方的按鈕：姓名不在任何可點按的元件裡。
    for (const pressable of [TouchableOpacity, Pressable]) {
      const enclosing = view
        .UNSAFE_queryAllByType(pressable as never)
        .filter((node) =>
          node.findAllByType(Text).some((child) => child.props.children === '小柏'),
        );
      expect(enclosing).toHaveLength(0);
    }
  });

  test('不放按不下去的「聯絡學伴」：說明原因，並可用名字到同校成員搜尋找人', async () => {
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());

    expect(view.getByText(NO_ACCOUNT)).toBeTruthy();
    expect(view.queryByText('聯絡學伴')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '用名字在同校成員裡尋找 小柏' }));
    expect(rootNavigateNested2).toHaveBeenCalledTimes(1);
    expect(rootNavigateNested2).toHaveBeenCalledWith('我的', '訊息', 'FriendSearch', {
      initialQuery: '小柏',
    });
  });

  test('清單上方說明名冊同學有幾位、怎麼排', async () => {
    loadRoster.mockResolvedValue(roster([
      buddy(),
      buddy({ userId: '48214', displayName: '小陳' }),
    ]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小陳')).toBeTruthy());
    expect(
      view.getByText('課程名冊上的同學共 2 位，同修越多門課的排越前面。'),
    ).toBeTruthy();
  });

  test('名冊同學很多時先列 20 位，按了才再列下一批，並說明還有幾位', async () => {
    loadRoster.mockResolvedValue(roster(
      Array.from({ length: 45 }, (_, index) =>
        buddy({ userId: String(50000 + index), displayName: `同學${index + 1}號` }),
      ),
    ));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('同學1號')).toBeTruthy());
    expect(view.getByText('課程名冊上的同學共 45 位，同修越多門課的排越前面。')).toBeTruthy();
    expect(view.getByText('同學20號')).toBeTruthy();
    expect(view.queryByText('同學21號')).toBeNull();

    fireEvent.press(view.getByText('再顯示 20 位（還有 25 位）'));
    expect(view.getByText('同學40號')).toBeTruthy();
    expect(view.queryByText('同學41號')).toBeNull();

    fireEvent.press(view.getByText('再顯示 5 位（還有 5 位）'));
    expect(view.getByText('同學45號')).toBeTruthy();
    expect(view.queryByText(/再顯示/)).toBeNull();
  });
});

describe('同修同學：示範配對只給示範帳號與示範模式', () => {
  test('正式帳號不要求示範配對', async () => {
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(loadRoster).toHaveBeenCalledWith('pu-alice', '小艾', '', { includeSamples: false });
  });

  test('示範帳號要求示範配對；卡片標示示範資料，分數與相配程度只出現在這裡', async () => {
    mockUser = { uid: 'demo_student', displayName: '小艾' };
    loadRoster.mockResolvedValue(roster([
      sample(),
      sample({ userId: 'mock_1', displayName: '小華', department: '資工系', matchScore: 55, compatibility: 'good' }),
    ]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小明')).toBeTruthy());
    expect(loadRoster).toHaveBeenCalledWith('demo_student', '小艾', '', { includeSamples: true });
    // 每張示範卡片各有一個標示。
    expect(view.getAllByText('示範資料')).toHaveLength(2);
    expect(view.getByLabelText('示範配對分數 82')).toBeTruthy();
    expect(view.getByText('極相配')).toBeTruthy();
    expect(view.getByText('資管系')).toBeTruthy();
    // 示範配對的理由照引擎給的列出。
    expect(view.getAllByText('共同修習 2 門課')).toHaveLength(2);
    expect(view.getByLabelText('示範配對分數 55')).toBeTruthy();
    expect(view.getByText('相配')).toBeTruthy();
    expect(view.getByText('以下是示範資料，不是實際同學。')).toBeTruthy();
    // 示範配對沒有可以找的人。
    expect(view.queryByText('用名字尋找這位同學')).toBeNull();
  });

  test('沒有後端的示範模式也要求示範配對', async () => {
    mockFirebaseMockMode = true;
    await openPanel();
    expect(loadRoster).toHaveBeenCalledWith('pu-alice', '小艾', '', { includeSamples: true });
  });

  test('同一份清單裡只標示示範配對，並說明哪些是示範資料', async () => {
    mockUser = { uid: 'demo_student', displayName: '小艾' };
    loadRoster.mockResolvedValue(roster([buddy(), sample()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小明')).toBeTruthy());
    expect(view.getByText('小柏')).toBeTruthy();
    expect(view.getAllByText('示範資料')).toHaveLength(1);
    expect(view.getAllByLabelText(/示範配對分數/)).toHaveLength(1);
    expect(
      view.getByText('課程名冊上的同學共 1 位，同修越多門課的排越前面。其餘是示範資料。'),
    ).toBeTruthy();
  });

  test('示範模式沒有連接學校通訊錄，名冊同學不提供用名字尋找', async () => {
    mockFirebaseMockMode = true;
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(view.getByText(NO_ACCOUNT)).toBeTruthy();
    expect(view.queryByText('用名字尋找這位同學')).toBeNull();
  });
});

describe('同修同學：尚未開放、沒有資料與讀取失敗分開呈現', () => {
  test('這個版本沒有開啟課程連線時，說明尚未開放', async () => {
    mockRosterEnabled = false;
    const view = await openPanel();
    expect(view.getByText(UNAVAILABLE)).toBeTruthy();
    expect(
      view.getByText('名單來自玩課雲的課程名冊，此版本尚未開啟玩課雲課程連線。'),
    ).toBeTruthy();
    expect(view.queryByText(NO_MATCHES)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });

  test('已開啟課程連線但沒有同修課程的同學時，說明名單來源與下一步', async () => {
    const view = await openPanel();
    expect(view.getByText(NO_MATCHES)).toBeTruthy();
    expect(
      view.getByText('名單來自玩課雲的課程名冊。連接玩課雲並讀取課程後，再下拉重新整理。'),
    ).toBeTruthy();
    expect(view.queryByText(UNAVAILABLE)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });

  test('課程連線沒有開啟但已有配對時照常顯示配對', async () => {
    mockRosterEnabled = false;
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(view.queryByText(UNAVAILABLE)).toBeNull();
  });

  test('讀取失敗時顯示失敗並保留重試，不寫成沒有資料', async () => {
    loadRoster.mockRejectedValueOnce(new Error('roster unavailable'));
    const view = await openPanel();
    expect(view.getByText(MATCHES_FAILED)).toBeTruthy();
    expect(view.queryByText(NO_MATCHES)).toBeNull();
    expect(view.queryByText(UNAVAILABLE)).toBeNull();

    loadRoster.mockResolvedValueOnce(roster([buddy()]));
    fireEvent.press(view.getByRole('button', { name: '再試一次' }));
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(loadRoster).toHaveBeenCalledTimes(2);
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });

  test('重試後仍然失敗時繼續顯示失敗', async () => {
    loadRoster.mockRejectedValue(new Error('roster unavailable'));
    const view = await openPanel();
    fireEvent.press(view.getByRole('button', { name: '再試一次' }));
    await waitFor(() => expect(loadRoster).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.getByText(MATCHES_FAILED)).toBeTruthy());
    expect(view.queryByText(NO_MATCHES)).toBeNull();
  });

  test('重新整理後讀取失敗時，不留著上一次讀到的名單', async () => {
    loadRoster.mockResolvedValueOnce(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());

    // 換帳號會重新讀取；這次讀不到。
    loadRoster.mockRejectedValueOnce(new Error('roster unavailable'));
    mockUser = { uid: 'pu-bob', displayName: '小艾' };
    view.rerender(
      <CampusSocialNavProvider navigation={stackNav as never}>
        <StudyBuddyPanel />
      </CampusSocialNavProvider>,
    );
    await waitFor(() => expect(view.getByText(MATCHES_FAILED)).toBeTruthy());
    expect(view.queryByText('小柏')).toBeNull();
  });

  test('下拉重新整理時保留已經讀到的名單，不換成讀取中', async () => {
    loadRoster.mockResolvedValueOnce(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());

    const reading = deferred<ReturnType<typeof roster>>();
    loadRoster.mockImplementationOnce(() => reading.promise);
    const refresh = pullToRefresh(view);
    await waitFor(() => expect(loadRoster).toHaveBeenCalledTimes(2));
    expect(view.getByText('小柏')).toBeTruthy();
    expect(view.queryByLabelText('讀取中')).toBeNull();

    await act(async () => {
      reading.resolve(roster([buddy({ userId: '48214', displayName: '小陳' })]));
      await refresh;
    });
    expect(view.getByText('小陳')).toBeTruthy();
    expect(view.queryByText('小柏')).toBeNull();
  });

  test('換帳號後還沒讀完時顯示讀取中，不留著上一個帳號的名單與檔案；這時下拉重新整理也一樣', async () => {
    loadRoster.mockResolvedValueOnce(roster([buddy()]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());

    const reading = deferred<ReturnType<typeof roster>>();
    loadRoster.mockImplementation(() => reading.promise);
    switchAccount(view, 'pu-bob', '小波');
    expect(view.getByLabelText('讀取中')).toBeTruthy();
    expect(view.queryByText('小柏')).toBeNull();
    expect(view.queryByText('小艾')).toBeNull();

    const refresh = pullToRefresh(view);
    expect(view.getByLabelText('讀取中')).toBeTruthy();
    expect(view.queryByText('小柏')).toBeNull();

    await act(async () => {
      reading.resolve(roster([buddy({ userId: '48214', displayName: '小陳' })]));
      await refresh;
    });
    expect(view.getByText('小陳')).toBeTruthy();
    expect(view.getByText('小波')).toBeTruthy();
    expect(view.queryByLabelText('讀取中')).toBeNull();
  });

  test('有課程的名冊沒讀到時，說明名單可能不完整，同修門數寫成「至少」，不寫成確定的數字', async () => {
    loadRoster.mockResolvedValue(
      roster([buddy({ sharedCourses: ['資料結構', '統計學'] }), buddy({ userId: '48214', displayName: '小陳' })], true),
    );
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(
      view.getByText(`目前讀到課程名冊上的同學 2 位，同修越多門課的排越前面。${ROSTER_PARTIAL}`),
    ).toBeTruthy();
    expect(view.queryByText(/課程名冊上的同學共/)).toBeNull();
    expect(view.getByText('至少同修 2 門課')).toBeTruthy();
    expect(view.getByText('至少同修 1 門課')).toBeTruthy();
  });

  test('每一門課的名冊都讀到時，人數與同修門數照實寫，不加「至少」', async () => {
    loadRoster.mockResolvedValue(roster([buddy({ sharedCourses: ['資料結構', '統計學'] })]));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('同修 2 門課')).toBeTruthy());
    expect(view.getByText('課程名冊上的同學共 1 位，同修越多門課的排越前面。')).toBeTruthy();
    expect(view.queryByText(/至少/)).toBeNull();
    expect(view.queryByText(new RegExp(ROSTER_PARTIAL))).toBeNull();
  });

  test('名冊不完整、又補了示範配對時，兩件事都說明', async () => {
    mockUser = { uid: 'demo_student', displayName: '小艾' };
    loadRoster.mockResolvedValue(roster([buddy(), sample()], true));
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(
      view.getByText(
        `目前讀到課程名冊上的同學 1 位，同修越多門課的排越前面。${ROSTER_PARTIAL}其餘是示範資料。`,
      ),
    ).toBeTruthy();
  });

  test('沒有玩課雲連線而讀不到名冊時，請使用者重新連接；不說成沒有同學，也不放沒有用的重試', async () => {
    loadRoster.mockRejectedValue(disconnected());
    const view = await openPanel();
    expect(view.getByText(DISCONNECTED)).toBeTruthy();
    expect(
      view.getByText('讀不到課程名冊，還不知道有沒有同修課程的同學。重新連接玩課雲後，再下拉重新整理。'),
    ).toBeTruthy();
    expect(view.queryByText(NO_MATCHES)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
    expect(view.queryByRole('button', { name: '再試一次' })).toBeNull();
  });

  test('重新連接之後下拉重新整理，名單就出現', async () => {
    loadRoster.mockRejectedValueOnce(disconnected());
    const view = await openPanel();
    expect(view.getByText(DISCONNECTED)).toBeTruthy();

    loadRoster.mockResolvedValueOnce(roster([buddy()]));
    await act(async () => {
      await pullToRefresh(view);
    });
    expect(view.getByText('小柏')).toBeTruthy();
    expect(view.queryByText(DISCONNECTED)).toBeNull();
  });

  test('這個版本沒有開啟課程連線時，讀不到名冊仍說明尚未開放，不叫人去連接', async () => {
    mockRosterEnabled = false;
    loadRoster.mockRejectedValue(disconnected());
    const view = await openPanel();
    expect(view.getByText(UNAVAILABLE)).toBeTruthy();
    expect(view.queryByText(DISCONNECTED)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });

  test('配對讀取失敗不影響讀書會分頁', async () => {
    loadRoster.mockRejectedValue(new Error('roster unavailable'));
    loadGroups.mockResolvedValue([group()]);
    const view = await openGroupTab();
    expect(view.getByText('演算法戰隊')).toBeTruthy();
    expect(view.queryByText(GROUPS_FAILED)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });
});

describe('讀書會：只存在這台裝置的這個帳號底下，沒有申請加入', () => {
  test('只讀登入帳號自己的讀書會；卡片列時間與地點，沒有人數、名額與申請加入', async () => {
    loadGroups.mockResolvedValue([group()]);
    const view = await openGroupTab();
    expect(loadGroups).toHaveBeenCalledWith('pu-alice');
    expect(view.getByText('演算法戰隊')).toBeTruthy();
    expect(view.getByText('演算法')).toBeTruthy();
    expect(view.getByText('週三 14:00-16:00')).toBeTruthy();
    expect(view.getByText('圖書館討論室')).toBeTruthy();
    // 沒有其他人能加入，不顯示「1 / 6 成員」這種名額。
    expect(view.queryByText(/成員/)).toBeNull();
    expect(view.queryByText('申請加入')).toBeNull();
  });

  test('沒有填地點的讀書會不顯示地點', async () => {
    loadGroups.mockResolvedValue([group({ location: '' })]);
    const view = await openGroupTab();
    expect(view.getByText('週三 14:00-16:00')).toBeTruthy();
    expect(view.queryByText('圖書館討論室')).toBeNull();
  });

  test('還沒有讀書會時引導建立，同樣說明只存在這台裝置', async () => {
    const view = await openGroupTab();
    expect(view.getByText('暫無讀書會')).toBeTruthy();
    expect(view.getByText('點下方的「建立讀書會」建立第一場。')).toBeTruthy();
    expect(view.getByText('建立讀書會')).toBeTruthy();
  });

  test('沒有登入時不列讀書會，也不開放建立', async () => {
    mockUser = null;
    const view = await openPanel();
    expect(loadGroups).toHaveBeenCalledWith(null);
    fireEvent.press(view.getByText('讀書會'));
    await waitFor(() => expect(view.getByText('登入後才能建立讀書會')).toBeTruthy());
    expect(view.queryByText('建立讀書會')).toBeNull();
    expect(view.queryByText('暫無讀書會')).toBeNull();
    expect(view.queryByText(DEVICE_ONLY)).toBeNull();
  });

  test('讀取失敗時顯示失敗並保留重試，不寫成沒有讀書會', async () => {
    loadRoster.mockResolvedValue(roster([buddy()]));
    loadGroups.mockRejectedValueOnce(new Error('storage unavailable'));
    const view = await openPanel();
    // 讀書會讀取失敗不影響同修同學分頁：名單照常顯示，也不算名單讀取失敗。
    expect(view.getByText('小柏')).toBeTruthy();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();

    fireEvent.press(view.getByText('讀書會'));
    await waitFor(() => expect(view.getByText(GROUPS_FAILED)).toBeTruthy());
    expect(view.queryByText('暫無讀書會')).toBeNull();
    // 讀不到既有讀書會時先不開放建立，避免送出後才失敗。
    expect(view.queryByText('建立讀書會')).toBeNull();

    loadGroups.mockResolvedValueOnce([group()]);
    fireEvent.press(view.getByRole('button', { name: '再試一次' }));
    await waitFor(() => expect(view.getByText('演算法戰隊')).toBeTruthy());
    expect(view.queryByText(GROUPS_FAILED)).toBeNull();
    expect(view.getByText('建立讀書會')).toBeTruthy();
    expect(loadGroups).toHaveBeenCalledTimes(2);
    // 只重讀讀書會，不連帶重讀同學名單。
    expect(loadRoster).toHaveBeenCalledTimes(1);
  });

  test('同學名單還在讀取時，讀書會照常讀取與顯示', async () => {
    loadRoster.mockImplementation(() => new Promise(() => {}));
    loadGroups.mockResolvedValue([group()]);
    const view = renderPanel();
    fireEvent.press(view.getByText('讀書會'));
    await waitFor(() => expect(view.getByText('演算法戰隊')).toBeTruthy());
    expect(view.queryByLabelText('讀取中')).toBeNull();
  });

  test('讀書會還在讀取時顯示讀取中，不先說成沒有讀書會', async () => {
    const reading = deferred<StudyGroup[]>();
    loadGroups.mockImplementation(() => reading.promise);
    const view = renderPanel();
    fireEvent.press(view.getByText('讀書會'));
    expect(view.getByLabelText('讀取中')).toBeTruthy();
    expect(view.queryByText('暫無讀書會')).toBeNull();

    await act(async () => {
      reading.resolve([group()]);
    });
    expect(view.getByText('演算法戰隊')).toBeTruthy();
  });

  test('建立之前送出、之後才回來的讀取，不會把剛建立的讀書會蓋掉', async () => {
    const created = group({ id: 'sg_1790000000001', name: '統計學共讀', courseName: '統計學' });
    jest.mocked(createStudyGroup).mockResolvedValue(created);
    const view = await openGroupTab();

    // 下拉重新整理讀到一半（讀到的還是建立之前的清單）。
    const reading = deferred<StudyGroup[]>();
    loadGroups.mockImplementationOnce(() => reading.promise);
    const refresh = pullToRefresh(view);
    await waitFor(() => expect(loadGroups).toHaveBeenCalledTimes(2));

    fillGroupForm(view);
    await submitGroupForm(view);
    await waitFor(() => expect(view.getByText('統計學共讀')).toBeTruthy());

    await act(async () => {
      reading.resolve([]);
      await refresh;
    });
    expect(view.getByText('統計學共讀')).toBeTruthy();
    expect(view.queryByText('暫無讀書會')).toBeNull();
  });

  test('建立後關閉視窗，在畫面上說明已儲存在這台裝置；沒填的地點與代碼不替使用者補上', async () => {
    const created = group({ id: 'sg_1790000000001', name: '統計學共讀', courseName: '統計學' });
    jest.mocked(createStudyGroup).mockResolvedValue(created);
    const view = await openGroupTab();

    fillGroupForm(view);
    await submitGroupForm(view);

    expect(createStudyGroup).toHaveBeenCalledWith(
      '統計學',
      '',
      '統計學共讀',
      'pu-alice',
      '小艾',
      [{ dayOfWeek: 3, startHour: 14, endHour: 16 }],
      '',
      'collaborative',
    );
    await waitFor(() => expect(view.getByText('「統計學共讀」已儲存在這台裝置。')).toBeTruthy());
    expect(view.queryByText(/已上架/)).toBeNull();
    // 視窗已關閉，新的讀書會出現在清單裡。
    expect(view.queryByPlaceholderText('例：演算法戰隊')).toBeNull();
    expect(view.getByText('統計學共讀')).toBeTruthy();
    expect(view.queryByText('暫無讀書會')).toBeNull();
  });

  test('建立失敗時視窗不關、填好的內容還在，說明還沒有建立；再送一次成功', async () => {
    jest.mocked(createStudyGroup).mockRejectedValueOnce(new Error('storage unavailable'));
    const view = await openGroupTab();

    fillGroupForm(view);
    fireEvent.changeText(view.getByPlaceholderText('例：圖書館討論室'), '主顧樓 301');
    await submitGroupForm(view);

    expect(view.getByText(GROUP_SAVE_FAILED)).toBeTruthy();
    // 不把程式內部的錯誤訊息拿給使用者看。
    expect(view.queryByText(/storage unavailable/)).toBeNull();
    expect(view.getByDisplayValue('統計學共讀')).toBeTruthy();
    expect(view.getByDisplayValue('統計學')).toBeTruthy();
    expect(view.getByDisplayValue('主顧樓 301')).toBeTruthy();
    expect(view.queryByText(/已儲存在這台裝置/)).toBeNull();

    jest
      .mocked(createStudyGroup)
      .mockResolvedValueOnce(group({ id: 'sg_1790000000001', name: '統計學共讀' }));
    await submitGroupForm(view);
    expect(createStudyGroup).toHaveBeenCalledTimes(2);
    expect(jest.mocked(createStudyGroup).mock.calls[1][6]).toBe('主顧樓 301');
    await waitFor(() => expect(view.getByText('「統計學共讀」已儲存在這台裝置。')).toBeTruthy());
    expect(view.queryByPlaceholderText('例：演算法戰隊')).toBeNull();
    expect(view.queryByText(GROUP_SAVE_FAILED)).toBeNull();
    // 建立成功之後表單才清空。
    fireEvent.press(view.getByText('建立讀書會'));
    expect(view.queryByDisplayValue('統計學共讀')).toBeNull();
    expect(view.queryByDisplayValue('主顧樓 301')).toBeNull();
  });

  test('必填欄位沒填時在視窗裡說明，不送出', async () => {
    const view = await openGroupTab();
    fireEvent.press(view.getByText('建立讀書會'));
    await submitGroupForm(view);
    expect(view.getByText('請填寫讀書會名稱與課程名稱。')).toBeTruthy();
    expect(createStudyGroup).not.toHaveBeenCalled();
  });

  test('結束時間沒有晚於開始時間時在視窗裡說明，不送出', async () => {
    const view = await openGroupTab();
    fillGroupForm(view);
    fireEvent.press(view.getByRole('button', { name: '結束時間提早一小時' }));
    fireEvent.press(view.getByRole('button', { name: '結束時間提早一小時' }));
    expect(view.getByLabelText('結束時間 14:00')).toBeTruthy();
    await submitGroupForm(view);
    expect(view.getByText('結束時間要晚於開始時間。')).toBeTruthy();
    expect(createStudyGroup).not.toHaveBeenCalled();

    // 改正後錯誤訊息消失，照填的時間送出。
    jest.mocked(createStudyGroup).mockResolvedValueOnce(group({ name: '統計學共讀' }));
    fireEvent.press(view.getByRole('button', { name: '結束時間延後一小時' }));
    fireEvent.press(view.getByRole('radio', { name: '週五' }));
    fireEvent.press(view.getByRole('radio', { name: '討論式' }));
    await submitGroupForm(view);
    expect(jest.mocked(createStudyGroup).mock.calls[0].slice(5)).toEqual([
      [{ dayOfWeek: 5, startHour: 14, endHour: 15 }],
      '',
      'discussion',
    ]);
  });

  test('關閉視窗後重新開啟，沒送出的內容還在，上次的錯誤訊息不留著', async () => {
    const view = await openGroupTab();
    fireEvent.press(view.getByText('建立讀書會'));
    fireEvent.changeText(view.getByPlaceholderText('例：演算法戰隊'), '統計學共讀');
    await submitGroupForm(view);
    expect(view.getByText('請填寫讀書會名稱與課程名稱。')).toBeTruthy();

    fireEvent.press(view.getByRole('button', { name: '關閉' }));
    await waitFor(() => expect(view.queryByPlaceholderText('例：演算法戰隊')).toBeNull());
    fireEvent.press(view.getByText('建立讀書會'));
    expect(view.getByDisplayValue('統計學共讀')).toBeTruthy();
    expect(view.queryByText('請填寫讀書會名稱與課程名稱。')).toBeNull();
  });

  test('換帳號之後，上一個帳號沒送出的內容不會留在表單裡', async () => {
    const view = await openGroupTab();
    fireEvent.press(view.getByText('建立讀書會'));
    fireEvent.changeText(view.getByPlaceholderText('例：演算法戰隊'), '統計學共讀');
    fireEvent.press(view.getByRole('button', { name: '關閉' }));

    mockUser = { uid: 'pu-bob', displayName: '小柏' };
    view.rerender(
      <CampusSocialNavProvider navigation={stackNav as never}>
        <StudyBuddyPanel />
      </CampusSocialNavProvider>,
    );
    await waitFor(() => expect(loadGroups).toHaveBeenCalledWith('pu-bob'));
    await waitFor(() => expect(view.getByText('建立讀書會')).toBeTruthy());
    fireEvent.press(view.getByText('建立讀書會'));
    expect(view.queryByDisplayValue('統計學共讀')).toBeNull();
  });
});

describe('讀書會：可以從這台裝置刪除', () => {
  test('先確認再刪除；刪除後從清單消失，並說明已從這台裝置刪除', async () => {
    loadGroups.mockResolvedValue([group(), group({ id: 'sg_2', name: '統計學共讀' })]);
    jest.mocked(deleteStudyGroup).mockResolvedValue(undefined);
    const view = await openGroupTab();

    fireEvent.press(view.getByRole('button', { name: '刪除讀書會 演算法戰隊' }));
    expect(view.getByText('要刪除「演算法戰隊」嗎？只會從這台裝置移除。')).toBeTruthy();
    expect(deleteStudyGroup).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '確定刪除讀書會 演算法戰隊' }));
    });
    expect(deleteStudyGroup).toHaveBeenCalledTimes(1);
    expect(deleteStudyGroup).toHaveBeenCalledWith('pu-alice', 'sg_1790000000000');
    await waitFor(() => expect(view.queryByText('演算法戰隊')).toBeNull());
    expect(view.getByText('「演算法戰隊」已從這台裝置刪除。')).toBeTruthy();
    expect(view.getByText('統計學共讀')).toBeTruthy();
  });

  test('刪除之前送出、之後才回來的讀取，不會把刪掉的讀書會帶回來', async () => {
    loadGroups.mockResolvedValueOnce([group()]);
    jest.mocked(deleteStudyGroup).mockResolvedValue(undefined);
    const view = await openGroupTab();

    // 下拉重新整理讀到一半（讀到的還是刪除之前的清單）。
    const reading = deferred<StudyGroup[]>();
    loadGroups.mockImplementationOnce(() => reading.promise);
    const refresh = pullToRefresh(view);
    await waitFor(() => expect(loadGroups).toHaveBeenCalledTimes(2));

    fireEvent.press(view.getByRole('button', { name: '刪除讀書會 演算法戰隊' }));
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '確定刪除讀書會 演算法戰隊' }));
    });
    await waitFor(() => expect(view.queryByText('演算法戰隊')).toBeNull());

    await act(async () => {
      reading.resolve([group()]);
      await refresh;
    });
    expect(view.queryByText('演算法戰隊')).toBeNull();
    expect(view.getByText('暫無讀書會')).toBeTruthy();
  });

  test('取消就不刪除', async () => {
    loadGroups.mockResolvedValue([group()]);
    const view = await openGroupTab();
    fireEvent.press(view.getByRole('button', { name: '刪除讀書會 演算法戰隊' }));
    fireEvent.press(view.getByRole('button', { name: '取消，不刪除' }));
    expect(view.queryByText('要刪除「演算法戰隊」嗎？只會從這台裝置移除。')).toBeNull();
    expect(view.getByText('演算法戰隊')).toBeTruthy();
    expect(deleteStudyGroup).not.toHaveBeenCalled();
  });

  test('刪除失敗時讀書會還在，說明沒有刪除成功，可以再試一次', async () => {
    loadGroups.mockResolvedValue([group()]);
    jest.mocked(deleteStudyGroup).mockRejectedValueOnce(new Error('disk full'));
    const view = await openGroupTab();
    fireEvent.press(view.getByRole('button', { name: '刪除讀書會 演算法戰隊' }));
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '確定刪除讀書會 演算法戰隊' }));
    });
    expect(view.getByText('沒有刪除成功，請再試一次。')).toBeTruthy();
    expect(view.queryByText(/disk full/)).toBeNull();
    expect(view.getByText('演算法戰隊')).toBeTruthy();
    expect(view.queryByText(/已從這台裝置刪除/)).toBeNull();

    jest.mocked(deleteStudyGroup).mockResolvedValueOnce(undefined);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '確定刪除讀書會 演算法戰隊' }));
    });
    expect(deleteStudyGroup).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(view.queryByText('演算法戰隊')).toBeNull());
    expect(view.getByText('暫無讀書會')).toBeTruthy();
  });
});

describe('課程評價：讀取失敗、沒有評價與篩選不到分開呈現', () => {
  test('讀取失敗時顯示失敗並可重試，不寫成還沒有評價，也不開放撰寫', async () => {
    loadReviews.mockRejectedValueOnce(new Error('network down'));
    const view = await openReviewTab(REVIEWS_FAILED);
    expect(loadReviews).toHaveBeenCalledWith('pu', { lim: 60 });
    expect(view.getByText('暫時無法取得課程評價，還不知道有沒有評價。')).toBeTruthy();
    expect(view.queryByText(NO_REVIEWS)).toBeNull();
    expect(view.queryByText(WRITE_REVIEW)).toBeNull();

    loadReviews.mockResolvedValueOnce([review()]);
    fireEvent.press(view.getByRole('button', { name: '再試一次' }));
    await waitFor(() => expect(view.getByText('作業多但學得到東西')).toBeTruthy());
    expect(view.queryByText(REVIEWS_FAILED)).toBeNull();
    expect(view.getByText(WRITE_REVIEW)).toBeTruthy();
  });

  test('沒有權限或尚未開放時另外說明，不說成連線問題，也不放沒有用的重試', async () => {
    loadReviews.mockRejectedValue(denied());
    const view = await openReviewTab(REVIEWS_DENIED);
    expect(
      view.getByText(
        '可能是這所學校還沒有開放課程評價，或這個帳號沒有權限。開放之後，下拉重新整理就能看到。',
      ),
    ).toBeTruthy();
    expect(view.queryByRole('button', { name: '再試一次' })).toBeNull();
    expect(view.queryByText(REVIEWS_FAILED)).toBeNull();
    expect(view.queryByText(NO_REVIEWS)).toBeNull();
    expect(view.queryByText(WRITE_REVIEW)).toBeNull();
    // 不把服務回傳的英文錯誤訊息拿給使用者看。
    expect(view.queryByText(/insufficient permissions/)).toBeNull();
  });

  test('讀得到但還沒有評價時才說還沒有評價，並引導撰寫', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    expect(view.getByText('點下方的「寫課程評價」，為你修過的課寫第一則。')).toBeTruthy();
    expect(view.getByText(WRITE_REVIEW)).toBeTruthy();
    // 沒有評價可以篩選。
    expect(view.queryByLabelText('篩選課程名稱或代碼')).toBeNull();
  });

  test('同一門課的評價才算平均；沒有人評的項目寫未評，不算成 0 分', async () => {
    loadReviews.mockResolvedValue([
      review(),
      review({ id: 'r2', rating: 2, difficulty: 0, usefulness: 0, comment: '進度很快', sentiment: 'neutral', tags: [] }),
    ]);
    const view = await openReviewTab('作業多但學得到東西');
    expect(view.getByText('進度很快')).toBeTruthy();
    // 整體 (4 + 2) / 2 = 3.0；難度只有一則評 3，也是 3.0；工作量沒有人評；實用只有一則評 5。
    expect(view.getAllByText('3.0')).toHaveLength(2);
    expect(view.getByText('/ 5 · 以下 2 則評價的平均')).toBeTruthy();
    expect(view.getByText('未評')).toBeTruthy();
    expect(view.getByText('5.0')).toBeTruthy();
    // 這三項有人沒填，平均不是兩則評價的平均，要說明。
    expect(view.getByText(PARTLY_RATED)).toBeTruthy();
    expect(view.getByLabelText('整體評分 4 顆星')).toBeTruthy();
    expect(view.getByLabelText('整體評分 2 顆星')).toBeTruthy();
  });

  test('每一則都填了難度、工作量、實用時，不多加說明', async () => {
    loadReviews.mockResolvedValue([
      review({ difficulty: 3, workload: 4, usefulness: 5 }),
      review({ id: 'r2', rating: 2, difficulty: 5, workload: 2, usefulness: 3, comment: '進度很快' }),
    ]);
    const view = await openReviewTab('進度很快');
    expect(view.getByText('/ 5 · 以下 2 則評價的平均')).toBeTruthy();
    expect(view.queryByText(PARTLY_RATED)).toBeNull();
    expect(view.queryByText('未評')).toBeNull();
  });

  test('不同課的評價混在一起時不算平均，只說有幾則、來自幾門課', async () => {
    loadReviews.mockResolvedValue([
      review(),
      review({ id: 'r2', courseName: '統計學', courseCode: 'STAT1001', rating: 2, comment: '進度很快' }),
      review({ id: 'r3', courseCode: 'csie2001 ', rating: 5, comment: '助教很用心' }),
    ]);
    const view = await openReviewTab('作業多但學得到東西');
    // 代碼大小寫或前後空白不同，仍算同一門課。
    expect(view.getByText('3 則評價，來自 2 門課')).toBeTruthy();
    expect(view.getByText('輸入課程名稱或代碼，可以看單一課程的平均。')).toBeTruthy();
    expect(view.queryByText(/則評價的平均/)).toBeNull();
    expect(view.queryByText('難度')).toBeNull();
  });

  test('不顯示程式用關鍵字猜出來的「正面／中立／負面」', async () => {
    loadReviews.mockResolvedValue([
      // 「不好」「不清楚」會被關鍵字比對判成正面；這不是作者說的話。
      review({ rating: 1, comment: '老師教得不好，講解不清楚', sentiment: 'positive' }),
    ]);
    const view = await openReviewTab('老師教得不好，講解不清楚');
    expect(view.queryByText(/正面|中立|負面/)).toBeNull();
    expect(view.getByLabelText('整體評分 1 顆星')).toBeTruthy();
  });

  test('超過 30 則時全部列出，平均和列出來的是同一批', async () => {
    loadReviews.mockResolvedValue(
      Array.from({ length: 35 }, (_, index) =>
        review({ id: `r${index}`, comment: `第 ${index + 1} 則心得` }),
      ),
    );
    const view = await openReviewTab('第 1 則心得');
    expect(view.getByText('第 35 則心得')).toBeTruthy();
    expect(view.getByText('/ 5 · 以下 35 則評價的平均')).toBeTruthy();
    expect(view.queryByText(/只讀取最近/)).toBeNull();
  });

  test('讀到上限 60 則時說明只讀取最近 60 則', async () => {
    loadReviews.mockResolvedValue(
      Array.from({ length: 60 }, (_, index) => review({ id: `r${index}` })),
    );
    const view = await openReviewTab('只讀取最近 60 則評價。');
    expect(view.getByText('/ 5 · 以下 60 則評價的平均')).toBeTruthy();
  });

  test('作者只顯示送出時的稱呼或名稱，不顯示帳號', async () => {
    loadReviews.mockResolvedValue([
      review({ id: 'r1', comment: '匿名的心得', aliasSnapshot: '匿名同學' }),
      review({ id: 'r2', comment: '具名的心得', anonymous: false, authorUid: 'pu-s1101234', authorName: '王小明', aliasSnapshot: null }),
      review({ id: 'r3', comment: '舊資料的心得', anonymous: false, authorUid: 'pu-s1105678', aliasSnapshot: null }),
    ]);
    const view = await openReviewTab('匿名的心得');
    expect(view.getByText('匿名同學')).toBeTruthy();
    expect(view.getByText('王小明')).toBeTruthy();
    // 沒有留下名稱的具名評價：不拿帳號（學號）的前幾碼當作者。
    expect(view.getByText('同校同學')).toBeTruthy();
    expect(view.queryByText(/pu-s11/)).toBeNull();
  });

  test('篩選不到時說明是篩選的結果，不寫成沒有評價；清除後恢復', async () => {
    loadReviews.mockResolvedValue([review()]);
    const view = await openReviewTab('作業多但學得到東西');
    fireEvent.changeText(view.getByLabelText('篩選課程名稱或代碼'), '微積分');

    expect(view.getByText('找不到符合的評價')).toBeTruthy();
    expect(
      view.getByText('目前讀到的 1 則評價裡，沒有課程名稱或代碼包含「微積分」的。'),
    ).toBeTruthy();
    expect(view.queryByText(NO_REVIEWS)).toBeNull();
    expect(view.queryByText('作業多但學得到東西')).toBeNull();

    fireEvent.press(view.getByRole('button', { name: '清除篩選' }));
    expect(view.getByText('作業多但學得到東西')).toBeTruthy();
    expect(view.queryByText('找不到符合的評價')).toBeNull();
  });

  test('可以用課程代碼篩選，平均只算篩選後的評價', async () => {
    loadReviews.mockResolvedValue([
      review(),
      review({ id: 'r2', courseName: '統計學', courseCode: 'STAT1001', rating: 2, comment: '進度很快' }),
    ]);
    const view = await openReviewTab('進度很快');
    expect(view.getByText('2 則評價，來自 2 門課')).toBeTruthy();
    fireEvent.changeText(view.getByLabelText('篩選課程名稱或代碼'), 'stat');
    expect(view.queryByText('作業多但學得到東西')).toBeNull();
    expect(view.getByText('進度很快')).toBeTruthy();
    expect(view.getByText('/ 5 · 以下 1 則評價的平均')).toBeTruthy();
    expect(view.getByText('2.0')).toBeTruthy();
  });

  test.each([
    ['示範模式', () => { mockFirebaseMockMode = true; }, '示範模式沒有連接課程評價'],
    ['示範帳號', () => { mockUser = { uid: 'demo_student', displayName: '小艾' }; }, '示範模式沒有連接課程評價'],
    ['沒有登入', () => { mockUser = null; }, '登入後才能查看課程評價'],
    ['沒有確認學校', () => { mockSchool = null; }, '尚未確認所屬學校'],
  ])('%s時說明原因，不讀取也不開放撰寫', async (_label, arrange, title) => {
    arrange();
    const view = await openReviewTab(title);
    expect(loadReviews).not.toHaveBeenCalled();
    expect(view.queryByText(NO_REVIEWS)).toBeNull();
    expect(view.queryByText(REVIEWS_FAILED)).toBeNull();
    expect(view.queryByText(WRITE_REVIEW)).toBeNull();
  });
});

describe('課程評價：同一門課才算平均', () => {
  const summaryFor = async (rows: CourseReviewDoc[]) => {
    loadReviews.mockResolvedValue(rows);
    return openReviewTab(rows[0].comment);
  };

  test('沒填代碼的評價，併進同名而且只有一個代碼的那一門課', async () => {
    // 代碼沒填時，表單存進代碼欄的是課程名稱。
    const view = await summaryFor([
      review(),
      review({ id: 'r2', courseCode: '演算法', rating: 1, comment: '進度很快' }),
    ]);
    expect(view.getByText('/ 5 · 以下 2 則評價的平均')).toBeTruthy();
    expect(view.getByText('2.5')).toBeTruthy();
    expect(view.queryByText(/來自/)).toBeNull();
  });

  test('都沒填代碼、名稱相同時算同一門課', async () => {
    const view = await summaryFor([
      review({ courseCode: '演算法' }),
      review({ id: 'r2', courseCode: ' 演算法 ', courseName: '演算法 ', rating: 2, comment: '進度很快' }),
    ]);
    expect(view.getByText('/ 5 · 以下 2 則評價的平均')).toBeTruthy();
  });

  test('代碼相同、名稱寫法不同時算同一門課', async () => {
    const view = await summaryFor([
      review(),
      review({ id: 'r2', courseName: '演算法（一）', rating: 2, comment: '進度很快' }),
    ]);
    expect(view.getByText('/ 5 · 以下 2 則評價的平均')).toBeTruthy();
  });

  test('同名卻有兩個不同的代碼時是兩門課；分不出沒填代碼的是哪一門，就不合併', async () => {
    const view = await summaryFor([
      review(),
      review({ id: 'r2', courseCode: 'CSIE2002', rating: 2, comment: '進度很快' }),
      review({ id: 'r3', courseCode: '演算法', rating: 5, comment: '助教很用心' }),
    ]);
    expect(view.getByText('3 則評價，來自 3 門課')).toBeTruthy();
    expect(view.queryByText(/則評價的平均/)).toBeNull();
  });

  test('名稱不同、都沒填代碼時是不同的課', async () => {
    const view = await summaryFor([
      review({ courseCode: '演算法' }),
      review({ id: 'r2', courseName: '統計學', courseCode: '統計學', rating: 2, comment: '進度很快' }),
    ]);
    expect(view.getByText('2 則評價，來自 2 門課')).toBeTruthy();
  });
});

describe('課程評價：下拉重新整理', () => {
  test('重新整理時保留已經讀到的評價，不換成讀取中；讀到之後換成新的', async () => {
    loadReviews.mockResolvedValueOnce([review()]);
    const view = await openReviewTab('作業多但學得到東西');

    const reading = deferred<CourseReviewDoc[]>();
    loadReviews.mockImplementationOnce(() => reading.promise);
    const refresh = pullToRefresh(view);
    await waitFor(() => expect(loadReviews).toHaveBeenCalledTimes(2));
    expect(view.getByText('作業多但學得到東西')).toBeTruthy();
    expect(view.queryByLabelText(READING_REVIEWS)).toBeNull();

    await act(async () => {
      reading.resolve([review({ id: 'r2', comment: '進度很快' })]);
      await refresh;
    });
    expect(view.getByText('進度很快')).toBeTruthy();
    expect(view.queryByText('作業多但學得到東西')).toBeNull();
  });

  test('重新整理失敗時照實顯示讀取失敗，不留著舊的評價當成最新的', async () => {
    loadReviews.mockResolvedValueOnce([review()]);
    const view = await openReviewTab('作業多但學得到東西');
    loadReviews.mockRejectedValueOnce(new Error('network down'));
    await act(async () => {
      await pullToRefresh(view);
    });
    expect(view.getByText(REVIEWS_FAILED)).toBeTruthy();
    expect(view.queryByText('作業多但學得到東西')).toBeNull();
  });

  test('重新整理時發現沒有權限，改為說明還不能使用', async () => {
    loadReviews.mockResolvedValueOnce([review()]);
    const view = await openReviewTab('作業多但學得到東西');
    loadReviews.mockRejectedValueOnce(denied());
    await act(async () => {
      await pullToRefresh(view);
    });
    expect(view.getByText(REVIEWS_DENIED)).toBeTruthy();
  });
});

describe('課程評價：不必等同學名單', () => {
  test('同學名單還在讀取時，課程評價照常讀取與顯示', async () => {
    loadRoster.mockImplementation(() => new Promise(() => {}));
    loadReviews.mockResolvedValue([review()]);
    const view = render(
      <CampusSocialNavProvider navigation={stackNav as never}>
        <StudyBuddyPanel />
      </CampusSocialNavProvider>,
    );
    fireEvent.press(view.getByText('課程評價'));
    await waitFor(() => expect(view.getByText('作業多但學得到東西')).toBeTruthy());
    expect(view.queryByLabelText('讀取中')).toBeNull();

    fireEvent.press(view.getByText('同修同學'));
    expect(view.getByLabelText('讀取中')).toBeTruthy();
  });
});

describe('課程評價：「有幫助」與送出評價', () => {
  const helpfulButton = (view: View, label: string) => view.getByRole('button', { name: label });

  test('按「有幫助」後先把結果記在畫面上，再在背景更新；更新期間不把清單換成讀取中', async () => {
    loadReviews.mockResolvedValueOnce([review()]);
    const view = await openReviewTab('作業多但學得到東西');
    jest.mocked(toggleReviewHelpful).mockResolvedValue(true);
    const reading = deferred<CourseReviewDoc[]>();
    loadReviews.mockImplementationOnce(() => reading.promise);

    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 2 人'));
    });
    expect(toggleReviewHelpful).toHaveBeenCalledWith('pu', 'r1', 'pu-alice');
    expect(loadReviews).toHaveBeenCalledTimes(2);
    // 背景更新還沒回來：結果已經在畫面上，清單還在，沒有換成讀取中。
    const pending = helpfulButton(view, '有幫助，目前 3 人，你已標記');
    expect(pending.props.accessibilityState).toMatchObject({ selected: true, disabled: true, busy: true });
    expect(view.getByText('作業多但學得到東西')).toBeTruthy();
    expect(view.queryByLabelText(READING_REVIEWS)).toBeNull();

    // 背景更新回來：以伺服器上的數字為準（這段時間另一位同學也按了）。
    await act(async () => {
      reading.resolve([review({ helpful: 4, helpfulBy: ['pu-alice', 'pu-bob', 'x', 'y'] })]);
    });
    const settled = helpfulButton(view, '有幫助，目前 4 人，你已標記');
    expect(settled.props.accessibilityState).toMatchObject({ selected: true, disabled: false, busy: false });
  });

  test('取消「有幫助」時同樣先把結果記在畫面上', async () => {
    loadReviews.mockResolvedValueOnce([review({ helpful: 3, helpfulBy: ['pu-alice', 'x', 'y'] })]);
    const view = await openReviewTab('作業多但學得到東西');
    jest.mocked(toggleReviewHelpful).mockResolvedValue(false);
    loadReviews.mockImplementationOnce(() => new Promise(() => {}));

    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 3 人，你已標記'));
    });
    expect(helpfulButton(view, '有幫助，目前 2 人').props.accessibilityState).toMatchObject({
      selected: false,
    });
  });

  test('「有幫助」更新失敗時在那則評價上說明，數字不變', async () => {
    loadReviews.mockResolvedValue([review()]);
    const view = await openReviewTab('作業多但學得到東西');
    jest.mocked(toggleReviewHelpful).mockRejectedValue(denied());

    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 2 人'));
    });
    expect(view.getByText(HELPFUL_FAILED)).toBeTruthy();
    expect(helpfulButton(view, '有幫助，目前 2 人').props.accessibilityState).toMatchObject({
      selected: false,
      disabled: false,
    });
    expect(loadReviews).toHaveBeenCalledTimes(1);

    // 再按一次成功後，失敗的說明就不留著。
    jest.mocked(toggleReviewHelpful).mockResolvedValue(true);
    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 2 人'));
    });
    expect(view.queryByText(HELPFUL_FAILED)).toBeNull();
  });

  test('背景更新失敗時保留畫面上的評價與剛才的結果，不變成讀取失敗；再按一次是取消，不是重複標記', async () => {
    loadReviews.mockResolvedValueOnce([review()]);
    const view = await openReviewTab('作業多但學得到東西');
    jest.mocked(toggleReviewHelpful).mockResolvedValueOnce(true);
    loadReviews.mockRejectedValueOnce(new Error('network down'));

    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 2 人'));
    });
    expect(loadReviews).toHaveBeenCalledTimes(2);
    expect(view.getByText('作業多但學得到東西')).toBeTruthy();
    expect(view.queryByText(REVIEWS_FAILED)).toBeNull();
    // 標記已經成功：畫面上要看得出來，否則使用者以為沒按到，再按一次反而取消。
    expect(helpfulButton(view, '有幫助，目前 3 人，你已標記')).toBeTruthy();
    expect(view.queryByText(HELPFUL_FAILED)).toBeNull();

    jest.mocked(toggleReviewHelpful).mockResolvedValueOnce(false);
    loadReviews.mockResolvedValueOnce([review()]);
    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 3 人，你已標記'));
    });
    expect(helpfulButton(view, '有幫助，目前 2 人')).toBeTruthy();
  });

  test('一則還在處理時不重複送出；其他評價的「有幫助」照常可以按', async () => {
    loadReviews.mockResolvedValue([
      review(),
      review({ id: 'r2', comment: '進度很快', helpful: 5 }),
    ]);
    const view = await openReviewTab('作業多但學得到東西');
    const first = deferred<boolean>();
    jest.mocked(toggleReviewHelpful).mockImplementationOnce(() => first.promise);

    // 連按兩下（畫面還來不及把按鈕停用）也只送出一次。
    act(() => {
      const button = helpfulButton(view, '有幫助，目前 2 人');
      fireEvent.press(button);
      fireEvent.press(button);
    });
    expect(toggleReviewHelpful).toHaveBeenCalledTimes(1);
    expect(helpfulButton(view, '有幫助，目前 2 人').props.accessibilityState).toMatchObject({
      disabled: true,
      busy: true,
    });
    fireEvent.press(helpfulButton(view, '有幫助，目前 2 人'));
    expect(toggleReviewHelpful).toHaveBeenCalledTimes(1);

    // 另一則沒有被鎖住：看起來可以按，也真的可以按。
    expect(helpfulButton(view, '有幫助，目前 5 人').props.accessibilityState).toMatchObject({
      disabled: false,
      busy: false,
    });
    jest.mocked(toggleReviewHelpful).mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 5 人'));
    });
    expect(toggleReviewHelpful).toHaveBeenCalledTimes(2);
    expect(toggleReviewHelpful).toHaveBeenLastCalledWith('pu', 'r2', 'pu-alice');

    await act(async () => {
      first.resolve(true);
    });
    expect(toggleReviewHelpful).toHaveBeenCalledTimes(2);
  });

  test('兩則都更新失敗時，兩則各自說明，後面的不會蓋掉前面的', async () => {
    loadReviews.mockResolvedValue([
      review(),
      review({ id: 'r2', comment: '進度很快', helpful: 5 }),
    ]);
    const view = await openReviewTab('作業多但學得到東西');
    jest.mocked(toggleReviewHelpful).mockRejectedValue(new Error('network down'));

    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 2 人'));
    });
    await act(async () => {
      fireEvent.press(helpfulButton(view, '有幫助，目前 5 人'));
    });
    expect(view.getAllByText(HELPFUL_FAILED)).toHaveLength(2);
  });

  test('背景更新蓋過了還在進行的讀取、自己又失敗時，照實顯示讀取失敗，不會一直停在讀取中', async () => {
    loadReviews.mockResolvedValueOnce([review()]);
    const view = await openReviewTab('作業多但學得到東西');
    const toggling = deferred<boolean>();
    jest.mocked(toggleReviewHelpful).mockImplementationOnce(() => toggling.promise);
    fireEvent.press(helpfulButton(view, '有幫助，目前 2 人'));

    // 「有幫助」還在處理時切到別的分頁再切回來：重新讀取，還沒有結果。
    loadReviews.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.press(view.getByText('讀書會'));
    fireEvent.press(view.getByText('課程評價'));
    expect(view.getByLabelText(READING_REVIEWS)).toBeTruthy();

    loadReviews.mockRejectedValueOnce(new Error('network down'));
    await act(async () => {
      toggling.resolve(true);
    });
    expect(loadReviews).toHaveBeenCalledTimes(3);
    expect(view.getByText(REVIEWS_FAILED)).toBeTruthy();
    expect(view.queryByLabelText(READING_REVIEWS)).toBeNull();
  });

  test('沒填課程名稱或整體評分時在視窗裡說明，不送出', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    fireEvent.press(view.getByText(WRITE_REVIEW));
    await submitReviewForm(view);
    expect(view.getByText('請填寫課程名稱。')).toBeTruthy();

    fireEvent.changeText(view.getByPlaceholderText('例：程式設計（一）'), '統計學');
    await submitReviewForm(view);
    expect(view.getByText('請先給整體評分，至少 1 顆星。')).toBeTruthy();
    expect(view.queryByText('請填寫課程名稱。')).toBeNull();
    expect(submitCourseReview).not.toHaveBeenCalled();
  });

  test('匿名送出時不帶帳號與名稱；送出後關閉視窗並重新讀取', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockResolvedValue('r9');
    loadReviews.mockResolvedValueOnce([review({ id: 'r9', courseName: '統計學', comment: '' })]);

    fillReviewForm(view);
    fireEvent.press(view.getByRole('radio', { name: '難度 3 顆星' }));
    await submitReviewForm(view);

    expect(submitCourseReview).toHaveBeenCalledTimes(1);
    expect(submitCourseReview).toHaveBeenCalledWith({
      schoolId: 'pu',
      courseCode: '統計學',
      courseName: '統計學',
      rating: 4,
      difficulty: 3,
      workload: 0,
      usefulness: 0,
      comment: '',
      tags: [],
      anonymous: true,
      authorUid: null,
      authorName: undefined,
      aliasSnapshot: '匿名同學',
    });
    expect(earnXP).toHaveBeenCalledWith('write_review');
    await waitFor(() => expect(view.queryByPlaceholderText('例：程式設計（一）')).toBeNull());
    await waitFor(() => expect(view.getByLabelText('整體評分 4 顆星')).toBeTruthy());
    expect(loadReviews).toHaveBeenCalledTimes(2);
  });

  test('關閉匿名後送出帳號與當下的名稱；可不填的項目再按一次就取消', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockResolvedValue('r9');

    fillReviewForm(view);
    expect(view.getByText('關閉後，這則評價會顯示你的名稱「小艾」。')).toBeTruthy();
    fireEvent.press(view.getByRole('radio', { name: '工作量 5 顆星' }));
    fireEvent.press(view.getByRole('radio', { name: '工作量 5 顆星' }));
    fireEvent.press(view.getByRole('radio', { name: '實用性 2 顆星' }));
    fireEvent(view.UNSAFE_getByType(Switch), 'valueChange', false);
    await submitReviewForm(view);

    expect(submitCourseReview).toHaveBeenCalledWith(
      expect.objectContaining({
        workload: 0,
        usefulness: 2,
        anonymous: false,
        authorUid: 'pu-alice',
        authorName: '小艾',
        aliasSnapshot: undefined,
      }),
    );
  });

  test('具名評價用帳號資料裡的顯示名稱', async () => {
    mockProfile = { displayName: ' 艾莉絲 ' };
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockResolvedValue('r9');

    fillReviewForm(view);
    expect(view.getByText('關閉後，這則評價會顯示你的名稱「艾莉絲」。')).toBeTruthy();
    fireEvent(view.UNSAFE_getByType(Switch), 'valueChange', false);
    await submitReviewForm(view);
    expect(submitCourseReview).toHaveBeenCalledWith(
      expect.objectContaining({ anonymous: false, authorUid: 'pu-alice', authorName: '艾莉絲' }),
    );
  });

  test('帳號沒有顯示名稱時只能匿名，不拿帳號代碼當名字', async () => {
    mockUser = { uid: 'pu-alice', displayName: '  ' };
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockResolvedValue('r9');

    fillReviewForm(view);
    expect(view.getByText('設定顯示名稱後才能具名評價；目前會以匿名送出。')).toBeTruthy();
    const toggle = view.UNSAFE_getByType(Switch);
    expect(toggle.props.disabled).toBe(true);
    expect(toggle.props.value).toBe(true);
    await submitReviewForm(view);
    expect(submitCourseReview).toHaveBeenCalledWith(
      expect.objectContaining({
        anonymous: true,
        authorUid: null,
        authorName: undefined,
        aliasSnapshot: '匿名同學',
      }),
    );
  });

  test('標籤超過 6 個時在欄位下方說明後面的不會送出', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    fillReviewForm(view);
    const field = view.getByLabelText('標籤，用逗號分隔，最多 6 個');
    fireEvent.changeText(field, '必修, 甜, 涼, 作業多, 分組, 期末報告');
    expect(view.queryByText('最多 6 個標籤，後面的不會送出。')).toBeNull();
    fireEvent.changeText(field, '必修, 甜, 涼, 作業多, 分組, 期末報告, 點名');
    expect(view.getByText('最多 6 個標籤，後面的不會送出。')).toBeTruthy();
  });

  test('標籤只用逗號或頓號分開，標籤裡的空格照樣保留', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockResolvedValue('r9');
    fillReviewForm(view);
    fireEvent.changeText(
      view.getByLabelText('標籤，用逗號分隔，最多 6 個'),
      ' 必修, 期末有 project、老師很罩，,  ',
    );
    await submitReviewForm(view);
    expect(jest.mocked(submitCourseReview).mock.calls[0][0].tags).toEqual([
      '必修',
      '期末有 project',
      '老師很罩',
    ]);
  });

  test('關閉視窗後重新開啟，寫到一半的評價還在；送出成功後才清空', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockResolvedValue('r9');
    fillReviewForm(view);
    fireEvent.changeText(view.getByLabelText('評論'), '老師講得很清楚');

    fireEvent.press(view.getByRole('button', { name: '關閉' }));
    await waitFor(() => expect(view.queryByPlaceholderText('例：程式設計（一）')).toBeNull());
    fireEvent.press(view.getByText(WRITE_REVIEW));
    expect(view.getByDisplayValue('統計學')).toBeTruthy();
    expect(view.getByDisplayValue('老師講得很清楚')).toBeTruthy();
    expect(view.getByRole('radio', { name: '整體評分 4 顆星', checked: true })).toBeTruthy();

    await submitReviewForm(view);
    await waitFor(() => expect(view.queryByPlaceholderText('例：程式設計（一）')).toBeNull());
    await waitFor(() => expect(view.getByText(WRITE_REVIEW)).toBeTruthy());
    fireEvent.press(view.getByText(WRITE_REVIEW));
    expect(view.queryByDisplayValue('統計學')).toBeNull();
    expect(view.queryByDisplayValue('老師講得很清楚')).toBeNull();
  });

  test('送出很久還沒有結果時，說明還在送出；不說成功也不說失敗，也不開放再送一次', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockImplementation(() => new Promise(() => {}));
    fillReviewForm(view);

    jest.useFakeTimers();
    try {
      fireEvent.press(view.getByRole('button', { name: '送出評價' }));
      await act(async () => {
        jest.advanceTimersByTime(19999);
      });
      expect(view.queryByText(REVIEW_SLOW)).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
    } finally {
      jest.useRealTimers();
    }

    expect(view.getByText(REVIEW_SLOW)).toBeTruthy();
    expect(view.queryByText(/評價還沒有送出/)).toBeNull();
    expect(view.getByDisplayValue('統計學')).toBeTruthy();
    expect(earnXP).not.toHaveBeenCalled();
    expect(loadReviews).toHaveBeenCalledTimes(1);
    // 這一次送出還在進行：再按也不會送出第二則一樣的評價。
    const send = view.getByRole('button', { name: '送出評價' });
    expect(send.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    fireEvent.press(send);
    expect(submitCourseReview).toHaveBeenCalledTimes(1);
  });

  test('等了很久之後才送出成功：只送出一次，照常關閉視窗、給經驗值並重新讀取', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    const sending = deferred<string>();
    jest.mocked(submitCourseReview).mockImplementation(() => sending.promise);
    loadReviews.mockResolvedValueOnce([review({ id: 'r9', courseName: '統計學', comment: '剛送出的' })]);
    fillReviewForm(view);

    jest.useFakeTimers();
    try {
      fireEvent.press(view.getByRole('button', { name: '送出評價' }));
      await act(async () => {
        jest.advanceTimersByTime(60000);
      });
    } finally {
      jest.useRealTimers();
    }
    expect(view.getByText(REVIEW_SLOW)).toBeTruthy();

    await act(async () => {
      sending.resolve('r9');
    });
    await waitFor(() => expect(view.getByText('剛送出的')).toBeTruthy());
    expect(view.queryByPlaceholderText('例：程式設計（一）')).toBeNull();
    expect(submitCourseReview).toHaveBeenCalledTimes(1);
    expect(earnXP).toHaveBeenCalledWith('write_review');
    expect(view.queryByText(REVIEW_SENDING)).toBeNull();
  });

  test('送出中關閉視窗時，分頁上說明還在送出；之後失敗就說明沒有送出，重新開啟時原因與內容都在', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    const sending = deferred<string>();
    jest.mocked(submitCourseReview).mockImplementationOnce(() => sending.promise);
    fillReviewForm(view);
    fireEvent.press(view.getByRole('button', { name: '送出評價' }));
    // 視窗開著時，送出狀況由視窗自己說明，分頁上不重複。
    expect(view.queryByText(REVIEW_SENDING)).toBeNull();

    fireEvent.press(view.getByRole('button', { name: '關閉' }));
    await waitFor(() => expect(view.getByText(REVIEW_SENDING)).toBeTruthy());
    expect(view.queryByText(REVIEW_NOT_SENT)).toBeNull();

    await act(async () => {
      sending.reject(new Error('network down'));
    });
    expect(view.getByText(REVIEW_NOT_SENT)).toBeTruthy();
    expect(view.queryByText(REVIEW_SENDING)).toBeNull();
    expect(earnXP).not.toHaveBeenCalled();

    fireEvent.press(view.getByText(WRITE_REVIEW));
    expect(view.getByText(REVIEW_SEND_FAILED)).toBeTruthy();
    expect(view.getByDisplayValue('統計學')).toBeTruthy();
    expect(view.queryByText(REVIEW_NOT_SENT)).toBeNull();

    // 再送一次成功後，提示不留著。
    jest.mocked(submitCourseReview).mockResolvedValueOnce('r9');
    await submitReviewForm(view);
    await waitFor(() => expect(view.queryByPlaceholderText('例：程式設計（一）')).toBeNull());
    expect(submitCourseReview).toHaveBeenCalledTimes(2);
    expect(view.queryByText(REVIEW_NOT_SENT)).toBeNull();
    expect(view.queryByText(REVIEW_SENDING)).toBeNull();
  });

  test('送出中關閉視窗，之後送出成功：提示消失、清單更新，表單清空', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    const sending = deferred<string>();
    jest.mocked(submitCourseReview).mockImplementationOnce(() => sending.promise);
    loadReviews.mockResolvedValueOnce([review({ id: 'r9', courseName: '統計學', comment: '剛送出的' })]);
    fillReviewForm(view);
    fireEvent.press(view.getByRole('button', { name: '送出評價' }));
    fireEvent.press(view.getByRole('button', { name: '關閉' }));
    await waitFor(() => expect(view.getByText(REVIEW_SENDING)).toBeTruthy());

    await act(async () => {
      sending.resolve('r9');
    });
    await waitFor(() => expect(view.getByText('剛送出的')).toBeTruthy());
    expect(view.queryByText(REVIEW_SENDING)).toBeNull();
    expect(earnXP).toHaveBeenCalledWith('write_review');

    fireEvent.press(view.getByText(WRITE_REVIEW));
    expect(view.queryByDisplayValue('統計學')).toBeNull();
  });

  test('換帳號之後，上一個帳號還在送出的評價不會在新帳號的畫面上留下提示，也不算新帳號的經驗值', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    const sending = deferred<string>();
    jest.mocked(submitCourseReview).mockImplementationOnce(() => sending.promise);
    fillReviewForm(view);
    fireEvent.press(view.getByRole('button', { name: '送出評價' }));
    fireEvent.press(view.getByRole('button', { name: '關閉' }));
    await waitFor(() => expect(view.getByText(REVIEW_SENDING)).toBeTruthy());

    switchAccount(view, 'pu-bob', '小波');
    await waitFor(() => expect(view.queryByText(REVIEW_SENDING)).toBeNull());

    await act(async () => {
      sending.resolve('r9');
    });
    expect(view.queryByText(REVIEW_SENDING)).toBeNull();
    expect(view.queryByText(REVIEW_NOT_SENT)).toBeNull();
    expect(earnXP).not.toHaveBeenCalled();
  });

  test('送出失敗時視窗不關、填好的內容還在，說明還沒有送出；再送一次成功', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockRejectedValueOnce(new Error('network down'));

    fillReviewForm(view);
    fireEvent.changeText(view.getByLabelText('評論'), '老師講得很清楚');
    await submitReviewForm(view);

    expect(view.getByText('評價還沒有送出，內容已保留。請檢查網路後再試一次。')).toBeTruthy();
    expect(view.queryByText(/network down/)).toBeNull();
    expect(view.getByDisplayValue('統計學')).toBeTruthy();
    expect(view.getByDisplayValue('老師講得很清楚')).toBeTruthy();
    expect(earnXP).not.toHaveBeenCalled();
    expect(loadReviews).toHaveBeenCalledTimes(1);

    jest.mocked(submitCourseReview).mockResolvedValueOnce('r9');
    await submitReviewForm(view);
    expect(submitCourseReview).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(view.queryByPlaceholderText('例：程式設計（一）')).toBeNull());
  });

  test('送出被拒絕時說明沒有權限或尚未開放，不說成網路問題', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockRejectedValue(denied());

    fillReviewForm(view);
    await submitReviewForm(view);

    expect(
      view.getByText(
        '評價還沒有送出：這個帳號沒有送出課程評價的權限，或這所學校還沒有開放這項功能。內容已保留。',
      ),
    ).toBeTruthy();
    expect(view.queryByText(/insufficient permissions/)).toBeNull();
    expect(view.getByDisplayValue('統計學')).toBeTruthy();
  });

  test('經驗值加不上去不影響評價已送出', async () => {
    const view = await openReviewTab(NO_REVIEWS);
    jest.mocked(submitCourseReview).mockResolvedValue('r9');
    jest.mocked(earnXP).mockRejectedValue(new Error('xp unavailable'));

    fillReviewForm(view);
    await submitReviewForm(view);

    await waitFor(() => expect(view.queryByPlaceholderText('例：程式設計（一）')).toBeNull());
    expect(view.queryByText(/還沒有送出/)).toBeNull();
    expect(loadReviews).toHaveBeenCalledTimes(2);
  });
});

describe('頁首與學習檔案：只顯示有來源的資料，不用內部用語', () => {
  test('不重複一次頁面標題，也不寫 AI 或資料庫名稱', async () => {
    const view = await openPanel();
    // 外層已經有「校園社群」標題與「學伴」分頁，這裡不再放第二個標題。
    expect(view.queryByText('學伴 / 讀書會')).toBeNull();
    expect(view.queryByText(/AI|Firestore/)).toBeNull();
  });

  test('學習檔案與讀取用帳號資料裡的顯示名稱', async () => {
    mockProfile = { displayName: '艾莉絲' };
    loadRoster.mockResolvedValue(roster([]));
    const view = render(
      <CampusSocialNavProvider navigation={stackNav as never}>
        <StudyBuddyPanel />
      </CampusSocialNavProvider>,
    );
    await waitFor(() => expect(view.getByText('艾莉絲')).toBeTruthy());
    expect(loadRoster).toHaveBeenCalledWith('pu-alice', '艾莉絲', '', { includeSamples: false });
  });

  test('帳號資料有系所時顯示系所，並用它讀取配對', async () => {
    mockProfile = { department: ' 資訊管理學系 ' };
    const view = await openPanel();
    expect(view.getByText('資訊管理學系')).toBeTruthy();
    expect(loadRoster).toHaveBeenCalledWith('pu-alice', '小艾', '資訊管理學系', {
      includeSamples: false,
    });
  });

  test('帳號資料沒有系所時不顯示系所，也不顯示推估的學習風格', async () => {
    const view = await openPanel();
    expect(view.queryByText(/未設定系所/)).toBeNull();
    expect(view.queryByText(/小組|安靜|實體|可教學|想補強/)).toBeNull();
  });

  test('強科標明是依成績整理的', async () => {
    jest.mocked(buildMyStudyProfile).mockResolvedValue({
      displayName: '小艾',
      strengths: ['程式設計', '數學'],
    } as never);
    const view = await openPanel();
    expect(view.getByText('依成績整理的強科')).toBeTruthy();
    expect(view.getByText('程式設計')).toBeTruthy();
  });

  test('歸不進任何一類的「其他」不當成強科；只剩它時整列不顯示', async () => {
    jest.mocked(buildMyStudyProfile).mockResolvedValue({
      displayName: '小艾',
      strengths: ['其他'],
    } as never);
    const view = await openPanel();
    expect(view.queryByText('依成績整理的強科')).toBeNull();
    expect(view.queryByText('其他')).toBeNull();
  });

  test('學習檔案讀不到時不顯示檔案，也沒有假的「建立學伴檔案」按鈕', async () => {
    jest.mocked(buildMyStudyProfile).mockRejectedValue(new Error('grades unavailable'));
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = render(
      <CampusSocialNavProvider navigation={stackNav as never}>
        <StudyBuddyPanel />
      </CampusSocialNavProvider>,
    );
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(view.queryByText('建立學伴檔案')).toBeNull();
    expect(view.queryByText('小艾')).toBeNull();
  });

  test('沒有作用的「啟用配對」開關已移除', async () => {
    loadRoster.mockResolvedValue(roster([buddy()]));
    const view = await openPanel();
    expect(view.queryByText('啟用配對')).toBeNull();
    expect(view.queryByText('關閉後將不出現在其他人的學伴推薦中')).toBeNull();
    expect(view.UNSAFE_queryAllByType(Switch)).toHaveLength(0);
  });

  test('三個分頁用分頁的角色標示，並標出目前選到的是哪一個', async () => {
    const view = await openPanel();
    expect(view.getByRole('tab', { name: '同修同學', selected: true })).toBeTruthy();
    expect(view.getByRole('tab', { name: '讀書會', selected: false })).toBeTruthy();
    fireEvent.press(view.getByRole('tab', { name: '讀書會' }));
    await waitFor(() =>
      expect(view.getByRole('tab', { name: '讀書會', selected: true })).toBeTruthy(),
    );
    expect(view.getByRole('tab', { name: '同修同學', selected: false })).toBeTruthy();
  });
});
