import React from 'react';
import * as Native from 'react-native';
import { act, cleanup, fireEvent, render } from '@testing-library/react-native';
import { HeaderDrawerHost, headerDrawer } from '../components/HeaderDrawer';
import { accountRows } from '../screens/meRowModel';
import { HeaderAvatarButton } from '../components/HeaderAvatarButton';
import {
  rootNavigate,
  rootNavigateCampusCommunity,
  rootNavigateMeScreen,
  rootNavigateNested,
  rootNavigateNested2,
} from '../app/rootNavigation';

const mockSignOut = jest.fn();
let mockAuth = {
  user: { uid: 'student-one', email: 'student@example.test' },
  profile: {
    role: 'student',
    schoolId: 'pu',
    displayName: '測試同學',
    postLoginRoles: ['student'],
  },
  signOut: mockSignOut,
};
let mockReduceMotion = false;
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/notifications', () => ({
  useNotifications: () => ({ unreadCount: 3 }),
  useOptionalNotifications: () => ({ unreadCount: 3 }),
}));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReduceMotion }));
const mockRoleFlags = {
  isStudent: true,
  isTeacher: false,
  isStaff: false,
  isDepartmentHead: false,
  isAdmin: false,
};
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({
    displayName: '學生',
    badgeColor: '#333333',
    can: () => true,
    ...mockRoleFlags,
  }),
}));
jest.mock('../app/rootNavigation', () => ({
  rootNavigate: jest.fn(),
  rootNavigateNested: jest.fn(),
  rootNavigateNested2: jest.fn(),
  rootNavigateMeScreen: jest.fn(),
  rootNavigateCampusCommunity: jest.fn(),
}));
jest.mock('../ui/AppActionIcon', () => ({ AppActionIcon: () => null }));
jest.mock('../ui/BrandFluxImageHeader', () => ({
  BrandFluxImageHeader: ({ children }: { children: React.ReactNode }) => children,
}));

type Transition = {
  complete: (finished?: boolean) => void;
  stop: jest.Mock;
};
let transitions: Transition[];
let dimensions: { width: number; height: number; scale: number; fontScale: number };

beforeEach(() => {
  jest.clearAllMocks();
  headerDrawer.close();
  mockReduceMotion = false;
  Object.assign(mockRoleFlags, {
    isStudent: true,
    isTeacher: false,
    isStaff: false,
    isDepartmentHead: false,
    isAdmin: false,
  });
  mockAuth = {
    user: { uid: 'student-one', email: 'student@example.test' },
    profile: {
      role: 'student',
      schoolId: 'pu',
      displayName: '測試同學',
      postLoginRoles: ['student'],
    },
    signOut: mockSignOut,
  };
  dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockImplementation(() => dimensions);
  transitions = [];
  jest.spyOn(Native.Animated, 'parallel').mockImplementation(() => {
    let callback: ((result: { finished: boolean }) => void) | undefined;
    const transition: Transition = {
      complete: (finished = true) => callback?.({ finished }),
      stop: jest.fn(() => callback?.({ finished: false })),
    };
    transitions.push(transition);
    return {
      start: (complete) => {
        callback = complete;
      },
      stop: transition.stop,
      reset: jest.fn(),
    };
  });
});

afterEach(() => {
  cleanup();
  headerDrawer.close();
  jest.restoreAllMocks();
});

function openDrawer() {
  const view = render(<HeaderDrawerHost />);
  act(() => headerDrawer.open());
  return view;
}

function latestTransition() {
  return transitions[transitions.length - 1];
}

function expectNoNavigation() {
  for (const navigate of [
    rootNavigate,
    rootNavigateNested,
    rootNavigateNested2,
    rootNavigateMeScreen,
    rootNavigateCampusCommunity,
  ]) {
    expect(navigate).not.toHaveBeenCalled();
  }
}

test('waits for the close animation, then performs only the first selected destination once', () => {
  const view = openDrawer();
  const modal = view.getByTestId('header-drawer-modal');
  expect(modal.props.accessibilityViewIsModal).toBe(true);
  expect(typeof modal.props.onAccessibilityEscape).toBe('function');
  const panel = view.getByTestId('header-drawer-panel');
  expect(panel).toBeTruthy();
  expect(panel.props.collapsable).toBe(false);
  expect(panel.props.accessible).toBe(false);
  expect(panel.props.style).toEqual(expect.objectContaining({ flex: 1, flexDirection: 'row' }));
  const sheet = view.getByTestId('header-drawer-sheet');
  expect(sheet.props.collapsable).toBe(false);
  expect(sheet.props.style).toEqual(expect.objectContaining({ flex: 1 }));
  const identity = view.getByTestId('header-drawer-identity');
  expect(identity.props.accessible).toBe(true);
  expect(identity.props.accessibilityLabel).toBe('測試同學');
  expect(view.getByLabelText('測試同學')).toBe(identity);
  const personalSection = view.getByTestId('drawer-section-個人');
  expect(personalSection.props.accessible).toBe(true);
  expect(personalSection.props.accessibilityLabel).toBe('個人');
  expect(view.getByLabelText('個人')).toBe(personalSection);
  const profile = view.getByRole('button', { name: '個人資料' });
  const timetable = view.getByRole('button', { name: '我的課表' });
  act(() => {
    fireEvent.press(profile);
    fireEvent.press(timetable);
  });
  expect(profile).toBeDisabled();
  expect(timetable).toBeDisabled();
  for (const button of view.getAllByRole('button')) {
    if (button.props.accessibilityLabel === '關閉抽屜') continue;
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibilityState({ disabled: true });
  }
  expect(headerDrawer.isOpen()).toBe(true);
  expectNoNavigation();
  const exit = latestTransition();
  act(() => exit.complete());
  expect(headerDrawer.isOpen()).toBe(false);
  expect(rootNavigateMeScreen).toHaveBeenCalledTimes(1);
  expect(rootNavigateMeScreen).toHaveBeenCalledWith('ProfileEdit', undefined);
  expect(rootNavigateNested).not.toHaveBeenCalled();
  act(() => exit.complete());
  expect(rootNavigateMeScreen).toHaveBeenCalledTimes(1);
});

test.each([
  ['通知中心，3 則未讀通知', rootNavigateNested2, ['我的', '訊息', 'Notifications']],
  ['我的課表', rootNavigateNested, ['學習', 'PersonalTimetable']],
  ['找人', rootNavigateNested2, ['我的', '訊息', 'FriendSearch']],
  ['訊息', rootNavigateNested, ['我的', '訊息']],
  ['校園社群 · 動態／看板／即時／學伴', rootNavigateCampusCommunity, []],
] as const)('keeps the exact destination for %s after closing', (label, navigate, args) => {
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: label }));
  expectNoNavigation();
  act(() => latestTransition().complete());
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith(...args);
  expect(headerDrawer.isOpen()).toBe(false);
});

test('an explicit open cancels the old selection even while the drawer is still visible', () => {
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: '個人資料' }));
  const staleExit = latestTransition();
  act(() => headerDrawer.open());
  expect(staleExit.stop).toHaveBeenCalledTimes(1);
  act(() => staleExit.complete());
  expectNoNavigation();
  expect(headerDrawer.isOpen()).toBe(true);
  expect(view.getByRole('button', { name: '我的課表' })).toBeEnabled();
  fireEvent.press(view.getByRole('button', { name: '我的課表' }));
  act(() => latestTransition().complete());
  expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalTimetable');
});

test('an external close cancels pending navigation immediately, including before the next render', () => {
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: '使用設定' }));
  const staleExit = latestTransition();
  act(() => {
    headerDrawer.close();
    staleExit.complete();
  });
  expectNoNavigation();
  expect(headerDrawer.isOpen()).toBe(false);
});

test('system back dismisses the drawer and cancels a previously selected destination', () => {
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: '使用設定' }));
  fireEvent(view.UNSAFE_getByType(Native.Modal), 'requestClose');
  act(() => latestTransition().complete());
  expectNoNavigation();
  expect(headerDrawer.isOpen()).toBe(false);
});

test('unmount stops the animation and makes late completion inert', () => {
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: '使用設定' }));
  const staleExit = latestTransition();
  view.unmount();
  expect(staleExit.stop).toHaveBeenCalledTimes(1);
  act(() => staleExit.complete());
  expectNoNavigation();
});

test('account or permission scope changes close the drawer and discard the old selection', () => {
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: '使用設定' }));
  const staleExit = latestTransition();
  mockAuth = { ...mockAuth, user: { ...mockAuth.user, uid: 'student-two' } };
  view.rerender(<HeaderDrawerHost />);
  act(() => staleExit.complete());
  expectNoNavigation();
  expect(headerDrawer.isOpen()).toBe(false);
  act(() => headerDrawer.open());
  mockAuth = { ...mockAuth, profile: { ...mockAuth.profile, role: 'teacher' } };
  view.rerender(<HeaderDrawerHost />);
  expect(headerDrawer.isOpen()).toBe(false);
});

test('reduced motion opens and closes without scheduling a spatial animation or delayed navigation', () => {
  mockReduceMotion = true;
  const view = openDrawer();
  expect(transitions).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '使用設定' }));
  expect(transitions).toHaveLength(0);
  expect(headerDrawer.isOpen()).toBe(false);
  expect(rootNavigateMeScreen).toHaveBeenCalledTimes(1);
  expect(rootNavigateMeScreen).toHaveBeenCalledWith('Settings', undefined);
});

test('enabling reduced motion during a close settles the selected action once and stops the old animation', () => {
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: '使用設定' }));
  const staleExit = latestTransition();
  mockReduceMotion = true;
  view.rerender(<HeaderDrawerHost />);
  expect(staleExit.stop).toHaveBeenCalledTimes(1);
  expect(rootNavigateMeScreen).toHaveBeenCalledTimes(1);
  expect(headerDrawer.isOpen()).toBe(false);
  act(() => staleExit.complete());
  expect(rootNavigateMeScreen).toHaveBeenCalledTimes(1);
});

test('rotation and split view resize the drawer and preserve exactly one pending destination', () => {
  const view = openDrawer();
  expect(view.getByTestId('header-drawer-sheet')).toHaveStyle({ width: 331.5 });
  dimensions = { ...dimensions, width: 320, fontScale: 2 };
  view.rerender(<HeaderDrawerHost />);
  expect(view.getByTestId('header-drawer-sheet')).toHaveStyle({ width: 272 });
  fireEvent.press(view.getByRole('button', { name: '使用設定' }));
  const staleExit = latestTransition();
  dimensions = { ...dimensions, width: 844, height: 390 };
  view.rerender(<HeaderDrawerHost />);
  expect(view.getByTestId('header-drawer-sheet')).toHaveStyle({ width: 360 });
  act(() => staleExit.complete());
  expectNoNavigation();
  act(() => latestTransition().complete());
  expect(rootNavigateMeScreen).toHaveBeenCalledTimes(1);
});

test('every entry exposes its full name and the close and avatar controls have useful labels', () => {
  dimensions = { ...dimensions, width: 320, fontScale: 2 };
  const view = openDrawer();
  expect(view.getByRole('button', { name: '編輯個人資料' })).toBeTruthy();
  expect(view.getByRole('button', { name: '關閉抽屜' })).toHaveStyle({
    minWidth: 44,
    minHeight: 44,
  });
  expect(view.getByRole('button', { name: '通知中心，3 則未讀通知' })).toBeTruthy();
  expect(view.getByText('校園社群 · 動態／看板／即時／學伴').props.numberOfLines).toBeUndefined();
  expect(view.getByText('測試同學').props.numberOfLines).toBeUndefined();
  expect(view.getByTestId('header-drawer-identity').props.accessibilityLabel).toBe('測試同學');
  expect(view.queryByText(/Claims|後端／帳號系統/)).toBeNull();
});

test('drawer rows shared with 我的 use the same names and destinations', () => {
  const view = openDrawer();
  for (const row of [
    accountRows.profile,
    accountRows.notificationSettings,
    accountRows.settings,
    accountRows.accessibility,
    accountRows.help,
  ]) {
    expect(view.getAllByRole('button', { name: row.title })).toHaveLength(1);
  }
  expect(view.queryByRole('button', { name: '一般設定' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: accountRows.settings.title }));
  act(() => latestTransition().complete());
  expect(rootNavigateMeScreen).toHaveBeenCalledWith(accountRows.settings.screen, undefined);
});

test('an old sign-out confirmation cannot sign out a different account', async () => {
  const alert = jest.spyOn(Native.Alert, 'alert');
  const view = openDrawer();
  fireEvent.press(view.getByRole('button', { name: '登出' }));
  const confirm = alert.mock.calls[0][2]?.find((button) => button.text === '登出');
  expect(confirm?.onPress).toBeDefined();
  mockAuth = { ...mockAuth, user: { ...mockAuth.user, uid: 'student-two' } };
  view.rerender(<HeaderDrawerHost />);
  await act(async () => {
    await confirm?.onPress?.();
  });
  expect(mockSignOut).not.toHaveBeenCalled();
});

describe('我的工作 follows actual assignments, not a single primary role', () => {
  type Profile = typeof mockAuth.profile & {
    merchantAssignments?: { status: string }[];
  };
  const withProfile = (patch: Partial<Profile>) => {
    mockAuth = { ...mockAuth, profile: { ...mockAuth.profile, ...patch } as Profile };
  };

  test('a plain student sees no work section', () => {
    const view = openDrawer();
    expect(view.queryByText('我的工作')).toBeNull();
    expect(view.queryByText('店家工作台')).toBeNull();
  });

  test('a student with an active store assignment can reach the store workspace', () => {
    withProfile({ merchantAssignments: [{ status: 'active' }] });
    const view = openDrawer();
    expect(view.getByText('我的工作')).toBeTruthy();
    expect(view.getByText('店家工作台')).toBeTruthy();
    expect(view.queryByText('設施與工單')).toBeNull();
  });

  test('an inactive store assignment does not create a work entry', () => {
    withProfile({ merchantAssignments: [{ status: 'revoked' }] });
    const view = openDrawer();
    expect(view.queryByText('店家工作台')).toBeNull();
  });

  test('a vendor is not shown facility staff work even though permissions group it as staff', () => {
    withProfile({ role: 'vendor' });
    mockRoleFlags.isStaff = true;
    const view = openDrawer();
    expect(view.getByText('店家工作台')).toBeTruthy();
    expect(view.queryByText('設施與工單')).toBeNull();
  });

  test('a student who edits announcements for this school can reach school management', () => {
    mockAuth = { ...mockAuth, isEditor: true } as typeof mockAuth;
    const view = openDrawer();
    expect(view.getByText('我的工作')).toBeTruthy();
    expect(view.getByText('校園管理')).toBeTruthy();
    expect(view.queryByText('課程驗證管理')).toBeNull();
  });

  test('a primary admin role without this school membership is not offered school management', () => {
    withProfile({ role: 'admin' });
    mockRoleFlags.isAdmin = true;
    mockRoleFlags.isStudent = false;
    const view = openDrawer();
    expect(view.queryByText('校園管理')).toBeNull();
    // 課程認證看本校 membership 是否為有效管理員，主要角色是 admin 不算。
    expect(view.queryByText('課程驗證管理')).toBeNull();
  });

  test('a school admin of this school reaches course verification with production data', () => {
    // 課程認證改走伺服器端 callable，正式資料下也開放給本校管理員。
    jest.spyOn(require('../firebase'), 'isFirebaseMockMode').mockReturnValue(false);
    mockAuth = { ...mockAuth, isAdmin: true } as typeof mockAuth;
    const view = openDrawer();
    expect(view.getByText('我的工作')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: '課程驗證管理' }));
    act(() => latestTransition().complete());
    expect(rootNavigateMeScreen).toHaveBeenCalledWith('AdminCourseVerify', undefined);
  });

  test('students can open credit planning', () => {
    expect(openDrawer().getByText('學分與畢業規劃')).toBeTruthy();
  });

  test('non-students are not offered credit planning that would block them', () => {
    mockRoleFlags.isStudent = false;
    mockRoleFlags.isTeacher = true;
    expect(openDrawer().queryByText('學分與畢業規劃')).toBeNull();
  });

  // 設施與工單的 callable（updateRepairStatus／updatePrintJobStatus）只放行本校管理員，
  // 或 serviceRoles 有報修／列印的有效成員；入口用同一條件。
  const assignedStaff = (serviceRoles: string[]) =>
    withProfile({
      uid: 'student-one',
      role: 'staff',
      schoolMembershipSchoolId: 'pu',
      serviceRoles,
    } as Partial<Profile>);

  test('a staff primary role without a service role is not offered tickets the server would refuse', () => {
    withProfile({ role: 'staff' });
    mockRoleFlags.isStaff = true;
    mockRoleFlags.isStudent = false;
    const view = openDrawer();
    expect(view.queryByText('設施與工單')).toBeNull();
    expect(view.queryByText('設施與工單（工作首頁）')).toBeNull();
    expect(view.queryByText('我的工作')).toBeNull();
  });

  test.each([['repairs'], ['printing']])(
    'a member assigned %s opens the service ticket screen, not the generic study tab',
    (domain) => {
      assignedStaff([domain]);
      mockRoleFlags.isStaff = true;
      mockRoleFlags.isStudent = false;
      const view = openDrawer();
      expect(view.getByText('我的工作')).toBeTruthy();
      fireEvent.press(view.getByRole('button', { name: '設施與工單' }));
      act(() => latestTransition().complete());
      expect(rootNavigateMeScreen).toHaveBeenCalledWith('ServiceTickets', undefined);
      expect(rootNavigate).not.toHaveBeenCalled();
    },
  );

  test('service roles for other domains do not open tickets', () => {
    assignedStaff(['orders', 'packages', 'health']);
    expect(openDrawer().queryByText('設施與工單')).toBeNull();
  });

  test('a profile that is still loading does not open tickets', () => {
    assignedStaff(['repairs']);
    mockAuth = { ...mockAuth, profileLoading: true } as typeof mockAuth;
    expect(openDrawer().queryByText('設施與工單')).toBeNull();
  });

  test('a profile left over from another account does not open tickets', () => {
    assignedStaff(['repairs']);
    withProfile({ uid: 'someone-else' } as Partial<Profile>);
    expect(openDrawer().queryByText('設施與工單')).toBeNull();
  });

  test('a service role without an active membership in this school is not offered tickets', () => {
    assignedStaff(['repairs']);
    withProfile({ schoolMembershipSchoolId: null } as unknown as Partial<Profile>);
    expect(openDrawer().queryByText('設施與工單')).toBeNull();
  });

  test('a school admin of this school can reach tickets, as the callables allow', () => {
    withProfile({ uid: 'student-one', schoolMembershipSchoolId: 'pu' } as Partial<Profile>);
    mockAuth = { ...mockAuth, isAdmin: true, isEditor: true } as typeof mockAuth;
    const view = openDrawer();
    expect(view.getByText('校園管理')).toBeTruthy();
    expect(view.getByText('設施與工單')).toBeTruthy();
  });

  test('department heads are not promised a review and data screen that does not exist', () => {
    withProfile({ role: 'department_head' });
    mockRoleFlags.isDepartmentHead = true;
    mockRoleFlags.isStudent = false;
    const view = openDrawer();
    expect(view.queryByText('系所審核與數據')).toBeNull();
    expect(view.queryByText('我的工作')).toBeNull();
  });
});

describe('沒有掛上抽屜時（公開殼層）', () => {
  test('打開抽屜不會留下開啟狀態，之後掛上抽屜也不會自己跳出來', () => {
    act(() => headerDrawer.open());
    expect(headerDrawer.isOpen()).toBe(false);
    const view = render(<HeaderDrawerHost />);
    expect(headerDrawer.isOpen()).toBe(false);
    expect(view.queryByText('我的工作')).toBeNull();
  });

  test('抽屜卸下時重設為關閉，下次掛上不會帶著舊的開啟狀態', () => {
    const view = openDrawer();
    expect(headerDrawer.isOpen()).toBe(true);
    view.unmount();
    expect(headerDrawer.isOpen()).toBe(false);
  });

  test('學校殼層的頭像按鈕仍然打開抽屜', () => {
    const view = render(
      <Native.View>
        <HeaderDrawerHost />
        <HeaderAvatarButton />
      </Native.View>,
    );
    fireEvent.press(view.getByRole('button', { name: '開啟個人選單' }));
    expect(headerDrawer.isOpen()).toBe(true);
  });
});
