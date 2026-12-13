import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { FriendSearchScreen } from '../screens/FriendSearchScreen';
import { searchSchoolDirectoryByDisplayNamePrefix } from '../services/memberDirectory';

let mockUser: { uid: string } | null = { uid: 'alice' };
let mockSchoolId = 'pu';
let mockAuthLoading = false;
const navigation = { setOptions: jest.fn(), navigate: jest.fn() };
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser, loading: mockAuthLoading }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId } }) }));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => false }));
jest.mock('../services/memberDirectory', () => ({
  searchSchoolDirectoryByDisplayNamePrefix: jest.fn(),
}));
jest.mock('../services/friends', () => ({ getFriendshipBetween: jest.fn(async () => null) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../ui/components', () => ({
  Screen: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../components/PeerFollowButton', () => ({ PeerFollowButton: () => null }));
jest.mock('../components/RelationshipButtons', () => ({
  RelationshipButtons: ({ profileUid }: { profileUid: string }) => {
    const { Text } = require('react-native');
    return <Text>{`invite:${profileUid}`}</Text>;
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const member = (uid: string, displayName: string) => ({ uid, displayName, isDiscoverable: true });
const search = searchSchoolDirectoryByDisplayNamePrefix as jest.MockedFunction<
  typeof searchSchoolDirectoryByDisplayNamePrefix
>;

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { uid: 'alice' };
  mockSchoolId = 'pu';
  mockAuthLoading = false;
  search.mockResolvedValue([]);
});

async function enter(view: ReturnType<typeof render>, value: string) {
  fireEvent.changeText(view.getByLabelText('搜尋同校成員'), value);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
}

test('failed searches retain the query, show retry, and do not claim an empty result', async () => {
  search.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
  const view = render(<FriendSearchScreen navigation={navigation} />);
  await enter(view, '小林');
  expect(view.getByDisplayValue('小林')).toBeTruthy();
  expect(view.getByText('暫時無法搜尋。請確認網路後再試，輸入的內容仍保留。')).toBeTruthy();
  expect(view.queryByText(/找不到符合的成員/)).toBeNull();
  expect(view.getByText('暫時無法搜尋成員')).toBeTruthy();
  search.mockResolvedValueOnce([member('lin', '小林同學')]);
  await act(async () => {
    fireEvent.press(view.getByText('重新搜尋'));
  });
  expect(view.getByText('小林同學')).toBeTruthy();
  expect(search).toHaveBeenCalledTimes(2);
  expect(view.queryByText(/Firestore|displayName|directory/)).toBeNull();
});

test('permission failure explains school access instead of saying nobody matched', async () => {
  search.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
  const view = render(<FriendSearchScreen navigation={navigation} />);
  await enter(view, '小林');
  expect(
    view.getByText('目前無法查詢這所學校的成員。請確認登入狀態與學校資格後再試。'),
  ).toBeTruthy();
  expect(view.getByText('確認同校查詢資格')).toBeTruthy();
  expect(view.getByText('返回朋友')).toBeTruthy();
  expect(view.queryByText(/找不到符合的成員/)).toBeNull();
});

test('an older search cannot replace newer results or expose stale invitation controls', async () => {
  const first = deferred<ReturnType<typeof member>[]>();
  const second = deferred<ReturnType<typeof member>[]>();
  search.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const view = render(<FriendSearchScreen navigation={navigation} />);
  await enter(view, '小林');
  await enter(view, '小陳');
  await act(async () => {
    second.resolve([member('chen', '小陳同學')]);
  });
  expect(view.getByText('invite:chen')).toBeTruthy();
  await act(async () => {
    first.resolve([member('lin', '小林同學')]);
  });
  expect(view.queryByText('小林同學')).toBeNull();
  expect(view.queryByText('invite:lin')).toBeNull();
  expect(view.getByText('小陳同學')).toBeTruthy();
});

test('changing or clearing the input hides existing results before debounce finishes', async () => {
  search.mockResolvedValueOnce([member('lin', '小林同學')]);
  const view = render(<FriendSearchScreen navigation={navigation} />);
  await enter(view, '小林');
  expect(view.getByText('invite:lin')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('搜尋同校成員'), '小陳');
  expect(view.queryByText('invite:lin')).toBeNull();
  fireEvent.press(view.getByLabelText('清除搜尋'));
  expect(view.queryByText('小林同學')).toBeNull();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  // Cleared search returns to the bare input: no standing prompt line, no stale no-results panel.
  expect(view.queryByText('輸入名字開頭或帳號 ID，尋找想加的朋友。')).toBeNull();
  expect(view.queryByTestId('friend-search-no-results')).toBeNull();
  expect(view.getByLabelText('搜尋同校成員').props.value).toBe('');
});

test.each(['school', 'account', 'logout'])(
  'a %s change discards pending search results',
  async (change) => {
    const pending = deferred<ReturnType<typeof member>[]>();
    search.mockReturnValueOnce(pending.promise);
    const view = render(<FriendSearchScreen navigation={navigation} />);
    await enter(view, '小林');
    if (change === 'school') mockSchoolId = 'other';
    if (change === 'account') mockUser = { uid: 'bob' };
    if (change === 'logout') mockUser = null;
    view.rerender(<FriendSearchScreen navigation={navigation} />);
    await act(async () => {
      pending.resolve([member('lin', '小林同學')]);
    });
    expect(view.queryByText('小林同學')).toBeNull();
    expect(view.queryByText('invite:lin')).toBeNull();
    expect(view.queryByDisplayValue('小林')).toBeNull();
  },
);

test('visitors never start member or relationship reads', async () => {
  mockUser = null;
  render(
    <FriendSearchScreen
      navigation={navigation}
      route={{ params: { presetUid: 'shared_member_123456789' } }}
    />,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  expect(search).not.toHaveBeenCalled();
});

test('revalidating the same account removes search results until login is confirmed', async () => {
  search.mockResolvedValueOnce([member('lin', '小林同學')]);
  const view = render(<FriendSearchScreen navigation={navigation} />);
  await enter(view, '小林');
  expect(view.getByText('invite:lin')).toBeTruthy();
  mockAuthLoading = true;
  view.rerender(<FriendSearchScreen navigation={navigation} />);
  expect(view.getByText('正在確認登入狀態…')).toBeTruthy();
  expect(view.queryByText('invite:lin')).toBeNull();
  mockAuthLoading = false;
  view.rerender(<FriendSearchScreen navigation={navigation} />);
  expect(view.queryByText('invite:lin')).toBeNull();
  expect(view.queryByDisplayValue('小林')).toBeNull();
});

describe('opened with a name to look for (e.g. from a study-buddy card)', () => {
  const NOTE =
    '以下是名字開頭相同的同校成員。名稱是成員自己設定的，不一定是你要找的那位同學，請確認後再聯絡。';
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

  test('the name is filled in and searched, and the results are not presented as that person', async () => {
    search.mockResolvedValueOnce([member('lin', '林同學'), member('lin2', '林同學二號')]);
    const view = render(
      <FriendSearchScreen
        navigation={navigation}
        route={{ params: { initialQuery: ' 林同學 ' } }}
      />,
    );
    await settle();
    expect(view.getByDisplayValue('林同學')).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('pu', '林同學', 24);
    expect(view.getByText('invite:lin')).toBeTruthy();
    expect(view.getByText('invite:lin2')).toBeTruthy();
    expect(view.getByText(NOTE)).toBeTruthy();
  });

  test('nobody found says the classmate may not use the app or may use another name', async () => {
    const view = render(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery: '林同學' } }} />,
    );
    await settle();
    expect(
      view.getByText(
        '找不到名字開頭是「林同學」的同校成員。對方可能還沒有使用這個 App，或在 App 裡用了不同的名稱。',
      ),
    ).toBeTruthy();
    // 沒有畫面可以關閉「被搜尋」，所以不把原因推給對方的設定。
    expect(view.queryByText(/尚未開啟搜尋/)).toBeNull();
    expect(view.queryByText(NOTE)).toBeNull();

    // 使用者自己改了搜尋內容之後，回到一般的說明。
    await enter(view, '小陳');
    expect(view.getByText(/找不到符合的成員/)).toBeTruthy();
  });

  test('result rows show the name but never the account id', async () => {
    search.mockResolvedValueOnce([
      { ...member('pu-s1101234', '林同學'), roleLabel: '學生', department: '資管系' },
      { uid: 'pu-s1105678', displayName: null, isDiscoverable: true } as never,
    ]);
    const view = render(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery: '林同學' } }} />,
    );
    await settle();
    expect(view.getByText('林同學')).toBeTruthy();
    expect(view.getByText('學生 · 資管系')).toBeTruthy();
    // 學校帳號的 ID 帶有學號，不印在列表上，也不拿來當沒有名稱時的稱呼。
    expect(view.getByText('未設定名稱的成員')).toBeTruthy();
    expect(view.queryByText('pu-s1101234')).toBeNull();
    expect(view.queryByText(/^pu-s11/)).toBeNull();
  });

  test('the note goes away once the user types something else', async () => {
    search.mockResolvedValueOnce([member('lin', '林同學')]);
    const view = render(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery: '林同學' } }} />,
    );
    await settle();
    expect(view.getByText(NOTE)).toBeTruthy();
    search.mockResolvedValueOnce([member('chen', '小陳同學')]);
    await enter(view, '小陳');
    expect(view.getByText('invite:chen')).toBeTruthy();
    expect(view.queryByText(NOTE)).toBeNull();
  });

  test.each([
    ['empty', ''],
    ['blank', '   '],
    ['not text', 48213],
    ['missing', undefined],
  ])('a %s name is ignored', async (_label, initialQuery) => {
    const view = render(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery } }} />,
    );
    await settle();
    expect(view.getByLabelText('搜尋同校成員').props.value).toBe('');
    expect(search).not.toHaveBeenCalled();
  });

  test('a name longer than the search box allows is cut to 128 characters', async () => {
    const view = render(
      <FriendSearchScreen
        navigation={navigation}
        route={{ params: { initialQuery: '林'.repeat(200) } }}
      />,
    );
    await settle();
    expect(view.getByLabelText('搜尋同校成員').props.value).toBe('林'.repeat(128));
    expect(search).toHaveBeenCalledWith('pu', '林'.repeat(128), 24);
  });

  test('the name is not carried over to another account', async () => {
    search.mockResolvedValue([member('lin', '林同學')]);
    const route = { params: { initialQuery: '林同學' } };
    const view = render(<FriendSearchScreen navigation={navigation} route={route} />);
    await settle();
    expect(view.getByDisplayValue('林同學')).toBeTruthy();

    mockUser = { uid: 'bob' };
    search.mockClear();
    view.rerender(<FriendSearchScreen navigation={navigation} route={route} />);
    await settle();
    expect(view.getByLabelText('搜尋同校成員').props.value).toBe('');
    expect(view.queryByText('invite:lin')).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  test('the name is not carried over to another school', async () => {
    search.mockResolvedValue([member('lin', '林同學')]);
    const route = { params: { initialQuery: '林同學' } };
    const view = render(<FriendSearchScreen navigation={navigation} route={route} />);
    await settle();
    expect(view.getByDisplayValue('林同學')).toBeTruthy();

    mockSchoolId = 'nthu';
    search.mockClear();
    view.rerender(<FriendSearchScreen navigation={navigation} route={route} />);
    await settle();
    expect(view.getByLabelText('搜尋同校成員').props.value).toBe('');
    expect(search).not.toHaveBeenCalled();
  });

  test('a name brought in after switching school is used for the school it was brought into', async () => {
    const view = render(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery: '林同學' } }} />,
    );
    await settle();
    mockSchoolId = 'nthu';
    search.mockClear();
    view.rerender(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery: '陳同學' } }} />,
    );
    await settle();
    expect(view.getByDisplayValue('陳同學')).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('nthu', '陳同學', 24);
  });

  test('bringing the same name in again fills the box again after the user changed it', async () => {
    const view = render(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery: '林同學' } }} />,
    );
    await settle();
    await enter(view, '小陳');
    expect(view.getByDisplayValue('小陳')).toBeTruthy();

    // 再從學伴卡片點一次同一位同學：參數內容一樣，但是新的一次帶入。
    view.rerender(
      <FriendSearchScreen navigation={navigation} route={{ params: { initialQuery: '林同學' } }} />,
    );
    await settle();
    expect(view.getByDisplayValue('林同學')).toBeTruthy();
  });

  test('re-rendering without a new navigation does not overwrite what the user typed', async () => {
    const route = { params: { initialQuery: '林同學' } };
    const view = render(<FriendSearchScreen navigation={navigation} route={route} />);
    await settle();
    await enter(view, '小陳');
    view.rerender(<FriendSearchScreen navigation={navigation} route={route} />);
    await settle();
    expect(view.getByDisplayValue('小陳')).toBeTruthy();
  });

  test('the name waits for sign-in to be confirmed and is then applied', async () => {
    mockAuthLoading = true;
    const route = { params: { initialQuery: '林同學' } };
    const view = render(<FriendSearchScreen navigation={navigation} route={route} />);
    expect(view.getByText('正在確認登入狀態…')).toBeTruthy();
    mockAuthLoading = false;
    view.rerender(<FriendSearchScreen navigation={navigation} route={route} />);
    await settle();
    expect(view.getByDisplayValue('林同學')).toBeTruthy();
    expect(search).toHaveBeenCalledWith('pu', '林同學', 24);
  });
});

test('without a school the search asks for one before any directory read', async () => {
  mockSchoolId = '';
  const view = render(<FriendSearchScreen navigation={navigation} />);
  await enter(view, '小林');
  expect(view.getByText('先選擇學校')).toBeTruthy();
  expect(search).not.toHaveBeenCalled();
});

test('no matches is an empty state with 修改搜尋, distinct from a failure', async () => {
  const view = render(<FriendSearchScreen navigation={navigation} />);
  await enter(view, '不存在');
  expect(view.getByText('找不到符合的同校成員')).toBeTruthy();
  expect(view.getByText('修改搜尋')).toBeTruthy();
  expect(view.queryByText('暫時無法搜尋成員')).toBeNull();
});
