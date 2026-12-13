import React from 'react';
import { Dimensions } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { CampusHubScreen } from '../screens/CampusHubScreen';
import { safeNavigate } from '../utils/safeNavigate';

let mockSchool = { id: 'pu', name: '靜宜大學' };
const mockSetSelection = jest.fn();
let mockPaymentsEnabled = false;
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: mockSchool, setSelection: mockSetSelection }),
}));
jest.mock('../services/release', () => ({ isFeatureEnabled: () => mockPaymentsEnabled }));
jest.mock('../services/schoolDirectory', () => ({
  fetchSchoolDirectory: jest.fn(async () => [
    { id: 'pu', code: 'PU', name: '靜宜大學' },
    { id: 'nthu', code: 'NTHU', name: '國立清華大學' },
  ]),
}));
jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').theme }));
jest.mock('../components/HeaderAvatarButton', () => ({ HeaderAvatarButton: () => null }));
jest.mock('../components/OpenOrderCard', () => ({ OpenOrderCard: () => null }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockSchool = { id: 'pu', name: '靜宜大學' };
  mockPaymentsEnabled = false;
});

test('行事曆入口先說明校園事件，並保留個人行程與課表的去向', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '行事曆');
  const entry = view.getByRole('button', { name: '校園行事曆' });
  expect(entry.props.accessibilityHint).toContain('校園活動與作業截止');
  expect(view.queryByText('校園活動與作業截止')).toBeNull();
  expect(view.queryByText('課程與自己的安排')).toBeNull();
  fireEvent.press(entry);
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'SmartCalendarScreen', undefined, {
    fallbackMessage: '「校園行事曆」目前無法開啟。',
  });
});

test.each(['個人行程', '課表', '行事曆'])('搜尋 %s 仍找得到分流入口', (keyword) => {
  const view = render(<CampusHubScreen />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), keyword);
  expect(view.getByText('校園行事曆')).toBeTruthy();
});

test.each(['住宿', '宿舍', '入住'])(
  'campus home reaches current school information when looking for %s',
  (keyword) => {
    const navigation = { navigate: jest.fn() };
    const view = render(<CampusHubScreen navigation={navigation} />);
    fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), keyword);
    fireEvent.press(view.getByText('學校資訊'));
    expect(safeNavigate).toHaveBeenCalledWith(navigation, 'SchoolInfo', undefined, {
      fallbackMessage: '「學校資訊」目前無法開啟。',
    });
  },
);

test.each(['職涯', '實習', '工讀', '就業', '工作', '徵才', '履歷', '求職'])(
  '搜尋 %s 直接開啟職涯服務，不再只到學校資訊',
  (keyword) => {
    const navigation = { navigate: jest.fn() };
    const view = render(<CampusHubScreen navigation={navigation} />);
    fireEvent.changeText(view.getByLabelText('搜尋校園服務'), keyword);
    expect(view.queryByText('學校資訊')).toBeNull();
    const career = view.getByRole('button', { name: '職涯與實習' });
    expect(career.props.accessibilityHint).toContain('找實習、工讀與校方職涯資訊');
    fireEvent.press(career);
    expect(safeNavigate).toHaveBeenCalledWith(navigation, 'Career', undefined, {
      fallbackMessage: '「職涯與實習」目前無法開啟。',
    });
  },
);

test('Taichung-specific transport entry is only available in its original PU context', () => {
  const view = render(<CampusHubScreen />);
  fireEvent.press(view.getByRole('button', { name: /^展開出行與設施/ }));
  expect(view.getByText('台中交通')).toBeTruthy();
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<CampusHubScreen />);
  fireEvent.press(view.getByRole('button', { name: /^展開出行與設施/ }));
  expect(view.queryByText('台中交通')).toBeNull();
  expect(view.getByText('國立清華大學')).toBeTruthy();
  expect(view.getByText('圖書館')).toBeTruthy();
});

test('closed modules stay out of the directory while official information has clear entries', () => {
  const view = render(<CampusHubScreen />);
  fireEvent.press(view.getByRole('button', { name: /^展開餐飲與住宿/ }));
  fireEvent.press(view.getByRole('button', { name: /^展開校園資源/ }));
  expect(view.getByText('宿舍')).toBeTruthy();
  expect(view.getByText('職涯與實習')).toBeTruthy();
  expect(view.getByText('社團')).toBeTruthy();
  expect(view.queryByText('校園錢包')).toBeNull();
  expect(view.queryByText('報修')).toBeNull();
  expect(view.queryByText('住宿資訊')).toBeNull();
  expect(view.queryByText('職涯資訊')).toBeNull();
  expect(view.getByText('學校資訊')).toBeTruthy();
});

test('frequent services open their actual routes without duplicate map entries', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  expect(view.getAllByText('地圖')).toHaveLength(1);
  fireEvent.press(view.getByTestId('e2e-campus-open-map'));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'MapV2', undefined, expect.any(Object));
  fireEvent.press(view.getByRole('button', { name: /^展開校園資源/ }));
  fireEvent.press(view.getByText('學校資訊'));
  expect(safeNavigate).toHaveBeenLastCalledWith(
    navigation,
    'SchoolInfo',
    undefined,
    expect.any(Object),
  );
});

test('常用捷徑隨字級改用單欄，兩種版面都保留朗讀名稱與導覽', () => {
  const previous = { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
  const resize = (width: number, fontScale: number) => {
    const window = { ...previous.window, width, fontScale };
    act(() => Dimensions.set({ window, screen: window }));
  };
  try {
    resize(390, 1);
    const navigation = { navigate: jest.fn() };
    const view = render(<CampusHubScreen navigation={navigation} />);
    const map = view.getByRole('button', { name: '地圖' });
    expect(map.props.accessibilityHint).toBe('找大樓與教室');
    expect(view.queryByText('找大樓與教室')).toBeNull();

    resize(320, 2);
    expect(view.queryByText('找大樓與教室')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '地圖' }));
    expect(safeNavigate).toHaveBeenCalledWith(navigation, 'MapV2', undefined, expect.any(Object));
  } finally {
    act(() => Dimensions.set(previous));
  }
});

test.each(['社團', '入社', '幹部', '社課'])(
  '搜尋 %s 直接進社團目錄，沒有重複的活動替代捷徑',
  (keyword) => {
    const navigation = { navigate: jest.fn() };
    const view = render(<CampusHubScreen navigation={navigation} />);
    fireEvent.changeText(view.getByLabelText('搜尋校園服務'), keyword);
    fireEvent.press(view.getByRole('button', { name: '社團' }));
    expect(safeNavigate).toHaveBeenCalledWith(navigation, 'Clubs', undefined, {
      fallbackMessage: '「社團」目前無法開啟。',
    });
    expect(view.queryByRole('button', { name: '依需求前往社團' })).toBeNull();
  },
);

test('lost-found uses the Google platform entry while its screen retains the explicit legacy source', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  fireEvent.press(view.getByRole('button', { name: /^展開校園資源/ }));
  const lostFound = view.getByRole('button', { name: '失物招領' });
  expect(lostFound.props.accessibilityHint).toBe('需登入 Google 帳號');
  expect(view.queryByText('需登入 Google 帳號')).toBeNull();
  fireEvent.press(lostFound);
  expect(safeNavigate).toHaveBeenCalledWith(
    navigation,
    'PlatformLostFound',
    undefined,
    expect.any(Object),
  );
});

test('the compact school control opens the picker directly from campus services', async () => {
  const view = render(<CampusHubScreen />);
  fireEvent.press(view.getByRole('button', { name: '目前瀏覽靜宜大學，選擇其他學校' }));
  fireEvent.press(await view.findByRole('button', { name: '選擇國立清華大學' }));
  expect(mockSetSelection).toHaveBeenCalledWith(
    expect.objectContaining({ schoolId: 'nthu', code: 'NTHU' }),
  );
});

test('clearing an empty search restores the complete service directory', () => {
  const view = render(<CampusHubScreen />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '不存在的服務');
  expect(view.getByText('找不到相關服務')).toBeTruthy();
  expect(view.queryByText('地圖')).toBeNull();
  fireEvent.press(view.getByText('查看所有服務'));
  expect(view.getByText('地圖')).toBeTruthy();
});

test('changing school resets the search and regional service matches', () => {
  const view = render(<CampusHubScreen />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '高鐵');
  expect(view.getByText('台中交通')).toBeTruthy();
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<CampusHubScreen />);
  expect(view.getByPlaceholderText('搜尋地點或服務').props.value).toBe('');
  expect(view.queryByText('台中交通')).toBeNull();
  expect(view.getByText('地圖')).toBeTruthy();
});

test('the wallet is offered only when payments are available', () => {
  mockPaymentsEnabled = true;
  const view = render(<CampusHubScreen />);
  fireEvent.press(view.getByRole('button', { name: /^展開餐飲與住宿/ }));
  expect(view.getByText('校園錢包')).toBeTruthy();
});

test('another school does not expose Providence-specific library search keywords', () => {
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  const view = render(<CampusHubScreen />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '蓋夏');
  expect(view.queryByText('圖書館')).toBeNull();
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '圖書館');
  expect(view.getByText('圖書館')).toBeTruthy();
});

test('dormitory opens its own workspace and repair search finds it directly', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '報修');
  expect(view.getByText('宿舍')).toBeTruthy();
  fireEvent.press(view.getByText('宿舍'));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'Dormitory', undefined, {
    fallbackMessage: '「宿舍」目前無法開啟。',
  });
});

test('natural-language directions offer the actual map rather than a dead-end empty search', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '圖書館怎麼走');
  fireEvent.press(view.getByLabelText('依需求前往校園地圖'));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'MapV2', undefined, {
    fallbackMessage: '目前無法開啟對應服務，請稍後重試。',
  });
});

test('when the ordinary service list matches, it does not duplicate the same destination', () => {
  const view = render(<CampusHubScreen />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), '宿舍');
  expect(view.getAllByText('宿舍')).toHaveLength(1);
  expect(view.queryByLabelText('依需求前往宿舍')).toBeNull();
});

test.each([
  ['找人', '找人', 'FriendSearch'],
  ['共同空堂', '找人', 'FriendSearch'],
  ['我的訂單', '我的訂單', 'StudentOrders'],
  ['取餐　訂單', '我的訂單', 'StudentOrders'],
])('搜尋「%s」可直接開啟目錄上的服務', (query, title, route) => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  expect(view.queryByText(title)).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), query);
  fireEvent.press(view.getByText(title));
  expect(safeNavigate).toHaveBeenCalledWith(navigation, route, undefined, expect.any(Object));
});

test('站內點餐的訂單和 App 校園餐廳的訂單有各自的入口', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '訂單紀錄');
  fireEvent.press(view.getByText('站內點餐'));
  expect(safeNavigate).toHaveBeenCalledWith(
    navigation,
    'NuniWorkspace',
    { tab: 'food' },
    expect.any(Object),
  );
  fireEvent.press(view.getByText('我的訂單'));
  expect(safeNavigate).toHaveBeenLastCalledWith(
    navigation,
    'StudentOrders',
    undefined,
    expect.any(Object),
  );
});

test('全部校園服務先顯示常用任務，交流與課務仍能經搜尋直達', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  expect(view.queryByText('校園社群')).toBeNull();
  expect(view.queryByText('找人')).toBeNull();
  expect(view.queryByText('校園行事曆')).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '社群');
  expect(view.getByText('交流與課務')).toBeTruthy();
  fireEvent.press(view.getByText('校園社群'));
  expect(safeNavigate).toHaveBeenCalledWith(
    navigation,
    'CampusSocialScreen',
    undefined,
    expect.any(Object),
  );
});

test('更多校園服務可展開或搜尋，清空搜尋不改變原本的展開狀態', () => {
  const view = render(<CampusHubScreen />);
  expect(view.queryByText('列印')).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '列印');
  expect(view.getByText('列印')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '清除搜尋' }));
  expect(view.queryByText('列印')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: /^展開校園資源/ }));
  expect(view.getByText('列印')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '公車');
  fireEvent.press(view.getByRole('button', { name: '清除搜尋' }));
  expect(view.getByText('列印')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: /^收合校園資源/ }));
  expect(view.queryByText('列印')).toBeNull();
});

test('搜尋與展開都不能啟用未開放的支付服務', () => {
  const view = render(<CampusHubScreen />);
  fireEvent.press(view.getByRole('button', { name: /^展開餐飲與住宿/ }));
  expect(view.queryByText('校園錢包')).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '支付');
  expect(view.queryByText('校園錢包')).toBeNull();
});


test('只先顯示常用服務，分類按需展開；搜尋仍會找到收合項目且不改變原展開狀態', () => {
  const view = render(<CampusHubScreen />);
  for (const title of ['地圖', '餐廳', '公車', '圖書館']) expect(view.getByText(title)).toBeTruthy();
  expect(view.queryByText('校園活動')).toBeNull();
  expect(view.queryByText('宿舍')).toBeNull();
  const toggle = view.getByRole('button', { name: /^展開校園資源/ });
  expect(toggle.props.accessibilityState.expanded).toBe(false);
  fireEvent.press(toggle);
  expect(view.getByText('校園活動')).toBeTruthy();
  expect(view.getByRole('button', { name: /^收合校園資源/ }).props.accessibilityState.expanded).toBe(true);
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '報修');
  expect(view.getByText('宿舍')).toBeTruthy();
  expect(view.queryByRole('button', { name: /^展開餐飲與住宿/ })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '清除搜尋' }));
  expect(view.queryByText('宿舍')).toBeNull();
  expect(view.getByText('校園活動')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: /^收合校園資源/ }));
  expect(view.queryByText('校園活動')).toBeNull();
});

test('換校會清除原分類展開，避免沿用另一校的服務狀態', () => {
  const view = render(<CampusHubScreen />);
  fireEvent.press(view.getByRole('button', { name: /^展開餐飲與住宿/ }));
  expect(view.getByText('宿舍')).toBeTruthy();
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<CampusHubScreen />);
  expect(view.queryByText('宿舍')).toBeNull();
  expect(view.getByRole('button', { name: /^展開餐飲與住宿/ }).props.accessibilityState.expanded).toBe(false);
});

test('失物搜尋與自然語句捷徑使用同一平台入口，不重複顯示舊校務目的地', () => {
  const navigation = { navigate: jest.fn() };
  const view = render(<CampusHubScreen navigation={navigation} />);
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '失物招領');
  expect(view.getAllByText('失物招領')).toHaveLength(1);
  expect(view.queryByLabelText('依需求前往失物招領')).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋校園服務'), '我找不到我的東西');
  const shortcut = view.getByLabelText('依需求前往失物招領');
  expect(shortcut.props.accessibilityHint).toBe('需登入 Google 帳號');
  fireEvent.press(shortcut);
  expect(safeNavigate).toHaveBeenCalledWith(navigation, 'PlatformLostFound', undefined, expect.any(Object));
});


test('an Explore search opens matching directory entries and clears when the school changes', () => {
  const route = { params: { query: '輪椅', schoolId: 'pu' } };
  const view = render(<CampusHubScreen route={route} />);
  expect(view.getByLabelText('搜尋校園服務').props.value).toBe('輪椅');
  expect(view.getByText('無障礙設施')).toBeTruthy();
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  view.rerender(<CampusHubScreen route={route} />);
  expect(view.getByLabelText('搜尋校園服務').props.value).toBe('');
});

test('the directory is named for what it lists and offers a way back when opened from 探索', () => {
  const root = render(<CampusHubScreen navigation={{ navigate: jest.fn(), canGoBack: () => false }} />);
  expect(root.getByRole('header', { name: '搜尋校園服務' })).toBeTruthy();
  expect(root.queryByRole('header', { name: '全部校園服務' })).toBeNull();
  expect(root.queryByRole('button', { name: '返回校園' })).toBeNull();
  // Categories no longer announce or show a standing item count.
  expect(root.queryByRole('button', { name: /共 \d+ 項服務/ })).toBeNull();
  root.unmount();
  const goBack = jest.fn();
  const pushed = render(
    <CampusHubScreen navigation={{ navigate: jest.fn(), canGoBack: () => true, goBack }} />,
  );
  fireEvent.press(pushed.getByRole('button', { name: '返回校園' }));
  expect(goBack).toHaveBeenCalledTimes(1);
});

test.each(['午餐', '訂餐', '學餐'])('搜尋 %s 找得到餐廳與點餐入口', (keyword) => {
  const view = render(<CampusHubScreen />);
  fireEvent.changeText(view.getByPlaceholderText('搜尋地點或服務'), keyword);
  expect(view.getByText('餐廳')).toBeTruthy();
});
