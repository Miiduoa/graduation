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

jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' } }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ selectionReady: true, schoolId: 'pu', school: { id: 'pu', name: '校園' } }),
}));
jest.mock('../firebase', () => ({ isFirebaseMockMode: () => false }));
jest.mock('../services/feed', () => ({ createCampusPost: jest.fn(async () => ({ id: 'new-post' })) }));
jest.mock('../services/boards', () => ({
  listBoards: jest.fn(async () => [{ id: 'general', name: '綜合', defaultAnonymous: true }]),
  CAMPUS_BOARD_TYPE_LABEL: { topic: '主題' },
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
