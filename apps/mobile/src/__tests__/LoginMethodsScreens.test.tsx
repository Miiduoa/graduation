import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { GOOGLE_SIGN_IN_ERROR, GoogleSignInScreen } from '../screens/GoogleSignInScreen';
import { LoginMethodsScreen } from '../screens/LoginMethodsScreen';
import { getGoogleCredentialCapability } from '../services/nuniGoogle';

type Platform = {
  session: { platformAccountId: string } | null;
  loading: boolean;
  error: string;
  pendingLogout: boolean;
  signIn: jest.Mock;
};

let mockPlatform: Platform;
let mockUser: { uid: string } | null = null;
let mockProfile: { studentId?: string } | null = null;

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockPlatform }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUser, profile: mockProfile }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: 'pu', name: '靜宜大學', shortName: '靜宜' } }),
}));
jest.mock('../services/nuniGoogle', () => ({
  getGoogleCredentialCapability: jest.fn(() => ({ available: true })),
}));
jest.mock('../ui/haptics', () => ({
  ...jest.requireActual('../ui/haptics'),
  useHaptics: () => ({ success: jest.fn(), selection: jest.fn(), commit: jest.fn() }),
}));

beforeEach(() => {
  mockPlatform = { session: null, loading: false, error: '', pendingLogout: false, signIn: jest.fn() };
  mockUser = null;
  mockProfile = null;
  jest.mocked(getGoogleCredentialCapability).mockReturnValue({ available: true });
});

describe('GoogleSignInScreen (M73)', () => {
  test('signs in through the account picker and only continues after the session readback', async () => {
    const navigate = jest.fn();
    mockPlatform.signIn.mockResolvedValueOnce('signed-in');
    const view = render(<GoogleSignInScreen navigation={{ navigate }} />);
    expect(view.getByRole('header', { name: '使用 Google 登入' })).toBeTruthy();
    // The app cannot know a "current" Google account, so no shortcut is offered.
    expect(view.queryByText('使用目前的帳號')).toBeNull();
    expect(view.queryByText('繼續登入 nuni')).toBeNull();
    await act(async () => fireEvent.press(view.getByRole('button', { name: '選擇 Google 帳號' })));
    expect(mockPlatform.signIn).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('NuniWorkspace');
  });

  test('a cancelled picker stays on the screen without an error', async () => {
    const navigate = jest.fn();
    mockPlatform.signIn.mockResolvedValueOnce('cancelled');
    const view = render(<GoogleSignInScreen navigation={{ navigate }} />);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '選擇 Google 帳號' })));
    expect(navigate).not.toHaveBeenCalled();
    expect(view.queryByRole('alert')).toBeNull();
  });

  test('a failure shows the inline error and the school-account fallback replaces the route', async () => {
    const replace = jest.fn();
    mockPlatform.signIn.mockRejectedValueOnce(new Error('FAILED'));
    const view = render(<GoogleSignInScreen navigation={{ replace }} />);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '選擇 Google 帳號' })));
    expect(view.getByRole('alert')).toHaveTextContent(GOOGLE_SIGN_IN_ERROR);
    fireEvent.press(view.getByRole('button', { name: '改用學校帳號' }));
    expect(replace).toHaveBeenCalledWith('SSOLogin');
  });

  test('an unsupported build shows the not-enabled state without a sign-in button', () => {
    jest.mocked(getGoogleCredentialCapability).mockReturnValue({
      available: false,
      reason: 'native-module-unavailable',
    });
    const view = render(<GoogleSignInScreen navigation={{}} />);
    expect(view.getByText('這個版本無法使用 Google 登入')).toBeTruthy();
    expect(view.queryByRole('button', { name: '選擇 Google 帳號' })).toBeNull();
    expect(view.getByRole('button', { name: '改用學校帳號' })).toBeTruthy();
  });
});

describe('LoginMethodsScreen (M65)', () => {
  test('a signed-in school account shows its masked id and Google as not linked', () => {
    mockUser = { uid: 'u1' };
    mockProfile = { studentId: '411012345' };
    const navigate = jest.fn();
    const view = render(<LoginMethodsScreen navigation={{ navigate }} />);
    expect(view.getByRole('header', { name: '登入方式' })).toBeTruthy();
    expect(view.getByLabelText('學校：靜宜大學')).toBeTruthy();
    expect(view.getByLabelText('帳號：•••• 2345')).toBeTruthy();
    expect(view.queryByText('411012345')).toBeNull();
    expect(view.getByText('主要登入方式')).toBeTruthy();
    expect(view.getByLabelText('連結狀態：尚未連結')).toBeTruthy();
    expect(view.queryByText(/選擇 Google 帳號後/)).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '選擇 Google 帳號' }));
    expect(navigate).toHaveBeenCalledWith('GoogleSignIn');
    fireEvent.press(view.getByRole('button', { name: '重新確認學校帳號' }));
    expect(navigate).toHaveBeenCalledWith('SSOLogin');
  });

  test('without a school session the card offers linking and never shows sample data', () => {
    mockPlatform.session = { platformAccountId: 'pa-1' };
    const view = render(<LoginMethodsScreen navigation={{}} />);
    expect(view.getByLabelText('學校帳號：尚未連結')).toBeTruthy();
    expect(view.getByRole('button', { name: '連結學校帳號' })).toBeTruthy();
    expect(view.getByLabelText('連結狀態：已連結')).toBeTruthy();
    expect(view.queryByRole('button', { name: '選擇 Google 帳號' })).toBeNull();
    expect(view.queryByText(/1234|顧同學/)).toBeNull();
  });

  test('an unconfirmed platform state reads 待確認, never 已連結', () => {
    mockPlatform.session = { platformAccountId: 'pa-1' };
    mockPlatform.error = '無法確認登入狀態';
    const view = render(<LoginMethodsScreen navigation={{}} />);
    expect(view.getByLabelText('連結狀態：待確認')).toBeTruthy();
    expect(view.queryByLabelText('連結狀態：已連結')).toBeNull();
  });
});
