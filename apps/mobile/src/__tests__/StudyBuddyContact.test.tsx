import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { rootNavigateNested2 } from '../app/rootNavigation';
import { StudyBuddyPanel } from '../screens/community/StudyBuddyPanel';
import { CampusSocialNavProvider } from '../screens/social/CampusSocialNavContext';
import { prepareDmConversation } from '../services/dmConversations';
import { getStudyBuddyRoster, type BuddyMatch } from '../services/studyBuddyEngine';

let mockUser: { uid: string; displayName: string } | null = {
  uid: 'pu-alice',
  displayName: '小艾',
};
let mockSchoolId = 'pu';
let mockFirebaseMockMode = false;
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId } }) }));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => mockFirebaseMockMode }));
jest.mock('../app/rootNavigation', () => ({ rootNavigateNested2: jest.fn(() => true) }));
jest.mock('../services/dmConversations', () => ({ prepareDmConversation: jest.fn() }));
jest.mock('../services/studyBuddyEngine', () => ({
  UNNAMED_CLASSMATE: '未提供姓名',
  getStudyBuddyRoster: jest.fn(),
  isRosterConnectionError: () => false,
  getStudyGroups: jest.fn(async () => []),
  buildMyStudyProfile: jest.fn(async () => ({
    userId: 'pu-alice',
    displayName: '小艾',
    department: '資管系',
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

const prepare = jest.mocked(prepareDmConversation);
const navigate = jest.mocked(rootNavigateNested2);
const peer = { viewerUid: 'pu-alice', schoolId: 'pu', peerUid: 'pu-bob' };
const conversationId = 'dm_pu_pu-alice_pu-bob';
const NO_ACCOUNT = '課程名冊沒有這位同學的 App 帳號，所以不能從這裡直接傳訊息。';
const SAMPLE = '這是示範配對，不是實際同學，無法傳訊息。';
const DENIED = '目前無法與這位同學開啟私訊，請確認登入帳號與所屬學校。';
const FAILED = '暫時無法開啟對話，請檢查網路後再試一次。';

let leaveScreen: (() => void) | undefined;
const stackNav = {
  addListener: jest.fn((event: string, listener: () => void) => {
    if (event === 'blur') leaveScreen = listener;
    return () => {
      leaveScreen = undefined;
    };
  }),
};

/** 帶有 App 帳號的學伴。目前沒有資料來源會給帳號，這裡驗證的是有帳號時的流程。 */
function buddy(change: Partial<BuddyMatch> = {}): BuddyMatch {
  return {
    userId: 'roster-41',
    accountUid: 'pu-bob',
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** 和私訊服務一樣：請求被中止時以 cancelled 拒絕，否則一直沒有回應。 */
function pendingUntilAborted(_input: unknown, signal: AbortSignal) {
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () =>
      reject(Object.assign(new Error('對話已切換。'), { code: 'cancelled' })),
    );
  });
}

async function openPanel(matches: BuddyMatch[]) {
  jest.mocked(getStudyBuddyRoster).mockResolvedValue({ matches, partial: false });
  const view = render(
    <CampusSocialNavProvider navigation={stackNav as never}>
      <StudyBuddyPanel />
    </CampusSocialNavProvider>,
  );
  await waitFor(() => expect(view.getByText(matches[0].displayName)).toBeTruthy());
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockUser = { uid: 'pu-alice', displayName: '小艾' };
  mockSchoolId = 'pu';
  mockFirebaseMockMode = false;
  leaveScreen = undefined;
});

describe('聯絡學伴：成功', () => {
  test('已有對話時，確認後直接進入那一段對話，不跳提示視窗', async () => {
    const receipt = deferred<{ conversationId: string; peerUid: string; exists: boolean }>();
    prepare.mockReturnValueOnce(receipt.promise);
    const view = await openPanel([buddy()]);
    const button = view.getByRole('button', { name: '聯絡學伴 小柏' });
    expect(button).toBeEnabled();

    fireEvent.press(button);
    expect(view.getByText('正在開啟對話…')).toBeTruthy();
    expect(button).toBeDisabled();
    expect(button.props.accessibilityState).toMatchObject({ busy: true });
    // 確認期間再按一次不會重複送出，也還沒有離開學伴畫面。
    fireEvent.press(button);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0][0]).toEqual(peer);
    expect(navigate).not.toHaveBeenCalled();

    await act(async () => {
      receipt.resolve({ conversationId, peerUid: 'pu-bob', exists: true });
    });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('我的', '訊息', 'Chat', { peerId: 'pu-bob', conversationId });
    expect(view.getByText('聯絡學伴')).toBeTruthy();
    expect(button).toBeEnabled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('還沒有對話時只帶對象進入，交給對話畫面在第一則訊息建立', async () => {
    prepare.mockResolvedValueOnce({ conversationId, peerUid: 'pu-bob', exists: false });
    const view = await openPanel([buddy()]);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
    });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('我的', '訊息', 'Chat', { peerId: 'pu-bob' });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('每張卡片各自對應自己的學伴', async () => {
    prepare.mockImplementation(async (input) => ({
      conversationId: `dm_pu_${[input.viewerUid, input.peerUid].sort().join('_')}`,
      peerUid: input.peerUid,
      exists: true,
    }));
    const view = await openPanel([
      buddy(),
      buddy({ userId: 'roster-42', accountUid: 'pu-chen', displayName: '小陳' }),
    ]);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小陳' }));
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('我的', '訊息', 'Chat', {
      peerId: 'pu-chen',
      conversationId: 'dm_pu_pu-alice_pu-chen',
    });
  });
});

describe('聯絡學伴：失敗', () => {
  test('連線失敗時留在原畫面說明，並保留再試一次', async () => {
    prepare.mockRejectedValueOnce(new TypeError('Network request failed'));
    const view = await openPanel([buddy()]);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
    });
    expect(view.getByRole('alert')).toHaveTextContent(FAILED);
    expect(navigate).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();

    const retry = view.getByRole('button', { name: '再試一次，聯絡學伴 小柏' });
    expect(view.getByText('再試一次')).toBeTruthy();
    expect(retry).toBeEnabled();
    prepare.mockResolvedValueOnce({ conversationId, peerUid: 'pu-bob', exists: true });
    await act(async () => {
      fireEvent.press(retry);
    });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare.mock.calls[1][0]).toEqual(peer);
    expect(navigate).toHaveBeenCalledWith('我的', '訊息', 'Chat', { peerId: 'pu-bob', conversationId });
    expect(view.queryByText(FAILED)).toBeNull();
    expect(view.getByText('聯絡學伴')).toBeTruthy();
  });

  test('回應不完整時不當成已開啟對話', async () => {
    prepare.mockRejectedValueOnce(new Error('尚未確認對話，請再試一次。'));
    const view = await openPanel([buddy()]);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
    });
    expect(view.getByRole('alert')).toHaveTextContent(FAILED);
    expect(navigate).not.toHaveBeenCalled();
  });

  test('私訊服務遲遲沒有回應時，逾時後變成可重試的失敗', async () => {
    const view = await openPanel([buddy()]);
    jest.useFakeTimers();
    prepare.mockImplementationOnce(pendingUntilAborted);
    try {
      fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
      expect(view.getByText('正在開啟對話…')).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(19999);
      });
      expect(view.getByText('正在開啟對話…')).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
    } finally {
      jest.useRealTimers();
    }
    expect(prepare.mock.calls[0][1].aborted).toBe(true);
    expect(view.getByRole('alert')).toHaveTextContent(FAILED);
    expect(view.getByRole('button', { name: '再試一次，聯絡學伴 小柏' })).toBeEnabled();
    expect(navigate).not.toHaveBeenCalled();
  });

  test('確認期間離開畫面，遲到的回應不會再把人帶進對話', async () => {
    const receipt = deferred<{ conversationId: string; peerUid: string; exists: boolean }>();
    prepare.mockReturnValueOnce(receipt.promise);
    const view = await openPanel([buddy()]);
    fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
    expect(view.getByText('正在開啟對話…')).toBeTruthy();

    act(() => leaveScreen?.());
    expect(prepare.mock.calls[0][1].aborted).toBe(true);
    expect(view.getByText('聯絡學伴')).toBeTruthy();
    await act(async () => {
      receipt.resolve({ conversationId, peerUid: 'pu-bob', exists: true });
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByRole('button', { name: '聯絡學伴 小柏' })).toBeEnabled();
  });

  test('確認期間離開畫面，被取消的確認不會顯示成失敗', async () => {
    prepare.mockImplementationOnce(pendingUntilAborted);
    const view = await openPanel([buddy()]);
    fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
    expect(view.getByText('正在開啟對話…')).toBeTruthy();

    // 取消後私訊服務會以 cancelled 拒絕；那是使用者自己離開，不是開啟失敗。
    await act(async () => {
      leaveScreen?.();
    });
    expect(prepare.mock.calls[0][1].aborted).toBe(true);
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.queryByText(FAILED)).toBeNull();
    expect(view.getByText('聯絡學伴')).toBeTruthy();
    expect(view.getByRole('button', { name: '聯絡學伴 小柏' })).toBeEnabled();
    expect(navigate).not.toHaveBeenCalled();
  });

  test('離開學伴分頁後，遲到的回應不導向對話', async () => {
    const receipt = deferred<{ conversationId: string; peerUid: string; exists: boolean }>();
    prepare.mockReturnValueOnce(receipt.promise);
    const view = await openPanel([buddy()]);
    fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
    view.unmount();
    expect(prepare.mock.calls[0][1].aborted).toBe(true);
    await act(async () => {
      receipt.resolve({ conversationId, peerUid: 'pu-bob', exists: true });
    });
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('聯絡學伴：不允許', () => {
  test('名冊同學沒有對應的 App 帳號時說明原因，不放按不下去的「聯絡學伴」', async () => {
    const view = await openPanel([buddy({ userId: '48213', accountUid: null })]);
    expect(view.getByText(NO_ACCOUNT)).toBeTruthy();
    expect(view.queryByRole('button', { name: /聯絡學伴/ })).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('名冊同學可以用名冊上的姓名到同校成員搜尋找人，不帶名冊編號，也不開啟私訊', async () => {
    const view = await openPanel([buddy({ userId: '48213', accountUid: null })]);
    fireEvent.press(view.getByRole('button', { name: '用名字在同校成員裡尋找 小柏' }));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('我的', '訊息', 'FriendSearch', { initialQuery: '小柏' });
    expect(JSON.stringify(navigate.mock.calls)).not.toContain('48213');
    expect(prepare).not.toHaveBeenCalled();
  });

  test('每張名冊同學的卡片各自帶自己的名字去搜尋', async () => {
    const view = await openPanel([
      buddy({ userId: '48213', accountUid: null }),
      buddy({ userId: '48214', accountUid: null, displayName: '小陳' }),
    ]);
    fireEvent.press(view.getByRole('button', { name: '用名字在同校成員裡尋找 小陳' }));
    expect(navigate).toHaveBeenCalledWith('我的', '訊息', 'FriendSearch', { initialQuery: '小陳' });
  });

  test('名冊上沒有姓名的同學沒有可以搜尋的名字，只說明原因', async () => {
    const view = await openPanel([
      buddy({ userId: '48213', accountUid: null, displayName: '未提供姓名' }),
    ]);
    expect(view.getByText(NO_ACCOUNT)).toBeTruthy();
    expect(view.queryByText('用名字尋找這位同學')).toBeNull();
    expect(view.queryByRole('button', { name: /聯絡學伴/ })).toBeNull();
  });

  test('示範模式沒有連接學校通訊錄，名冊同學不提供搜尋', async () => {
    mockFirebaseMockMode = true;
    const view = await openPanel([buddy({ userId: '48213', accountUid: null })]);
    expect(view.getByText(NO_ACCOUNT)).toBeTruthy();
    expect(view.queryByText('用名字尋找這位同學')).toBeNull();
  });

  test('示範帳號同樣沒有連接學校通訊錄，名冊同學不提供搜尋', async () => {
    mockUser = { uid: 'demo_student', displayName: '小艾' };
    const view = await openPanel([buddy({ userId: '48213', accountUid: null })]);
    expect(view.getByText(NO_ACCOUNT)).toBeTruthy();
    expect(view.queryByText('用名字尋找這位同學')).toBeNull();
  });

  test('沒有登入時不能搜尋同校成員，名冊同學不提供搜尋', async () => {
    mockUser = null;
    const view = await openPanel([buddy({ userId: '48213', accountUid: null })]);
    expect(view.queryByText('用名字尋找這位同學')).toBeNull();
    expect(view.queryByRole('button', { name: /聯絡學伴/ })).toBeNull();
  });

  test('示範配對不是實際同學，不能聯絡', async () => {
    const view = await openPanel([
      buddy({ userId: 'mock_0', accountUid: null, isSample: true, displayName: '小明' }),
    ]);
    const button = view.getByRole('button', { name: '聯絡學伴 小明' });
    expect(button).toBeDisabled();
    expect(view.getByText(SAMPLE)).toBeTruthy();
    fireEvent.press(button);
    expect(prepare).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    // 示範資料沒有可以找的人。
    expect(view.queryByText('用名字尋找這位同學')).toBeNull();
  });

  test('未登入或尚未確認學校時不送出確認', async () => {
    mockUser = null;
    const guest = await openPanel([buddy()]);
    expect(guest.getByRole('button', { name: '聯絡學伴 小柏' })).toBeDisabled();
    expect(guest.getByText('登入後才能傳訊息給學伴。')).toBeTruthy();
    guest.unmount();

    mockUser = { uid: 'pu-alice', displayName: '小艾' };
    mockSchoolId = '';
    const noSchool = await openPanel([buddy()]);
    expect(noSchool.getByRole('button', { name: '聯絡學伴 小柏' })).toBeDisabled();
    expect(noSchool.getByText('尚未確認所屬學校，無法開啟私訊。')).toBeTruthy();
    expect(prepare).not.toHaveBeenCalled();
  });

  test.each([
    ['私訊服務的權限檢查', { code: 'functions/permission-denied' }],
    ['本機的帳號檢查', { code: 'permission-denied' }],
    ['登入已失效', { code: 'functions/unauthenticated' }],
  ])('%s拒絕時說明原因，不進入對話', async (_label, rejection) => {
    prepare.mockRejectedValueOnce(Object.assign(new Error('denied'), rejection));
    const view = await openPanel([buddy()]);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '聯絡學伴 小柏' }));
    });
    expect(view.getByRole('alert')).toHaveTextContent(DENIED);
    expect(view.queryByText(FAILED)).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
