import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { loadShopMenu, loadShopStorefront, saveShopStorefront } from '../services/shopCatalog';
import { useMerchantOrders } from '../hooks/useMerchantOrders';

const mockRefreshProfile = jest.fn(async () => undefined);
let mockAuth: {
  user: { uid: string };
  profile: {
    uid: string;
    role: string;
    merchantAssignments: Array<{ status: string; schoolId: string; cafeteriaId: string; cafeteriaName: string }>;
    merchantAssignmentsError?: string | null;
  };
  profileLoading?: boolean;
  refreshProfile: typeof mockRefreshProfile;
};

jest.mock('../state/auth', () => ({
  useAuth: () => mockAuth,
}));
jest.mock('../hooks/useMerchantOrders', () => ({
  useMerchantOrders: jest.fn(() => ({ loading: false, error: null, orders: [] })),
}));
let mockHubProps: { onAssignmentChange?: (id: string | null) => void; initialCafeteriaId?: string | null } = {};
jest.mock('../screens/MerchantHubScreen', () => ({
  MerchantHubScreen: (props: typeof mockHubProps) => {
    mockHubProps = props;
    return null;
  },
}));
jest.mock('../services/demoSession', () => ({
  shouldBlockForNoLogin: () => false,
  isDemoUid: () => false,
}));
jest.mock('../services/shopCatalog', () => ({
  createShopPost: jest.fn(),
  deleteShopMenuItem: jest.fn(),
  loadShopHours: jest.fn(async () => ({})),
  loadShopMenu: jest.fn(async () => []),
  loadShopStorefront: jest.fn(async () => ({
    openingHours: '11:00–14:00',
    intro: '',
    location: '學生餐廳',
    websiteUrl: '',
    orderingUrl: '',
    merchantMode: 'info_only',
  })),
  saveShopHours: jest.fn(),
  saveShopMenuItem: jest.fn(),
  saveShopStorefront: jest.fn(async () => ({ stored: 'cloud' })),
}));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import ShopDockScreen from '../screens/ShopDockScreen';

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = {
    user: { uid: 'shop-a' },
    profile: {
      uid: 'shop-a',
      role: 'vendor',
      merchantAssignments: [
        { status: 'active', schoolId: 'pu', cafeteriaId: 'cafe', cafeteriaName: '校園餐廳' },
      ],
    },
    refreshProfile: mockRefreshProfile,
  };
  jest.mocked(saveShopStorefront).mockResolvedValue({ stored: 'cloud' });
});

test('a failed assignment read offers retry without showing an unassigned state or stale shop', () => {
  mockAuth.profile.merchantAssignmentsError = '目前無法確認門市指派，請重新載入。';
  const view = render(<ShopDockScreen />);
  expect(view.getByText('目前無法確認門市指派，請重新載入。')).toBeTruthy();
  expect(view.queryByText('這個帳號尚未獲指派門市')).toBeNull();
  expect(view.queryByText('營業')).toBeNull();
  expect(useMerchantOrders).toHaveBeenLastCalledWith({ assignment: null, isDemo: false });
  fireEvent.press(view.getByText('重新載入門市指派'));
  expect(mockRefreshProfile).toHaveBeenCalledTimes(1);
});

test('a verified unassigned account explains school-admin provisioning', () => {
  mockAuth.profile.merchantAssignments = [];
  const view = render(<ShopDockScreen />);
  expect(view.getByText('這個帳號尚未獲指派門市')).toBeTruthy();
  expect(view.getByText('店員請向所屬單位確認已核發的工作帳號，並由校方管理員指派門市。進駐申請人請使用原申請的 Google 帳號。')).toBeTruthy();
  expect(view.queryByText('重新載入門市指派')).toBeNull();
  expect(useMerchantOrders).toHaveBeenLastCalledWith({ assignment: null, isDemo: false });
});

test.each(['loading', 'changed-account'])(
  '%s hides previously loaded merchant assignments while authority is checked',
  (state) => {
    if (state === 'loading') mockAuth.profileLoading = true;
    else mockAuth.user = { uid: 'shop-b' };
    const view = render(<ShopDockScreen />);
    expect(view.getByText('正在確認門市指派…')).toBeTruthy();
    expect(view.queryByText('這個帳號尚未獲指派門市')).toBeNull();
    expect(view.queryByText('營業')).toBeNull();
    expect(useMerchantOrders).toHaveBeenLastCalledWith({ assignment: null, isDemo: false });
  },
);

async function openHours() {
  const view = render(<ShopDockScreen />);
  await act(async () => {});
  fireEvent.press(view.getByText('營業'));
  await act(async () => {});
  return view;
}

test('外連與網站網址先去掉前後空白再存，不報錯', async () => {
  const view = await openHours();
  fireEvent.changeText(view.getByPlaceholderText('外連訂餐網址（https，選填）'), '  https://shop.example/order  ');
  fireEvent.press(view.getByTestId('storefront-save'));
  await act(async () => {});
  expect(saveShopStorefront).toHaveBeenCalledWith(
    expect.objectContaining({
      storefront: expect.objectContaining({ orderingUrl: '  https://shop.example/order  ' }),
    }),
  );
  expect(view.getByTestId('storefront-saved')).toHaveTextContent(/門市連結已儲存|門市連結尚未同步/);
  expect(view.queryByText(/貼網址時前後空白會自動去掉/)).toBeNull();
});

test('editing a saved link again hides the earlier save receipt', async () => {
  const view = await openHours();
  fireEvent.changeText(view.getByPlaceholderText('外連訂餐網址（https，選填）'), 'https://shop.example/order');
  fireEvent.press(view.getByTestId('storefront-save'));
  await act(async () => {});
  expect(view.getByTestId('storefront-saved')).toBeTruthy();
  fireEvent.changeText(view.getByPlaceholderText('外連訂餐網址（https，選填）'), 'https://shop.example/new');
  expect(view.queryByTestId('storefront-saved')).toBeNull();
});

test('a failed storefront save is reported as not done', async () => {
  jest.mocked(saveShopStorefront).mockRejectedValueOnce(new Error('權限不足'));
  const view = await openHours();
  fireEvent.press(view.getByTestId('storefront-save'));
  await act(async () => {});
  expect(view.getByText('門市外部連結未完成')).toBeTruthy();
  expect(view.getByText('權限不足')).toBeTruthy();
  expect(view.queryByText('門市連結已儲存')).toBeNull();
});

test('不是 https 的網址不能存，錯誤出現在店家網站欄位下', async () => {
  const view = await openHours();
  fireEvent.changeText(view.getByPlaceholderText('店家網站（https）'), 'http://shop.example');
  fireEvent.press(view.getByTestId('storefront-save'));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(view.getByTestId('website-field')).getByText('請貼 https:// 開頭的網址')).toBeTruthy();
  expect(within(view.getByTestId('ordering-field')).queryByText('請貼 https:// 開頭的網址')).toBeNull();
});

test('帶帳密的網址不能存，錯誤出現在外連欄位下', async () => {
  const view = await openHours();
  fireEvent.changeText(
    view.getByPlaceholderText('外連訂餐網址（https，選填）'),
    'https://user:pass@shop.example/order',
  );
  fireEvent.press(view.getByTestId('storefront-save'));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(view.getByTestId('ordering-field')).getByText('網址裡不能有帳號或密碼')).toBeTruthy();
  expect(within(view.getByTestId('website-field')).queryByText('網址裡不能有帳號或密碼')).toBeNull();
});

test('javascript、帳號網址和 data 都不能存，錯誤在店家網站欄位下', async () => {
  const view = await openHours();
  fireEvent.changeText(view.getByPlaceholderText('店家網站（https）'), 'javascript:alert(1)');
  fireEvent.press(view.getByTestId('storefront-save'));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(view.getByTestId('website-field')).getByText('請貼 https:// 開頭的網址')).toBeTruthy();
  fireEvent.changeText(view.getByPlaceholderText('店家網站（https）'), 'https://a@evil.com');
  fireEvent.press(view.getByTestId('storefront-save'));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(view.getByTestId('website-field')).getByText('網址裡不能有帳號或密碼')).toBeTruthy();
  fireEvent.changeText(view.getByPlaceholderText('店家網站（https）'), 'data:text/html,hi');
  fireEvent.press(view.getByTestId('storefront-save'));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(view.getByTestId('website-field')).getByText('請貼 https:// 開頭的網址')).toBeTruthy();
});

test('太長的網址不能存，錯誤出現在店家網站欄位下', async () => {
  const view = await openHours();
  fireEvent.changeText(
    view.getByPlaceholderText('店家網站（https）'),
    `https://shop.example/${'a'.repeat(2048)}`,
  );
  fireEvent.press(view.getByTestId('storefront-save'));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(
    within(view.getByTestId('website-field')).getByText('網址太長，請改用店家網站首頁或訂餐頁的網址'),
  ).toBeTruthy();
});

test('大寫 HTTPS 可以存，NUL 的錯誤在該欄位下', async () => {
  const view = await openHours();
  fireEvent.changeText(view.getByPlaceholderText('店家網站（https）'), 'HTTPS://shop.example');
  fireEvent.press(view.getByTestId('storefront-save'));
  await act(async () => {});
  expect(saveShopStorefront).toHaveBeenCalled();
  expect(within(view.getByTestId('website-field')).queryByText('請貼 https:// 開頭的網址')).toBeNull();
  jest.mocked(saveShopStorefront).mockClear();
  fireEvent.changeText(view.getByPlaceholderText('店家網站（https）'), 'https://shop.example/\u0000');
  fireEvent.press(view.getByTestId('storefront-save'));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(
    within(view.getByTestId('website-field')).getByText('請貼 https:// 開頭的網址'),
  ).toBeTruthy();
});

test('menu and hours edit the store being worked, not the first assignment', async () => {
  mockAuth.profile.merchantAssignments = [
    { status: 'active', schoolId: 'pu', cafeteriaId: 'cafe-a', cafeteriaName: '第一餐廳' },
    { status: 'active', schoolId: 'pu', cafeteriaId: 'cafe-b', cafeteriaName: '第二餐廳' },
  ];
  const view = render(<ShopDockScreen />);
  // 在「待接單」切到第二家店。
  act(() => mockHubProps.onAssignmentChange?.('cafe-b'));
  await act(async () => {
    fireEvent.press(view.getByText('菜單'));
  });
  expect(loadShopMenu).toHaveBeenLastCalledWith('pu', 'cafe-b');
  expect(view.getByText('目前門市：第二餐廳（在「待接單」切換門市）')).toBeTruthy();
  await act(async () => {
    fireEvent.press(view.getByText('營業'));
  });
  expect(loadShopStorefront).toHaveBeenLastCalledWith('pu', 'cafe-b');
  // 回到訂單分頁時沿用同一家店，不跳回第一家。
  await act(async () => {
    fireEvent.press(view.getByText(/^待接單/));
  });
  expect(mockHubProps.initialCafeteriaId).toBe('cafe-b');
});
