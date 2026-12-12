import React from 'react';
import { Alert, Switch, Text, Pressable } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { PostComposeScreen } from '../screens/social/PostComposeScreen';
import MySocialProfileScreen from '../screens/MySocialProfileScreen';
import { rootNavigationRef, rootNavigateNested } from '../app/rootNavigation';
import { createCampusPost } from '../services/feed';
import { getBoardById, listBoards } from '../services/boards';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { keepPostDraft, postDraftScope } from '@campus/shared/src/campusPostDraft';

jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' } }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ selectionReady: true, schoolId: 'pu', school: { id: 'pu', name: '校園' } }),
}));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => false }));
jest.mock('../services/feed', () => ({ createCampusPost: jest.fn(async () => ({ id: 'new-post' })) }));
jest.mock('../services/boards', () => ({
  listBoards: jest.fn(async () => [{ id: 'general', name: '綜合', defaultAnonymous: true }]),
  getBoardById: jest.fn(async () => null),
  CAMPUS_BOARD_TYPE_LABEL: { topic: '主題' },
}));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfiles: jest.fn(async () => [{ uid: 'alice', displayName: '林同學' }]),
}));
jest.mock('../services/myPosts', () => ({
  loadOwnCampusPosts: jest.fn(async () => ({ items: [], cursor: null, hasMore: false })),
}));
jest.mock('../services/storage', () => ({ storage: { pickImage: jest.fn() } }));
jest.mock('../services/campusMedia', () => ({ uploadCampusMedia: jest.fn() }));
jest.mock('../services/aliasService', () => ({ getOrCreateBoardAlias: jest.fn(async () => '匿名同學') }));
jest.mock('../services/campusEventBus', () => ({ emitPostCreated: jest.fn() }));
jest.mock('../ui/aiFirst', () => ({
  AIDetailScreen: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
test('從舊匿名草稿進入署名板，先確認校園署名，再發布原有文字', async () => {
  jest.mocked(createCampusPost).mockClear();
  const board = { id: 'signed', name: '資管交流', defaultAnonymous: false, requiresSignedPosts: true };
  jest.mocked(listBoards).mockResolvedValueOnce([board]);
  jest.mocked(getBoardById).mockResolvedValueOnce(board);
  await keepPostDraft(AsyncStorage, postDraftScope('alice', 'pu', false), {
    boardId: 'signed', title: '匿名草稿', content: '一起複習', anonymous: true, tagsRaw: '',
  });
  const screen = render(
    <NavigationContainer>
      <Stack.Navigator>
        <Stack.Screen name="PostCompose" component={PostComposeScreen} initialParams={{ boardId: 'signed' }} />
      </Stack.Navigator>
    </NavigationContainer>,
  );
  fireEvent.press(await screen.findByRole('button', { name: /繼續上次草稿/ }));
  expect(await screen.findByText('發表署名：林同學')).toBeTruthy();
  const toggle = screen.UNSAFE_getByType(Switch);
  expect(toggle.props.disabled).toBe(true);
  expect(toggle.props.value).toBe(false);
  fireEvent.press(screen.getByText('改為署名發表'));
  expect(createCampusPost).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('一起複習')).toBeTruthy();
  fireEvent.press(screen.getByText('發表'));
  await waitFor(() => expect(createCampusPost).toHaveBeenCalledWith(expect.objectContaining({
    schoolId: 'pu', boardId: 'signed', anonymous: false, authorUid: 'alice', content: '一起複習',
  })));
});

test('輸入未列出的看板代碼時，確認來源政策後才可改為署名', async () => {
  jest.mocked(createCampusPost).mockClear();
  jest.mocked(getBoardById).mockReset().mockResolvedValue({ id: 'archive', name: '畢業專題', requiresSignedPosts: true });
  const screen = render(
    <NavigationContainer>
      <Stack.Navigator>
        <Stack.Screen name="PostCompose" component={PostComposeScreen} />
      </Stack.Navigator>
    </NavigationContainer>,
  );
  // Boards and the manual board code live in the 「發表到」 sheet.
  fireEvent.press(await screen.findByTestId('compose-board'));
  await screen.findByText('綜合');
  fireEvent.changeText(screen.getByPlaceholderText('看板編號（例：general）'), 'archive');
  fireEvent.press(screen.getByText('返回'));
  fireEvent.changeText(screen.getByPlaceholderText('一句話描述你的貼文'), '畢業專題');
  fireEvent.changeText(screen.getByPlaceholderText('想分享什麼？'), '一起複習');
  fireEvent.press(screen.getByText('發表'));
  await screen.findByRole('button', { name: '改為署名發表' });
  expect(createCampusPost).not.toHaveBeenCalled();
  jest.mocked(getBoardById).mockReset().mockResolvedValue(null);
});

function TodayHome() {
  return (
    <Pressable onPress={() => rootNavigateNested('訊息', 'PostCompose')}>
      <Text>一般發文</Text>
    </Pressable>
  );
}
function Today() {
  return <Stack.Navigator screenOptions={{ animation: 'none' }}>
    <Stack.Screen name="TodayHome" component={TodayHome} />
    <Stack.Screen name="PostCompose" component={PostComposeScreen} />
    <Stack.Screen name="CreatorPostCompose" component={PostComposeScreen} />
  </Stack.Navigator>;
}

function Inbox() {
  return <Text>交流首頁</Text>;
}
function Messages() {
  return (
    <Stack.Navigator screenOptions={{ animation: 'none' }}>
      <Stack.Screen name="Inbox" component={Inbox} />
      <Stack.Screen name="PostCompose" component={PostComposeScreen} />
      <Stack.Screen name="CreatorPostCompose" component={PostComposeScreen} />
    </Stack.Navigator>
  );
}

test('跨分頁從個人頁發文以署名發布，返回一般入口仍保留匿名草稿', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const screen = render(
    <NavigationContainer ref={rootNavigationRef}>
      <Tabs.Navigator screenOptions={{ animation: 'none', headerShown: false }}>
        <Tabs.Screen name="Today" component={Today} />
        <Tabs.Screen name="訊息" component={Messages} />
        <Tabs.Screen name="我的" component={MySocialProfileScreen} />
      </Tabs.Navigator>
    </NavigationContainer>,
  );
  fireEvent.press(screen.getByText('一般發文'));
  await screen.findByLabelText('標題');
  await screen.findByText('選擇看板');
  fireEvent.press(screen.getByTestId('compose-board'));
  fireEvent.press(await screen.findByText('綜合'));
  fireEvent.changeText(screen.getByLabelText('標題'), '原匿名草稿');
  fireEvent.changeText(screen.getByLabelText('內容'), '保留原草稿內文');
  expect(screen.UNSAFE_getByType(Switch).props.value).toBe(true);
  // Removed standing copy stays absent.
  expect(screen.queryByText('一句話描述你的貼文')).toBeNull();
  expect(screen.queryByText('從上方點選看板，或直接輸入看板 ID')).toBeNull();

  act(() => rootNavigationRef.navigate('我的'));
  fireEvent.press(await screen.findByText('發表貼文'));
  await waitFor(() => expect(screen.UNSAFE_getAllByType(Switch)).toHaveLength(2));
  expect(screen.queryByText('這篇將以你的帳號署名發表，並顯示在你的個人作品中。')).toBeNull();
  expect(screen.getAllByLabelText('標題').at(-1)!.props.value).toBe('');
  expect(screen.UNSAFE_getAllByType(Switch).map((node) => node.props.value)).toEqual([true, false]);
  // The signed-identity consequence stays on the switch for screen readers.
  expect(screen.UNSAFE_getAllByType(Switch).at(-1)!.props.accessibilityHint).toBe(
    '以你的帳號署名發表，並顯示在你的個人作品中',
  );
  await screen.findByText('選擇看板');
  fireEvent.press(screen.getAllByTestId('compose-board').at(-1)!);
  fireEvent.press((await screen.findAllByText('綜合')).at(-1)!);
  expect(screen.UNSAFE_getAllByType(Switch).map((node) => node.props.value)).toEqual([true, false]);
  fireEvent.changeText(screen.getAllByLabelText('標題').at(-1)!, '個人作品');
  fireEvent.changeText(screen.getAllByLabelText('內容').at(-1)!, '署名內文');
  fireEvent.press(screen.getAllByTestId('compose-submit').at(-1)!);
  await waitFor(() => expect(createCampusPost).toHaveBeenCalledWith(expect.objectContaining({
    title: '個人作品', anonymous: false, authorUid: 'alice',
  })));
  expect(await screen.findByText('貼文已發布')).toBeTruthy();

  // Pop only the independent creator route: the original compose instance is still mounted.
  act(() => rootNavigationRef.goBack());
  await screen.findByDisplayValue('原匿名草稿');
  expect(screen.getByDisplayValue('保留原草稿內文')).toBeTruthy();
  expect(screen.getByText('綜合')).toBeTruthy();
  expect(screen.UNSAFE_getByType(Switch).props.value).toBe(true);
  jest.restoreAllMocks();
});

test('按返回保留文字草稿、重新進入同看板後可接續及放棄', async () => {
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  function DraftHome({ navigation }: { navigation: { navigate: (name: string) => void } }) {
    return <Pressable onPress={() => navigation.navigate('PostCompose')}><Text>一般發文</Text></Pressable>;
  }
  const screen = render(
    <NavigationContainer ref={rootNavigationRef}>
      <Stack.Navigator screenOptions={{ animation: 'none' }}>
        <Stack.Screen name="DraftHome" component={DraftHome} />
        <Stack.Screen name="PostCompose" component={PostComposeScreen} />
      </Stack.Navigator>
    </NavigationContainer>,
  );
  fireEvent.press(screen.getByText('一般發文'));
  fireEvent.press(await screen.findByTestId('compose-board'));
  fireEvent.press(await screen.findByText('綜合'));
  fireEvent.changeText(screen.getByPlaceholderText('一句話描述你的貼文'), '明天在哪裡集合');
  act(() => rootNavigationRef.goBack());
  // Leaving asks in the 「保留這篇貼文草稿？」 sheet: 繼續編輯 | 離開並保留草稿 | 放棄草稿.
  expect(await screen.findByText('保留這篇貼文草稿？')).toBeTruthy();
  expect(screen.getByText('繼續編輯')).toBeTruthy();
  expect(screen.getByText('放棄草稿')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('離開並保留草稿')); });
  fireEvent.press(await screen.findByText('一般發文'));
  fireEvent.press(await screen.findByRole('button', { name: /繼續上次草稿/ }));
  expect(screen.getByDisplayValue('明天在哪裡集合')).toBeTruthy();
  act(() => rootNavigationRef.goBack());
  await act(async () => { fireEvent.press(await screen.findByText('放棄草稿')); });
  fireEvent.press(await screen.findByText('一般發文'));
  await screen.findByTestId('compose-board');
  expect(screen.queryByText(/繼續上次草稿/)).toBeNull();
  expect(dialog).not.toHaveBeenCalled();
});
