import React, { useMemo } from 'react';
import { Text, View } from 'react-native';
import { render } from '@testing-library/react-native';
import { NavigationContainer, type LinkingOptions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Linking from 'expo-linking';
import { createLaunchLink, LaunchLinkProvider, useLaunchInitialURL } from '../app/launchLink';
import { publicLinkingForHandoff } from '../app/preAuthLinking';

jest.mock('expo-linking', () => ({
  createURL: () => 'campus://',
  getInitialURL: jest.fn(async () => null),
  addEventListener: () => ({ remove: () => undefined }),
}));

type Routes = { Home: undefined; Detail: undefined };
const Stack = createNativeStackNavigator<Routes>();

function Home() {
  return <Text>首頁</Text>;
}
function Detail() {
  return <Text>連結頁</Text>;
}

/** 模擬 App 的公開入口或學校分頁：每次掛載都是新的 NavigationContainer。 */
function Navigation({ provisional }: { provisional: boolean }) {
  const readLaunchURL = useLaunchInitialURL(provisional);
  const linking = useMemo<LinkingOptions<Routes>>(
    () => ({
      prefixes: ['campus://'],
      config: { screens: { Home: '', Detail: 'detail' } },
      getInitialURL: readLaunchURL,
      subscribe: () => () => undefined,
    }),
    [readLaunchURL],
  );
  return (
    <NavigationContainer linking={linking}>
      <Stack.Navigator>
        <Stack.Screen name="Home" component={Home} />
        <Stack.Screen name="Detail" component={Detail} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

function App({ shell, provisional = false }: { shell: string; provisional?: boolean }) {
  return (
    <View>
      <LaunchLinkProvider>
        <Navigation key={shell} provisional={provisional} />
      </LaunchLinkProvider>
    </View>
  );
}

beforeEach(() => {
  jest.mocked(Linking.getInitialURL).mockReset().mockResolvedValue('campus://detail');
});

test('the launch link opens once and a remounted navigator does not replay it', async () => {
  const view = render(<App shell="school:pu" />);
  await view.findByText('連結頁');

  // 換學校、重新讀取帳號資料等都會重新掛載學校導覽。
  view.rerender(<App shell="school:pu:again" />);
  await view.findByText('首頁');
  expect(view.queryByText('連結頁')).toBeNull();
  expect(Linking.getInitialURL).toHaveBeenCalledTimes(1);
});

test('a link read by the transitional public shell during account restore still reaches the school shell once', async () => {
  const view = render(<App shell="public" provisional />);
  await view.findByText('連結頁');

  view.rerender(<App shell="school" />);
  await view.findByText('連結頁');

  view.rerender(<App shell="school:again" />);
  await view.findByText('首頁');
  expect(view.queryByText('連結頁')).toBeNull();
});

test('once the public shell is the settled destination, later navigators do not replay the link', async () => {
  const view = render(<App shell="public" provisional />);
  await view.findByText('連結頁');
  // 帳號狀態確定為訪客，公開入口仍在畫面上：這次連結算已處理。
  view.rerender(<App shell="public" provisional={false} />);
  await view.findByText('連結頁');

  // 之後登入學校帳號或登出回到公開入口，都不再打開同一個連結。
  view.rerender(<App shell="school" />);
  await view.findByText('首頁');
  view.rerender(<App shell="public:again" />);
  await view.findByText('首頁');
});

test('launch link reads are shared, failures count as no link, and settling consumes it', async () => {
  const read = jest.fn(async () => 'campus://map');
  const link = createLaunchLink(read);
  await expect(link.initialURL({ provisional: true })).resolves.toBe('campus://map');
  await expect(link.initialURL({ provisional: true })).resolves.toBe('campus://map');
  link.settle();
  await expect(link.initialURL()).resolves.toBeNull();
  expect(read).toHaveBeenCalledTimes(1);

  const failing = createLaunchLink(async () => {
    throw new Error('unavailable');
  });
  await expect(failing.initialURL()).resolves.toBeNull();
  await expect(failing.initialURL()).resolves.toBeNull();
});

test('the public linking reads the launch link through the given reader and still filters private links', async () => {
  const linking = publicLinkingForHandoff(null, async () => 'campus://map');
  await expect(linking.getInitialURL?.()).resolves.toBe('campus://map');
  // 學生證連結由 StudentCardLinkHandler 處理，不交給公開導覽。
  const studentCard = publicLinkingForHandoff(
    null,
    async () => `https://nuni.tw/student-card/verify#${'a'.repeat(32)}`,
  );
  await expect(studentCard.getInitialURL?.()).resolves.toBeNull();
});
