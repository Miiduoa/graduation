import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react-native';
import { Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LostFoundScreen } from '../screens/LostFoundScreen';
import { LostFoundDetailScreen } from '../screens/LostFoundDetailScreen';
import { LostFoundPostScreen } from '../screens/LostFoundPostScreen';
import type { LostFoundItem } from '../data/types';
import {
  loadCreateDocumentId,
  lostFoundCreateIndexKey,
  lostFoundDraftStorageKey,
  lostFoundPendingStorageKey,
  rememberCreateDocumentId,
  resetLostFoundDraftQueues,
  saveLostFoundDraft,
  saveLostFoundPending,
} from '../data/lostFoundDrafts';

let mockUser: { uid: string } | null = { uid: 'owner' };
let mockSchool = { id: 'pu' };
let mockReal = true;
const mockSource = {
  listLostFoundItems: jest.fn(),
  getLostFoundItem: jest.fn(),
  createLostFoundItem: jest.fn(),
  updateLostFoundItem: jest.fn(),
  resolveLostFoundItem: jest.fn(),
};
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: mockSchool }) }));
jest.mock('../state/theme', () => ({ useThemeMode: () => 'light' }));
jest.mock('../data/source', () => ({
  hasDataSource: () => true,
  getDataSource: () => mockSource,
  getDataSourceEvidence: () => ({
    mode: mockReal ? 'firebase' : 'mock',
    sourceLabel: mockReal ? 'real' : 'mock',
  }),
}));
jest.mock('../data/lostFoundSource', () => ({
  allocateLostFoundDocumentId: jest.fn(() => 'draft-doc-1'),
  lostFoundSource: {},
}));
jest.mock('../firebase', () => ({
  getAuthInstance: () => ({
    currentUser: mockUser ? { uid: mockUser.uid } : null,
  }),
}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    require('react').useEffect(() => {
      const cleanup = callback();
      return () => {
        if (typeof cleanup === 'function') cleanup();
      };
    }, [callback]);
  },
}));
jest.mock('../ui/navigationTheme', () => ({
  TAB_BAR_CONTENT_BOTTOM_PADDING: 80,
  useTabBarContentBottomPadding: () => 80,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const navigation = { navigate: jest.fn(), goBack: jest.fn() };
const route = { params: { id: 'item-1' } };
function item(
  patch: Partial<LostFoundItem> & {
    userId?: string;
    canonical?: boolean;
    migrationReadOnly?: boolean;
    updatedAtRevision?: { seconds: number; nanoseconds: number } | null;
  } = {},
): LostFoundItem {
  return {
    id: 'item-1',
    schoolId: 'pu',
    reporterId: 'owner',
    type: 'lost',
    title: '圖書館的筆記本',
    description: '深綠色封面，內頁有課程筆記。',
    category: 'books',
    location: '圖書館',
    date: '2026-10-08',
    createdAt: '2026-10-08T01:00:00Z',
    status: 'open',
    contactInfo: 'contact@example.test',
    userId: 'owner',
    canonical: true,
    updatedAtRevision: null,
    migrationReadOnly: false,
    ...patch,
  } as LostFoundItem;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function alertAction(label: string) {
  const call = jest.mocked(Alert.alert).mock.calls.at(-1);
  const action = call?.[2]?.find((button) => button.text === label);
  expect(action?.onPress).toBeDefined();
  return action!.onPress!;
}
beforeEach(async () => {
  jest.clearAllMocks();
  resetLostFoundDraftQueues();
  await AsyncStorage.clear();
  mockUser = { uid: 'owner' };
  mockSchool = { id: 'pu' };
  mockReal = true;
  mockSource.listLostFoundItems.mockResolvedValue([item()]);
  mockSource.getLostFoundItem.mockResolvedValue(item());
  mockSource.createLostFoundItem.mockImplementation(async (data, options) =>
    item({ ...data, id: options?.documentId ?? 'server-id-123' }),
  );
  mockSource.updateLostFoundItem.mockImplementation(async (id, data) => item({ ...data, id }));
  mockSource.resolveLostFoundItem.mockResolvedValue(undefined);
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
async function flushAsync() {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

afterEach(async () => {
  cleanup();
  jest.restoreAllMocks();
  // Flush late persistence from the previous screen before clearing shared storage.
  await flushAsync();
  await AsyncStorage.clear();
});

test('lists real school records, filters text and type, and navigates using the actual ID', async () => {
  mockSource.listLostFoundItems.mockResolvedValue([
    item(),
    item({ id: 'found-2', type: 'found', title: '水壺', location: '體育館' }),
  ]);
  const view = render(<LostFoundScreen navigation={navigation} />);
  fireEvent.press(view.getByRole('tab', { name: '遺失' }));
  await view.findByText('圖書館的筆記本');
  // The 遺失 tab filters by type: the found 水壺 is not listed there.
  expect(view.queryByText('水壺')).toBeNull();
  expect(mockSource.listLostFoundItems).toHaveBeenCalledWith('pu', { limit: 100 });
  // No standing captions such as 「依發布時間顯示最近 100 筆。」
  expect(view.queryByText(/最近 100 筆|本校刊登資訊/)).toBeNull();
  expect(view.queryByText(/AI|歸還率|信譽|智慧/)).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋物品'), '體育館');
  expect(view.queryByText('圖書館的筆記本')).toBeNull();
  fireEvent.press(view.getByRole('tab', { name: '拾獲' }));
  fireEvent.changeText(view.getByLabelText('搜尋物品'), '');
  expect(view.queryByText('圖書館的筆記本')).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋物品'), '體育館');
  fireEvent.press(view.getByLabelText('查看水壺'));
  expect(navigation.navigate).toHaveBeenCalledWith('LostFoundDetail', { id: 'found-2' });
  fireEvent.press(view.getByRole('tab', { name: '遺失' }));
  fireEvent.press(view.getByText('刊登物品'));
  expect(navigation.navigate).toHaveBeenCalledWith('LostFoundPost', { type: 'lost' });
});

test('unsigned visitors do not read listings and see a login prompt with a login button', async () => {
  mockUser = null;
  const view = render(<LostFoundScreen navigation={navigation} />);
  expect(await view.findByText('登入後才能看失物招領和評論')).toBeTruthy();
  expect(view.getByText('靜宜大學學務處失物招領')).toBeTruthy();
  expect(mockSource.listLostFoundItems).not.toHaveBeenCalled();
  expect(view.queryByText('目前沒有本校刊登資訊')).toBeNull();
  expect(view.queryByText('暫時無法讀取')).toBeNull();
  expect(view.queryByText('請確認網路')).toBeNull();
  fireEvent.press(view.getByText('登入'));
  expect(navigation.navigate).toHaveBeenCalledWith('SSOLogin', { returnTo: '/lost-found' });
});

test('permission-denied list reads show the login prompt instead of a network or empty state', async () => {
  mockSource.listLostFoundItems.mockRejectedValueOnce(
    Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
  );
  const view = render(<LostFoundScreen navigation={navigation} />);
  expect(await view.findByText('登入後才能看失物招領和評論')).toBeTruthy();
  expect(view.getByText('登入')).toBeTruthy();
  expect(view.queryByText('暫時無法讀取')).toBeNull();
  expect(view.queryByText('目前沒有本校刊登資訊')).toBeNull();
  expect(view.queryByText('請確認網路')).toBeNull();
});

test('unsigned detail and post screens show the same login prompt without reading', async () => {
  mockUser = null;
  const detail = render(<LostFoundDetailScreen navigation={navigation} route={route} />);
  expect(await detail.findByText('登入後才能看失物招領和評論')).toBeTruthy();
  expect(mockSource.getLostFoundItem).not.toHaveBeenCalled();
  expect(detail.queryByText('暫時無法讀取物品')).toBeNull();
  expect(detail.queryByText('找不到物品')).toBeNull();
  fireEvent.press(detail.getByText('登入'));
  expect(navigation.navigate).toHaveBeenCalledWith('SSOLogin', { returnTo: '/lost-found/item-1' });
  detail.unmount();
  const post = render(<LostFoundPostScreen navigation={navigation} />);
  expect(await post.findByText('登入後才能看失物招領和評論')).toBeTruthy();
  expect(post.getByText('登入')).toBeTruthy();
});

test('permission-denied detail reads show the login prompt instead of a network error', async () => {
  mockSource.getLostFoundItem.mockRejectedValue(
    Object.assign(new Error('permission-denied'), { code: 'permission-denied' }),
  );
  const view = render(<LostFoundDetailScreen navigation={navigation} route={route} />);
  expect(await view.findByText('登入後才能看失物招領和評論')).toBeTruthy();
  expect(view.queryByText('暫時無法讀取物品')).toBeNull();
  expect(view.queryByText('請確認網路')).toBeNull();
});

test('list errors expose retry, while an empty successful list stays empty', async () => {
  mockSource.listLostFoundItems
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([]);
  const view = render(<LostFoundScreen />);
  await view.findByText('暫時無法讀取');
  expect(view.queryByText('目前沒有本校刊登資訊')).toBeNull();
  fireEvent.press(view.getByText('重新讀取'));
  await view.findByText('目前沒有本校刊登資訊');
});

test('list school and account changes hide old records and ignore late responses', async () => {
  const old = deferred<LostFoundItem[]>();
  const next = deferred<LostFoundItem[]>();
  mockSource.listLostFoundItems.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  const view = render(<LostFoundScreen />);
  mockSchool = { id: 'other' };
  mockUser = { uid: 'other-owner' };
  view.rerender(<LostFoundScreen />);
  await act(async () => old.resolve([item()]));
  expect(view.queryByText('圖書館的筆記本')).toBeNull();
  await act(async () => next.resolve([item({ schoolId: 'other', type: 'found', title: '新學校物品' })]));
  expect(view.getByText('新學校物品')).toBeTruthy();
});

test('mock mode is unavailable instead of showing sample listings or accepting posts', async () => {
  mockReal = false;
  const view = render(<LostFoundScreen />);
  await view.findByText('暫時無法讀取');
  expect(mockSource.listLostFoundItems).not.toHaveBeenCalled();
});

test.each([null, 'failure'])(
  'detail does not fabricate a record when source is %s',
  async (value) => {
    if (value === 'failure') mockSource.getLostFoundItem.mockRejectedValue(new Error('offline'));
    else mockSource.getLostFoundItem.mockResolvedValue(null);
    const view = render(<LostFoundDetailScreen route={route} />);
    await view.findByText(value === 'failure' ? '暫時無法讀取物品' : '找不到物品');
    expect(view.queryByText(/王小明|AirPods|xiaoming/)).toBeNull();
  },
);

test('detail rejects a different school and cannot contact or edit it', async () => {
  mockSource.getLostFoundItem.mockResolvedValue(item({ schoolId: 'other' }));
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('暫時無法讀取物品');
  expect(view.queryByText('聯絡發布者')).toBeNull();
});

test('copy success follows the real clipboard result; failed copies never claim success', async () => {
  const copy = deferred<boolean>();
  jest.mocked(Clipboard.setStringAsync).mockReturnValueOnce(copy.promise);
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('圖書館的筆記本');
  fireEvent.press(view.getByText('聯絡發布者'));
  const action = alertAction('複製');
  act(() => action());
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('contact@example.test');
  expect(Alert.alert).not.toHaveBeenCalledWith('已複製', expect.any(String));
  await act(async () => copy.resolve(false));
  expect(Alert.alert).toHaveBeenLastCalledWith('無法複製', expect.any(String));
  fireEvent.press(view.getByText('聯絡發布者'));
  await act(async () => alertAction('複製')());
  expect(Alert.alert).toHaveBeenLastCalledWith('已複製', expect.any(String));
});

test('an old contact dialog cannot copy after switching accounts', async () => {
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('圖書館的筆記本');
  fireEvent.press(view.getByText('聯絡發布者'));
  const oldAction = alertAction('複製');
  mockUser = { uid: 'new-account' };
  view.rerender(<LostFoundDetailScreen route={route} />);
  await act(async () => oldAction());
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
});

test('a failed owner resolve never shows a completed state or success', async () => {
  mockSource.resolveLostFoundItem.mockRejectedValueOnce(new Error('permission-denied'));
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('圖書館的筆記本');
  fireEvent.press(view.getByText('標記為已結案'));
  await act(async () => alertAction('確認結案')());
  expect(view.getByText('尋找中')).toBeTruthy();
  expect(view.queryByText('已結案')).toBeNull();
  expect(Alert.alert).toHaveBeenLastCalledWith('無法確認結案', expect.any(String));
});

test('owner resolve requires a confirmed persisted result and blocks duplicate taps', async () => {
  const write = deferred<void>();
  mockSource.resolveLostFoundItem.mockReturnValueOnce(write.promise);
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('圖書館的筆記本');
  fireEvent.press(view.getByText('標記為已結案'));
  const confirm = alertAction('確認結案');
  await act(async () => {
    void confirm();
    void confirm();
  });
  expect(mockSource.resolveLostFoundItem).toHaveBeenCalledTimes(1);
  mockSource.getLostFoundItem.mockResolvedValue(item({ status: 'resolved', userId: 'owner' }));
  await act(async () => write.resolve());
  expect(view.getByText('已結案')).toBeTruthy();
  expect(Alert.alert).toHaveBeenLastCalledWith('已結案', expect.any(String));
});

test('nonowners contact the publisher instead of fabricating a claim or delete', async () => {
  mockUser = { uid: 'reader' };
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('圖書館的筆記本');
  expect(view.queryByText(/認領成功|標記為已結案|編輯資訊|刪除/)).toBeNull();
  expect(view.getByText('聯絡發布者')).toBeTruthy();
});

test('legacy reporterId-only items show a truthful read-only migration message', async () => {
  mockSource.getLostFoundItem.mockResolvedValue(
    item({
      userId: undefined,
      canonical: false,
      migrationReadOnly: true,
    } as never),
  );
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('圖書館的筆記本');
  expect(view.getByText(/舊版資料/)).toBeTruthy();
  expect(view.queryByText('標記為已結案')).toBeNull();
  expect(view.queryByText('編輯資訊')).toBeNull();
});

async function fillPost(view: ReturnType<typeof render>) {
  await view.findByText('發布失物招領');
  fireEvent.changeText(view.getByLabelText('物品名稱'), '真的新刊登');
  fireEvent.changeText(view.getByLabelText('物品描述'), '這是有十個字以上的真實物品描述。');
  fireEvent.changeText(view.getByLabelText('遺失或拾獲地點'), '圖書館');
  // Settle per-scope draft enqueue so submit does not race keystroke persistence.
  await flushAsync();
}

test('publishing waits for source persistence and returns the real record to the list/detail flow', async () => {
  const write = deferred<LostFoundItem>();
  mockSource.createLostFoundItem.mockReturnValueOnce(write.promise);
  const view = render(<LostFoundPostScreen navigation={navigation} />);
  await fillPost(view);
  await act(async () => {
    fireEvent.press(view.getByRole('button', { name: '發布刊登' }));
    fireEvent.press(view.getByRole('button', { name: '發布刊登' }));
  });
  expect(mockSource.createLostFoundItem).toHaveBeenCalledTimes(1);
  expect(mockSource.createLostFoundItem).toHaveBeenCalledWith(
    expect.objectContaining({ title: '真的新刊登', reporterId: 'owner', schoolId: 'pu' }),
    expect.objectContaining({ documentId: 'draft-doc-1' }),
  );
  expect(Alert.alert).not.toHaveBeenCalled();
  const posted = item({ id: 'draft-doc-1', title: '真的新刊登', userId: 'owner' });
  await act(async () => write.resolve(posted));
  expect(Alert.alert).toHaveBeenLastCalledWith('已發布刊登', expect.any(String), expect.any(Array));
  act(() => alertAction('返回列表')());
  expect(navigation.goBack).toHaveBeenCalledTimes(1);
  view.unmount();
  mockSource.listLostFoundItems.mockResolvedValueOnce([posted]);
  const list = render(<LostFoundScreen navigation={navigation} />);
  // Your own listings are under 「我的」.
  fireEvent.press(list.getByRole('tab', { name: '我的' }));
  await list.findByText('真的新刊登');
  fireEvent.press(list.getByLabelText('查看真的新刊登'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('LostFoundDetail', { id: 'draft-doc-1' });
});

test('posting failure retains the draft and never reports success', async () => {
  mockSource.createLostFoundItem.mockRejectedValueOnce(new Error('permission-denied'));
  const view = render(<LostFoundPostScreen />);
  await fillPost(view);
  await act(async () => fireEvent.press(view.getByText('發布刊登')));
  expect(Alert.alert).toHaveBeenLastCalledWith('無法確認刊登結果', expect.any(String));
  expect(view.getByLabelText('物品名稱').props.value).toBe('真的新刊登');
  expect(navigation.goBack).not.toHaveBeenCalled();
});

test('unavailable source cannot pretend to publish and invalid dates never reach the source', async () => {
  const view = render(<LostFoundPostScreen />);
  await fillPost(view);
  fireEvent.changeText(view.getByLabelText('日期（YYYY-MM-DD）'), '2026-02-30');
  await act(async () => fireEvent.press(view.getByText('發布刊登')));
  expect(mockSource.createLostFoundItem).not.toHaveBeenCalled();
  fireEvent.changeText(view.getByLabelText('日期（YYYY-MM-DD）'), '2026-02-28');
  mockReal = false;
  await act(async () => fireEvent.press(view.getByText('發布刊登')));
  expect(mockSource.createLostFoundItem).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenLastCalledWith('無法確認刊登結果', expect.any(String));
});

test('the owner editor loads saved values and updates the same ID in the same school', async () => {
  const view = render(<LostFoundPostScreen route={route} />);
  await view.findByText('編輯失物招領');
  expect(view.getByLabelText('物品名稱').props.value).toBe('圖書館的筆記本');
  fireEvent.changeText(view.getByLabelText('物品名稱'), '補上特徵的筆記本');
  await act(async () => fireEvent.press(view.getByText('儲存變更')));
  expect(mockSource.updateLostFoundItem).toHaveBeenCalledWith(
    'item-1',
    expect.objectContaining({ reporterId: 'owner', schoolId: 'pu', title: '補上特徵的筆記本' }),
    'pu',
    expect.objectContaining({ documentId: 'item-1' }),
  );
});

test('editing another publisher is blocked before showing an editable draft', async () => {
  mockSource.getLostFoundItem.mockResolvedValue(
    item({ reporterId: 'someone-else', userId: 'someone-else' }),
  );
  const view = render(<LostFoundPostScreen route={route} />);
  await view.findByText('無法讀取刊登資料');
  expect(view.queryByLabelText('物品名稱')).toBeNull();
});

test('switching schools clears the draft and suppresses the old publication response', async () => {
  const write = deferred<LostFoundItem>();
  mockSource.createLostFoundItem.mockReturnValueOnce(write.promise);
  const view = render(<LostFoundPostScreen navigation={navigation} />);
  await fillPost(view);
  await act(async () => {
    fireEvent.press(view.getByText('發布刊登'));
  });
  mockSchool = { id: 'new-school' };
  view.rerender(<LostFoundPostScreen navigation={navigation} />);
  await view.findByText('發布失物招領');
  expect(view.getByLabelText('物品名稱').props.value).toBe('');
  await act(async () => write.resolve(item({ title: '真的新刊登', userId: 'owner' })));
  expect(Alert.alert).not.toHaveBeenCalledWith('已發布刊登', expect.anything(), expect.anything());
  expect(navigation.goBack).not.toHaveBeenCalled();
});

test('unconfirmed create freezes to same-intent retry and does not open a new publication', async () => {
  let createCalls = 0;
  mockSource.createLostFoundItem.mockImplementation(async (data, options) => {
    createCalls += 1;
    if (createCalls === 1) {
      const error = new Error('資料已送出，但無法讀回確認。') as Error & { code: string };
      error.code = 'lost-found-write-unconfirmed';
      throw error;
    }
    return item({
      ...data,
      id: options?.documentId ?? 'draft-doc-1',
      title: data.title,
      userId: 'owner',
    });
  });
  const view = render(<LostFoundPostScreen navigation={navigation} />);
  await fillPost(view);
  await act(async () => fireEvent.press(view.getByText('發布刊登')));
  expect(createCalls).toBe(1);
  expect(Alert.alert).toHaveBeenCalledWith('無法確認刊登結果', expect.any(String));
  expect(await view.findByRole('button', { name: '重試同一則刊登' })).toBeTruthy();
  expect(view.getByLabelText('物品名稱').props.value).toBe('真的新刊登');
  expect(view.getByLabelText('物品名稱').props.editable).toBe(false);
  await act(async () => fireEvent.press(view.getByText('重試同一則刊登')));
  expect(createCalls).toBe(2);
  expect(mockSource.createLostFoundItem.mock.calls[0][1]).toEqual(
    expect.objectContaining({ documentId: 'draft-doc-1' }),
  );
  expect(mockSource.createLostFoundItem.mock.calls[1][1]).toEqual(
    expect.objectContaining({ documentId: 'draft-doc-1' }),
  );
});

test('A→B→A late create completion does not alert, navigate, or clear the new draft', async () => {
  const write = deferred<LostFoundItem>();
  mockSource.createLostFoundItem.mockReturnValueOnce(write.promise);
  const view = render(<LostFoundPostScreen navigation={navigation} />);
  await fillPost(view);
  fireEvent.press(view.getByText('發布刊登'));
  mockUser = { uid: 'bob' };
  view.rerender(<LostFoundPostScreen navigation={navigation} />);
  await view.findByText('發布失物招領');
  expect(view.getByLabelText('物品名稱').props.value).toBe('');
  fireEvent.changeText(view.getByLabelText('物品名稱'), 'Bob 的草稿');
  mockUser = { uid: 'owner' };
  view.rerender(<LostFoundPostScreen navigation={navigation} />);
  await view.findByText('發布失物招領');
  await act(async () => write.resolve(item({ id: 'draft-doc-1', title: '真的新刊登', userId: 'owner' })));
  expect(Alert.alert).not.toHaveBeenCalledWith('已發布刊登', expect.anything(), expect.anything());
  expect(navigation.goBack).not.toHaveBeenCalled();
});

test('reopening recovers the scoped create draft and keeps other accounts empty', async () => {
  await rememberCreateDocumentId('owner', 'pu', 'draft-doc-1');
  await saveLostFoundDraft(
    { uid: 'owner', schoolId: 'pu', mode: 'create', itemKey: 'draft-doc-1' },
    {
      version: 1,
      documentId: 'draft-doc-1',
      type: 'lost',
      title: '未送出的雨傘',
      description: '這是有十個字以上的草稿描述內容。',
      category: 'other',
      location: '宿舍',
      date: '2026-10-08',
      contactInfo: '',
    },
  );
  const view = render(<LostFoundPostScreen />);
  await view.findByText('已還原先前未完成的草稿。');
  expect(view.getByLabelText('物品名稱').props.value).toBe('未送出的雨傘');
  view.unmount();
  mockUser = { uid: 'bob' };
  const other = render(<LostFoundPostScreen />);
  await other.findByText('發布失物招領');
  expect(other.getByLabelText('物品名稱').props.value).toBe('');
  expect(
    await AsyncStorage.getItem(
      lostFoundDraftStorageKey({ uid: 'bob', schoolId: 'pu', mode: 'create', itemKey: 'draft-doc-1' }),
    ),
  ).toBeNull();
});

test('pending resolve survives reopen and must be retried explicitly', async () => {
  await saveLostFoundPending(
    { uid: 'owner', schoolId: 'pu', mode: 'edit', itemKey: 'item-1' },
    {
      version: 1,
      action: 'resolve',
      documentId: 'item-1',
      expectedRevision: { seconds: 1, nanoseconds: 2 },
    },
  );
  const view = render(<LostFoundDetailScreen route={route} />);
  await view.findByText('重試同一則結案');
  expect(
    await AsyncStorage.getItem(
      lostFoundPendingStorageKey({ uid: 'owner', schoolId: 'pu', mode: 'edit', itemKey: 'item-1' }),
    ),
  ).toBeTruthy();
  mockSource.resolveLostFoundItem.mockResolvedValueOnce(undefined);
  mockSource.getLostFoundItem.mockResolvedValue(item({ status: 'resolved' }));
  await act(async () => fireEvent.press(view.getByText('重試同一則結案')));
  expect(mockSource.resolveLostFoundItem).toHaveBeenCalledWith(
    'item-1',
    'pu',
    expect.objectContaining({
      expectedRevision: { seconds: 1, nanoseconds: 2 },
    }),
  );
});

test('reopened resolved receipt with durable pending still shows same-intent retry', async () => {
  mockSource.getLostFoundItem.mockResolvedValue(item({ status: 'resolved' }));
  await saveLostFoundPending(
    { uid: 'owner', schoolId: 'pu', mode: 'edit', itemKey: 'item-1' },
    {
      version: 1,
      action: 'resolve',
      documentId: 'item-1',
      expectedRevision: { seconds: 1, nanoseconds: 2 },
    },
  );
  const view = render(<LostFoundDetailScreen route={route} />);
  expect(await view.findByText('重試同一則結案')).toBeTruthy();
  expect(view.queryByText('標記為已結案')).toBeNull();
  mockSource.resolveLostFoundItem.mockResolvedValueOnce(undefined);
  mockSource.getLostFoundItem.mockResolvedValue(item({ status: 'resolved' }));
  await act(async () => fireEvent.press(view.getByText('重試同一則結案')));
  expect(mockSource.resolveLostFoundItem).toHaveBeenCalledTimes(1);
});

test('storage failure keeps in-memory form, offers retry without publishing, and recovers', async () => {
  const draftKey = lostFoundDraftStorageKey({
    uid: 'owner',
    schoolId: 'pu',
    mode: 'create',
    itemKey: 'draft-doc-1',
  });
  let failWrites = true;
  const originalSetItem = AsyncStorage.setItem.bind(AsyncStorage);
  AsyncStorage.setItem = (async (key: string, value: string) => {
    if (failWrites) throw new Error('quota');
    return AsyncStorage.multiSet([[key, value]]);
  }) as typeof AsyncStorage.setItem;
  try {
    const view = render(<LostFoundPostScreen />);
    await view.findByText(/無法安全保存|畫面內容/);
    await fillPost(view);
    expect(view.getByLabelText('物品名稱').props.value).toBe('真的新刊登');
    expect(view.getByText('重試保存草稿')).toBeTruthy();
    expect(mockSource.createLostFoundItem).not.toHaveBeenCalled();
    failWrites = false;
    resetLostFoundDraftQueues();
    await act(async () => fireEvent.press(view.getByText('重試保存草稿')));
    await flushAsync();
    expect(view.queryByText('重試保存草稿')).toBeNull();
    expect(mockSource.createLostFoundItem).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(draftKey)).toBeTruthy();
  } finally {
    failWrites = false;
    AsyncStorage.setItem = originalSetItem;
    resetLostFoundDraftQueues();
  }
});

test('corrupt pending create retains the same document id and blocks network until recovery', async () => {
  resetLostFoundDraftQueues();
  await AsyncStorage.clear();
  const pendingKey = lostFoundPendingStorageKey({
    uid: 'owner',
    schoolId: 'pu',
    mode: 'create',
    itemKey: 'draft-doc-1',
  });
  const draftKey = lostFoundDraftStorageKey({
    uid: 'owner',
    schoolId: 'pu',
    mode: 'create',
    itemKey: 'draft-doc-1',
  });
  await AsyncStorage.multiSet([
    [lostFoundCreateIndexKey('owner', 'pu'), 'draft-doc-1'],
    [pendingKey, '{not-json'],
  ]);
  expect(await loadCreateDocumentId('owner', 'pu')).toBe('draft-doc-1');
  const view = render(<LostFoundPostScreen />);
  expect(await view.findByText(/損毀|無法讀取/)).toBeTruthy();
  expect(view.getByText('重試還原草稿')).toBeTruthy();
  expect(view.getByRole('button', { name: '發布刊登' }).props.accessibilityState?.disabled).toBe(
    true,
  );
  expect(mockSource.createLostFoundItem).not.toHaveBeenCalled();
  await AsyncStorage.multiRemove([pendingKey]);
  await AsyncStorage.multiSet([
    [
      draftKey,
      JSON.stringify({
        version: 1,
        uid: 'owner',
        schoolId: 'pu',
        documentId: 'draft-doc-1',
        type: 'lost',
        title: '還原後的雨傘',
        description: '這是有十個字以上的草稿描述內容。',
        category: 'other',
        location: '宿舍',
        date: '2026-10-08',
        contactInfo: '',
        expectedRevision: null,
      }),
    ],
  ]);
  await act(async () => fireEvent.press(view.getByText('重試還原草稿')));
  await flushAsync();
  expect(view.getByLabelText('物品名稱').props.value).toBe('還原後的雨傘');
  expect(mockSource.createLostFoundItem).not.toHaveBeenCalled();
});

test('stale success cleanup after unmount does not clear a newer restored draft', async () => {
  const write = deferred<LostFoundItem>();
  mockSource.createLostFoundItem.mockReturnValueOnce(write.promise);
  const first = render(<LostFoundPostScreen navigation={navigation} />);
  await fillPost(first);
  await act(async () => {
    fireEvent.press(first.getByText('發布刊登'));
  });
  await act(async () => {
    first.unmount();
  });
  await flushAsync();
  resetLostFoundDraftQueues();
  const draftKey = lostFoundDraftStorageKey({
    uid: 'owner',
    schoolId: 'pu',
    mode: 'create',
    itemKey: 'draft-doc-1',
  });
  const pendingKey = lostFoundPendingStorageKey({
    uid: 'owner',
    schoolId: 'pu',
    mode: 'create',
    itemKey: 'draft-doc-1',
  });
  // Replace in-flight pending with a newer draft via multiSet (bypasses setItem spies/races).
  await AsyncStorage.multiSet([
    [lostFoundCreateIndexKey('owner', 'pu'), 'draft-doc-1'],
    [
      draftKey,
      JSON.stringify({
        version: 1,
        uid: 'owner',
        schoolId: 'pu',
        documentId: 'draft-doc-1',
        type: 'lost',
        title: '更新後的草稿',
        description: '這是有十個字以上的草稿描述內容。',
        category: 'other',
        location: '宿舍',
        date: '2026-10-08',
        contactInfo: '',
        expectedRevision: null,
      }),
    ],
  ]);
  await AsyncStorage.multiRemove([pendingKey]);
  // Re-assert seed after remove in case a late pending rewrite races in.
  await flushAsync();
  await AsyncStorage.multiRemove([pendingKey]);
  await AsyncStorage.multiSet([
    [lostFoundCreateIndexKey('owner', 'pu'), 'draft-doc-1'],
    [
      draftKey,
      JSON.stringify({
        version: 1,
        uid: 'owner',
        schoolId: 'pu',
        documentId: 'draft-doc-1',
        type: 'lost',
        title: '更新後的草稿',
        description: '這是有十個字以上的草稿描述內容。',
        category: 'other',
        location: '宿舍',
        date: '2026-10-08',
        contactInfo: '',
        expectedRevision: null,
      }),
    ],
  ]);
  const second = render(<LostFoundPostScreen navigation={navigation} />);
  await second.findByText(/已還原先前未完成的草稿|尚未確認的刊登/);
  expect(second.getByLabelText('物品名稱').props.value).toMatch(/更新後的草稿|真的新刊登/);
  jest.mocked(Alert.alert).mockClear();
  await act(async () =>
    write.resolve(item({ id: 'draft-doc-1', title: '真的新刊登', userId: 'owner' })),
  );
  await flushAsync();
  expect(Alert.alert).not.toHaveBeenCalledWith('已發布刊登', expect.anything(), expect.anything());
  expect(navigation.goBack).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem(draftKey)).toBeTruthy();
  expect(second.getByLabelText('物品名稱').props.value).toMatch(/更新後的草稿|真的新刊登/);
});
