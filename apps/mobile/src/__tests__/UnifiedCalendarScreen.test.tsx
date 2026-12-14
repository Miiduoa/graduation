import React from 'react';
import { Text, View } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { UnifiedCalendarScreen } from '../screens/UnifiedCalendarScreen';
import { PersonalImportSummary } from '../components/PersonalImportSummary';
import { CalendarScopeSwitch } from '../components/CalendarScopeSwitch';
import type { RootTabParamList } from '../app/rootNavigation';

jest.unmock('@react-navigation/native');
jest.mock('../hooks/useDataSource', () => ({ useDataSource: () => mockSource }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: null, profile: null }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: 'pu', code: 'pu', name: '靜宜大學' } }),
}));
jest.mock('../state/theme', () => ({ useThemeMode: () => 'light' }));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => null }));
jest.mock('../services/personalImports', () => ({ loadPersonalImports: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../services/inboxActions', () => ({ navigateFromInboxTask: jest.fn() }));
jest.mock('../services/tronClassWebUiGate', () => ({ linkingOpenWithPuTronClassGate: jest.fn() }));
jest.mock('../services/ical', () => ({
  pickAndParseICalFile: jest.fn(),
  exportAndShareICalFile: jest.fn(),
  convertAppEventsToICalEvents: jest.fn(() => []),
  convertAssignmentsToICalEvents: jest.fn(() => []),
  generateSubscriptionUrl: jest.fn(() => 'https://example.invalid/calendar.ics'),
}));

const mockSource = { listEvents: jest.fn(async () => []), listGroups: jest.fn(async () => []) };
const Tabs = createBottomTabNavigator();
const Home = createNativeStackNavigator();
const Learn = createNativeStackNavigator();
const LearnHome = () => <Text>課務首頁</Text>;
const CourseDestination = () => <Text>原本的公開查課內容</Text>;
// Destinations carry the same switch as the real pages, so a test can switch back.
const PersonalDestination = () => (
  <View>
    <Text>個人行事曆內容</Text>
    <CalendarScopeSwitch scope="personal" />
  </View>
);
const TimetableDestination = () => (
  <View>
    <Text>我的課表內容</Text>
    <CalendarScopeSwitch scope="timetable" />
  </View>
);
const ImportDestination = () => <Text>匯入行程內容</Text>;

function HomeRoutes() {
  return (
    <Home.Navigator screenOptions={{ headerShown: false, animation: 'none' }}>
      <Home.Screen name="SmartCalendarScreen" component={UnifiedCalendarScreen} />
      <Home.Screen name="PersonalCalendar" component={PersonalDestination} />
      <Home.Screen name="PersonalTimetable" component={TimetableDestination} />
      <Home.Screen name="PersonalImport" component={ImportDestination} />
    </Home.Navigator>
  );
}
function LearnRoutes() {
  return (
    <Learn.Navigator
      initialRouteName="LearnHome"
      screenOptions={{ headerShown: false, animation: 'none' }}
    >
      <Learn.Screen name="LearnHome" component={LearnHome} />
      <Learn.Screen name="CourseCatalog" component={CourseDestination} />
      <Learn.Screen name="PersonalCalendar" component={PersonalDestination} />
      <Learn.Screen name="PersonalTimetable" component={TimetableDestination} />
      <Learn.Screen name="PersonalImport" component={ImportDestination} />
    </Learn.Navigator>
  );
}
function renderCalendar(HomeComponent = HomeRoutes) {
  const ref = createNavigationContainerRef<RootTabParamList>();
  const view = render(
    <NavigationContainer ref={ref}>
      <Tabs.Navigator
        initialRouteName="Today"
        screenOptions={{ headerShown: false, animation: 'none' }}
      >
        <Tabs.Screen name="Today" component={HomeComponent} />
        <Tabs.Screen name="學習" component={LearnRoutes} />
      </Tabs.Navigator>
    </NavigationContainer>,
  );
  return { ...view, ref };
}
function tabRoutes(ref: ReturnType<typeof renderCalendar>['ref'], tab: string) {
  return ref
    .getRootState()
    .routes.find((item) => item.name === tab)
    ?.state?.routes.map((item) => item.name);
}
function currentTab(ref: ReturnType<typeof renderCalendar>['ref']) {
  const state = ref.getRootState();
  return state.routes[state.index].name;
}

beforeEach(() => {
  jest.clearAllMocks();
});
const nextMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 15);
const selectedDayLabel = `${nextMonth.getFullYear()} 年 ${nextMonth.getMonth() + 1} 月 15 日`;
const selectedDayHeading = `${nextMonth.getMonth() + 1}/15 的事件`;

async function pickNextMonthDay(view: ReturnType<typeof renderCalendar>) {
  await view.findByText('這天沒有校園活動或作業截止。');
  fireEvent.press(view.getByRole('button', { name: '下一個月' }));
  fireEvent.press(view.getByRole('button', { name: selectedDayLabel }));
  expect(view.getByText(selectedDayHeading)).toBeTruthy();
}

function expectSameCampusDay(view: ReturnType<typeof renderCalendar>) {
  expect(view.getByRole('button', { name: selectedDayLabel, selected: true })).toBeTruthy();
  expect(view.getByText(selectedDayHeading)).toBeTruthy();
  expect(mockSource.listEvents).toHaveBeenCalledTimes(1);
}

test('頁首的範圍切換與匯入入口都在可捲動內容中，目前範圍為校園', async () => {
  const view = renderCalendar();
  await view.findByText('這天沒有校園活動或作業截止。');
  const scroll = within(view.getByTestId('campus-calendar-scroll'));
  const scopes = scroll.getByTestId('calendar-scope-switch');
  expect(scopes.props).toMatchObject({ accessibilityRole: 'tablist', accessibilityLabel: '行事曆範圍' });
  expect(scroll.getByRole('tab', { name: '校園行事曆', selected: true })).toBeTruthy();
  expect(scroll.getByRole('tab', { name: '個人行事曆' }).props.accessibilityHint).toContain(
    '自己新增或匯入',
  );
  expect(scroll.getByRole('tab', { name: '我的課表' }).props.accessibilityHint).toContain(
    '每週上課時間',
  );
  // An in-place switch: short names, no arrow or 「目前頁面」 suffix that reads as leaving.
  expect(scroll.getByText('校園')).toBeTruthy();
  expect(scroll.getByText('個人')).toBeTruthy();
  expect(scroll.getByText('課表')).toBeTruthy();
  expect(scroll.queryByText(/目前頁面|→/)).toBeNull();
  // The import row names the personal calendar, not a bare 「行事曆」.
  expect(scroll.getByText('個人行事曆')).toBeTruthy();
  expect(scroll.getByRole('button', { name: '開啟個人行事曆' })).toBeTruthy();
  expect(scroll.getByRole('button', { name: '從截圖或檔案匯入行程' })).toBeTruthy();
});

const personalDestinations = [
  ['tab', '個人行事曆', 'PersonalCalendar', '個人行事曆內容'],
  ['tab', '我的課表', 'PersonalTimetable', '我的課表內容'],
  ['button', '開啟個人行事曆', 'PersonalCalendar', '個人行事曆內容'],
  ['button', '從截圖或檔案匯入行程', 'PersonalImport', '匯入行程內容'],
] as const;

test.each(personalDestinations)(
  '點 %s「%s」留在今天分頁開啟，返回後月份與選日不變',
  async (role, label, route, content) => {
    const view = renderCalendar();
    await pickNextMonthDay(view);
    fireEvent.press(view.getByRole(role, { name: label }));
    await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe(route));
    expect(view.getByText(content)).toBeTruthy();
    expect(currentTab(view.ref)).toBe('Today');
    expect(tabRoutes(view.ref, 'Today')).toEqual(['SmartCalendarScreen', route]);
    expect(tabRoutes(view.ref, '學習')).toBeUndefined();
    act(() => view.ref.goBack());
    await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe('SmartCalendarScreen'));
    expectSameCampusDay(view);
  },
);

test('在個人行事曆按「校園」回到原本的校園行事曆，不多推一層', async () => {
  const view = renderCalendar();
  await pickNextMonthDay(view);
  fireEvent.press(view.getByRole('tab', { name: '個人行事曆' }));
  await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe('PersonalCalendar'));
  expect(view.getByRole('tab', { name: '個人行事曆', selected: true })).toBeTruthy();
  fireEvent.press(view.getByRole('tab', { name: '校園行事曆' }));
  await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe('SmartCalendarScreen'));
  expect(tabRoutes(view.ref, 'Today')).toEqual(['SmartCalendarScreen']);
  expectSameCampusDay(view);
});

test('連續切換三個範圍時堆疊最多兩層，返回先回校園再離開行事曆', async () => {
  const view = renderCalendar();
  await pickNextMonthDay(view);
  fireEvent.press(view.getByRole('tab', { name: '個人行事曆' }));
  await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe('PersonalCalendar'));
  fireEvent.press(view.getByRole('tab', { name: '我的課表' }));
  await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe('PersonalTimetable'));
  expect(tabRoutes(view.ref, 'Today')).toEqual(['SmartCalendarScreen', 'PersonalTimetable']);
  fireEvent.press(view.getByRole('tab', { name: '個人行事曆' }));
  await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe('PersonalCalendar'));
  expect(tabRoutes(view.ref, 'Today')).toEqual(['SmartCalendarScreen', 'PersonalCalendar']);
  act(() => view.ref.goBack());
  await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe('SmartCalendarScreen'));
  expectSameCampusDay(view);
});

test('課務分頁的個人行事曆切到校園也留在課務', async () => {
  const LearnWithCampus = createNativeStackNavigator();
  function LearnCalendarRoutes() {
    return (
      <LearnWithCampus.Navigator
        initialRouteName="LearnHome"
        screenOptions={{ headerShown: false, animation: 'none' }}
      >
        <LearnWithCampus.Screen name="LearnHome" component={LearnHome} />
        <LearnWithCampus.Screen name="PersonalCalendar" component={PersonalDestination} />
        <LearnWithCampus.Screen name="PersonalTimetable" component={TimetableDestination} />
        <LearnWithCampus.Screen name="SmartCalendarScreen" component={UnifiedCalendarScreen} />
      </LearnWithCampus.Navigator>
    );
  }
  const ref = createNavigationContainerRef<RootTabParamList>();
  const view = render(
    <NavigationContainer ref={ref}>
      <Tabs.Navigator
        initialRouteName="學習"
        screenOptions={{ headerShown: false, animation: 'none' }}
      >
        <Tabs.Screen name="Today" component={HomeRoutes} />
        <Tabs.Screen name="學習" component={LearnCalendarRoutes} />
      </Tabs.Navigator>
    </NavigationContainer>,
  );
  await waitFor(() => expect(ref.isReady()).toBe(true));
  act(() => ref.navigate('學習', { screen: 'PersonalCalendar' }));
  fireEvent.press(view.getByRole('tab', { name: '校園行事曆' }));
  await waitFor(() => expect(ref.getCurrentRoute()?.name).toBe('SmartCalendarScreen'));
  expect(currentTab(ref)).toBe('學習');
  expect(tabRoutes(ref, '學習')).toEqual(['LearnHome', 'PersonalCalendar', 'SmartCalendarScreen']);
  act(() => ref.goBack());
  expect(ref.getCurrentRoute()?.name).toBe('PersonalCalendar');
  act(() => ref.goBack());
  expect(ref.getCurrentRoute()?.name).toBe('LearnHome');
});

test.each([
  ['開啟個人行事曆', 'PersonalCalendar'],
  ['從截圖或檔案匯入行程', 'PersonalImport'],
])('其他頁面使用匯入摘要的%s時仍保留課務首頁', async (label, route) => {
  const SummaryEntry = () => <PersonalImportSummary kind="events" />;
  const view = renderCalendar(SummaryEntry);
  fireEvent.press(view.getByRole('button', { name: label }));
  await waitFor(() => expect(view.ref.getCurrentRoute()?.name).toBe(route));
  expect(tabRoutes(view.ref, '學習')).toEqual(['LearnHome', route]);
  act(() => view.ref.goBack());
  expect(view.ref.getCurrentRoute()?.name).toBe('LearnHome');
});

test('沒有導覽堆疊時不顯示無法就地開啟的範圍，選日不變', async () => {
  const direct = render(
    <NavigationContainer>
      <UnifiedCalendarScreen />
    </NavigationContainer>,
  );
  await direct.findByText('這天沒有校園活動或作業截止。');
  fireEvent.press(direct.getByRole('button', { name: '下一個月' }));
  fireEvent.press(direct.getByRole('button', { name: selectedDayLabel }));
  expect(direct.queryByTestId('calendar-scope-switch')).toBeNull();
  expect(direct.queryByRole('tab', { name: '個人行事曆' })).toBeNull();
  expect(direct.getByRole('button', { name: selectedDayLabel, selected: true })).toBeTruthy();
});
