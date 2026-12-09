import React from 'react';
import { Alert, Switch, Text, TouchableOpacity } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { StudyBuddyPanel } from '../screens/community/StudyBuddyPanel';
import { CampusSocialNavProvider } from '../screens/social/CampusSocialNavContext';
import {
  createStudyGroup,
  getStudyBuddyMatches,
  getStudyGroups,
  type BuddyMatch,
  type StudyGroup,
} from '../services/studyBuddyEngine';

let mockUser: { uid: string; displayName: string } | null = {
  uid: 'pu-alice',
  displayName: '小艾',
};
let mockFirebaseMockMode = false;
let mockRosterEnabled = true;
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => mockFirebaseMockMode }));
jest.mock('../services/tronClassDataEnabled', () => ({
  isTronClassDataFetchEnabled: () => mockRosterEnabled,
}));
jest.mock('../app/rootNavigation', () => ({ rootNavigateNested: jest.fn(() => true) }));
jest.mock('../services/dmConversations', () => ({ prepareDmConversation: jest.fn() }));
jest.mock('../services/studyBuddyEngine', () => ({
  getStudyBuddyMatches: jest.fn(),
  getStudyGroups: jest.fn(),
  buildMyStudyProfile: jest.fn(async () => ({
    userId: 'pu-alice',
    displayName: '小艾',
    department: '未設定系所',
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
  })),
  createStudyGroup: jest.fn(),
}));
jest.mock('../services/gamificationEngine', () => ({ earnXP: jest.fn() }));
jest.mock('../services/campusCourseReviews', () => ({
  submitCourseReview: jest.fn(),
  listCourseReviews: jest.fn(async () => []),
  aggregateReviews: jest.fn(() => ({ totalCount: 0 })),
  toggleReviewHelpful: jest.fn(),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const loadMatches = jest.mocked(getStudyBuddyMatches);
const loadGroups = jest.mocked(getStudyGroups);
const stackNav = { addListener: jest.fn(() => () => {}) };

const UNAVAILABLE = '夥伴配對尚未開放';
const NO_MATCHES = '目前沒有可配對的同學';
const MATCHES_FAILED = '配對名單讀取失敗';
const GROUPS_FAILED = '讀書會讀取失敗';
const DEVICE_ONLY = '讀書會目前只儲存在這台裝置，其他同學還看不到，也無法報名。';

function buddy(change: Partial<BuddyMatch> = {}): BuddyMatch {
  return {
    userId: '48213',
    accountUid: null,
    isSample: false,
    displayName: '小柏',
    department: '同班同學',
    matchScore: 82,
    matchReasons: [],
    reasons: ['共同修習 2 門課'],
    sharedCourses: ['資料結構'],
    complementarySubjects: [],
    complementaryPairs: [],
    commonFreeSlots: [],
    commonTimeSlots: [],
    compatibility: 'excellent',
    ...change,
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

/** 開啟面板並等到學習檔案出現，代表第一次讀取已經結束。 */
async function openPanel() {
  const view = render(
    <CampusSocialNavProvider navigation={stackNav as never}>
      <StudyBuddyPanel />
    </CampusSocialNavProvider>,
  );
  await waitFor(() => expect(view.getByText('小艾')).toBeTruthy());
  await waitFor(() => expect(loadGroups).toHaveBeenCalled());
  return view;
}

async function openGroupTab() {
  const view = await openPanel();
  fireEvent.press(view.getByText('讀書會'));
  await waitFor(() => expect(view.getByText(DEVICE_ONLY)).toBeTruthy());
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockUser = { uid: 'pu-alice', displayName: '小艾' };
  mockFirebaseMockMode = false;
  mockRosterEnabled = true;
  loadMatches.mockResolvedValue([]);
  loadGroups.mockResolvedValue([]);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('夥伴配對：示範配對只給示範帳號與示範模式', () => {
  test('正式帳號不要求示範配對，名冊同學的卡片沒有示範標示', async () => {
    loadMatches.mockResolvedValue([buddy()]);
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(loadMatches).toHaveBeenCalledWith('pu-alice', '小艾', '未設定系所', {
      includeSamples: false,
    });
    expect(view.queryByText('示範資料')).toBeNull();
  });

  test('學伴資訊卡片不是沒有實際動作的點按區', async () => {
    loadMatches.mockResolvedValue([buddy()]);
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    const enclosingTouchables = view.UNSAFE_queryAllByType(TouchableOpacity).filter(
      (node) => node.findAllByType(Text).some((child) => child.props.children === '小柏'),
    );
    expect(enclosingTouchables).toHaveLength(0);
  });

  test('示範帳號要求示範配對，並在卡片上標示示範資料', async () => {
    mockUser = { uid: 'demo_student', displayName: '小艾' };
    loadMatches.mockResolvedValue([
      buddy({ userId: 'mock_0', isSample: true, displayName: '小明', department: '資管系' }),
      buddy({ userId: 'mock_1', isSample: true, displayName: '小華', department: '資工系' }),
    ]);
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小明')).toBeTruthy());
    expect(loadMatches).toHaveBeenCalledWith('demo_student', '小艾', '未設定系所', {
      includeSamples: true,
    });
    // 每張示範卡片各有一個標示。
    expect(view.getAllByText('示範資料')).toHaveLength(2);
  });

  test('沒有後端的示範模式也要求示範配對', async () => {
    mockFirebaseMockMode = true;
    await openPanel();
    expect(loadMatches).toHaveBeenCalledWith('pu-alice', '小艾', '未設定系所', {
      includeSamples: true,
    });
  });

  test('只標示示範配對，同一份清單裡的名冊同學不標示', async () => {
    mockUser = { uid: 'demo_student', displayName: '小艾' };
    loadMatches.mockResolvedValue([
      buddy(),
      buddy({ userId: 'mock_0', isSample: true, displayName: '小明' }),
    ]);
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小明')).toBeTruthy());
    expect(view.getByText('小柏')).toBeTruthy();
    expect(view.getAllByText('示範資料')).toHaveLength(1);
  });
});

describe('夥伴配對：尚未開放、沒有資料與讀取失敗分開呈現', () => {
  test('這個版本沒有開啟課程連線時，說明尚未開放', async () => {
    mockRosterEnabled = false;
    const view = await openPanel();
    expect(view.getByText(UNAVAILABLE)).toBeTruthy();
    expect(
      view.getByText('配對名單來自玩課雲的課程名冊，此版本尚未開啟玩課雲課程連線。'),
    ).toBeTruthy();
    expect(view.queryByText(NO_MATCHES)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });

  test('已開啟課程連線但沒有可配對的同學時，說明名單來源與下一步', async () => {
    const view = await openPanel();
    expect(view.getByText(NO_MATCHES)).toBeTruthy();
    expect(
      view.getByText('配對名單來自玩課雲的課程名冊。連接玩課雲並讀取課程後，再下拉重新整理。'),
    ).toBeTruthy();
    expect(view.queryByText(UNAVAILABLE)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });

  test('課程連線沒有開啟但已有配對時照常顯示配對', async () => {
    mockRosterEnabled = false;
    loadMatches.mockResolvedValue([buddy()]);
    const view = await openPanel();
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(view.queryByText(UNAVAILABLE)).toBeNull();
  });

  test('讀取失敗時顯示失敗並保留重試，不寫成沒有資料', async () => {
    loadMatches.mockRejectedValueOnce(new Error('roster unavailable'));
    const view = await openPanel();
    expect(view.getByText(MATCHES_FAILED)).toBeTruthy();
    expect(view.queryByText(NO_MATCHES)).toBeNull();
    expect(view.queryByText(UNAVAILABLE)).toBeNull();

    loadMatches.mockResolvedValueOnce([buddy()]);
    fireEvent.press(view.getByRole('button', { name: '再試一次' }));
    await waitFor(() => expect(view.getByText('小柏')).toBeTruthy());
    expect(loadMatches).toHaveBeenCalledTimes(2);
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });

  test('重試後仍然失敗時繼續顯示失敗', async () => {
    loadMatches.mockRejectedValue(new Error('roster unavailable'));
    const view = await openPanel();
    fireEvent.press(view.getByRole('button', { name: '再試一次' }));
    await waitFor(() => expect(loadMatches).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(view.getByText(MATCHES_FAILED)).toBeTruthy());
    expect(view.queryByText(NO_MATCHES)).toBeNull();
  });

  test('配對讀取失敗不影響讀書會分頁', async () => {
    loadMatches.mockRejectedValue(new Error('roster unavailable'));
    loadGroups.mockResolvedValue([group()]);
    const view = await openGroupTab();
    expect(view.getByText('演算法戰隊')).toBeTruthy();
    expect(view.queryByText(GROUPS_FAILED)).toBeNull();
    expect(view.queryByText(MATCHES_FAILED)).toBeNull();
  });
});

describe('讀書會：只存在這台裝置，沒有申請加入', () => {
  test('列出這台裝置建立的讀書會，說明其他同學看不到，沒有申請加入', async () => {
    loadGroups.mockResolvedValue([group()]);
    const view = await openGroupTab();
    expect(view.getByText('演算法戰隊')).toBeTruthy();
    expect(view.getByText('1 / 6 成員')).toBeTruthy();
    expect(view.queryByText('申請加入')).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('還沒有讀書會時引導建立，同樣說明只存在這台裝置', async () => {
    const view = await openGroupTab();
    expect(view.getByText('暫無讀書會')).toBeTruthy();
    expect(view.getByText('點下方的「建立讀書會」建立第一場。')).toBeTruthy();
    expect(view.getByText('建立讀書會')).toBeTruthy();
  });

  test('讀取失敗時顯示失敗並保留重試，不寫成沒有讀書會', async () => {
    loadMatches.mockResolvedValue([buddy()]);
    loadGroups.mockRejectedValueOnce(new Error('storage unavailable'));
    const view = await openPanel();
    // 讀書會讀取失敗不影響夥伴配對分頁：配對照常顯示，也不算配對失敗。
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
  });

  test('建立後說明已儲存在這台裝置，不說已上架', async () => {
    const created = group({ id: 'sg_1790000000001', name: '統計學共讀', courseName: '統計學' });
    jest.mocked(createStudyGroup).mockResolvedValue(created);
    const view = await openGroupTab();

    fireEvent.press(view.getByText('建立讀書會'));
    fireEvent.changeText(view.getByPlaceholderText('例：演算法戰隊'), '統計學共讀');
    fireEvent.changeText(view.getByPlaceholderText('例：演算法'), '統計學');
    const submit = view.getAllByText('建立讀書會').pop()!;
    await act(async () => {
      fireEvent.press(submit);
    });

    expect(createStudyGroup).toHaveBeenCalledWith(
      '統計學',
      '統計學',
      '統計學共讀',
      'pu-alice',
      '小艾',
      [{ dayOfWeek: 3, startHour: 14, endHour: 16 }],
      '圖書館 B1 討論室',
      'collaborative',
    );
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledWith('已建立', '「統計學共讀」已儲存在這台裝置。');
    await waitFor(() => expect(view.getByText('統計學共讀')).toBeTruthy());
    expect(view.queryByText('暫無讀書會')).toBeNull();
  });

  test('建立失敗時回報失敗，不顯示成已建立', async () => {
    jest.mocked(createStudyGroup).mockRejectedValue(new Error('storage unavailable'));
    const view = await openGroupTab();

    fireEvent.press(view.getByText('建立讀書會'));
    fireEvent.changeText(view.getByPlaceholderText('例：演算法戰隊'), '統計學共讀');
    fireEvent.changeText(view.getByPlaceholderText('例：演算法'), '統計學');
    await act(async () => {
      fireEvent.press(view.getAllByText('建立讀書會').pop()!);
    });

    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledWith('建立失敗', 'storage unavailable');
    expect(view.queryByText('統計學共讀')).toBeNull();
    expect(view.getByText('暫無讀書會')).toBeTruthy();
  });
});

describe('學習檔案：沒有作用的「啟用配對」開關已移除', () => {
  test('學習檔案只顯示資料，沒有開關也不跳出已啟用或已停用', async () => {
    loadMatches.mockResolvedValue([buddy()]);
    const view = await openPanel();
    expect(view.getByText('小艾')).toBeTruthy();
    expect(view.queryByText('啟用配對')).toBeNull();
    expect(view.queryByText('關閉後將不出現在其他人的學伴推薦中')).toBeNull();
    expect(view.UNSAFE_queryAllByType(Switch)).toHaveLength(0);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
