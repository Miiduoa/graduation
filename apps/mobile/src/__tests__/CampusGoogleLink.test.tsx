import React from 'react';
import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { CampusGoogleLink, CampusSessionGoogleLink } from '../screens/tronclass/CampusAccountEntry';
import { NuniError } from '@campus/shared/src/nuni';
import { NuniGoogleError, requestGoogleCredential } from '../services/nuniGoogle';

const mockRequest = jest.fn();
const mockCurrent = jest.fn(() => true);
let mockSession: { platformAccountId: string; context: string; campusLogin: true } | null = null;
jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => ({ session: mockSession, request: mockRequest, isSessionCurrent: mockCurrent }),
}));
jest.mock('../services/nuniGoogle', () => ({ ...jest.requireActual('../services/nuniGoogle'), requestGoogleCredential: jest.fn() }));
jest.mock('../ui/aiFirst', () => {
  const { Text, View, Pressable } = require('react-native');
  return {
    AICard: View, aiTokens: { text: 'black', border: 'black' },
    AIButton: ({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress(): void }) =>
      <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable>,
  };
});

it('links the selected Google credential to the verified account, then re-reads the inventory', async () => {
  const accountId = 'pa_11111111-1111-4111-8111-111111111111';
  const context = 'native-session';
  const nonce = 'a'.repeat(43);
  const clientId = 'fixture.apps.googleusercontent.com';
  const transactionId = 'gl_' + 'b'.repeat(43);
  mockRequest.mockResolvedValueOnce({ platformAccountId: accountId, methods: ['tronclass'], googleLink: 'available' })
    .mockResolvedValueOnce({ transactionId, nonce, clientId, issuer: 'https://accounts.google.com',
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token', expiresInSeconds: 300 })
    .mockResolvedValueOnce({ platformAccountId: accountId, status: 'linked' })
    .mockResolvedValueOnce({ platformAccountId: accountId, methods: ['google', 'tronclass'], googleLink: 'linked' });
  jest.mocked(requestGoogleCredential).mockResolvedValue('fixture-token');
  const view = render(<CampusGoogleLink accountId={accountId} context={context} />);
  fireEvent.press(await view.findByText('選擇 Google 帳號並綁定'));
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(4));
  expect(requestGoogleCredential).toHaveBeenCalledWith(clientId, nonce);
  expect(mockRequest.mock.calls[2]).toEqual(['account-links/google/complete', context, { transactionId, nonce, idToken: 'fixture-token' }]);
  expect(view.queryByRole('button')).toBeNull();
});

it.each([
  ['cancelled', new NuniGoogleError('CANCELLED', 'cancelled')],
  ['conflict', new NuniError(409, 'GOOGLE_LINK_CONFLICT')],
])('keeps the campus session and lets the student choose another Google account after %s', async (kind, failure) => {
  const accountId = 'pa_11111111-1111-4111-8111-111111111111';
  const tx = { transactionId: 'gl_' + 'b'.repeat(43), nonce: 'a'.repeat(43),
    clientId: '123-test.apps.googleusercontent.com', issuer: 'https://accounts.google.com',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token', expiresInSeconds: 300 };
  mockRequest.mockReset()
    .mockResolvedValueOnce({ platformAccountId: accountId, methods: ['tronclass'], googleLink: 'available' })
    .mockResolvedValueOnce(tx);
  if (kind === 'cancelled') {
    jest.mocked(requestGoogleCredential).mockRejectedValueOnce(failure);
    mockRequest.mockResolvedValueOnce({});
  } else {
    jest.mocked(requestGoogleCredential).mockResolvedValueOnce('fixture-token');
    mockRequest.mockRejectedValueOnce(failure);
  }
  const view = render(<CampusGoogleLink accountId={accountId} context="session" />);
  fireEvent.press(await view.findByText('選擇 Google 帳號並綁定'));
  await view.findByText('選擇 Google 帳號並綁定');
  expect(mockRequest).toHaveBeenCalledTimes(3);
  if (kind === 'cancelled') expect(mockRequest).toHaveBeenLastCalledWith(
    'account-links/google/cancel', 'session', { transactionId: tx.transactionId, nonce: tx.nonce },
  );
  if (kind === 'conflict') expect(view.getByRole('alert')).toHaveTextContent(/請選擇另一個/);
});

it('offers the same binding after entering the student shell and hides it on a different campus', async () => {
  mockSession = { campusLogin: true, platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'school-session' };
  mockRequest.mockReset().mockResolvedValue({
    platformAccountId: mockSession.platformAccountId, methods: ['tronclass'], googleLink: 'available',
  });
  const view = render(<CampusSessionGoogleLink schoolId="pu" />);
  expect(await view.findByText('選擇 Google 帳號並綁定')).toBeTruthy();
  view.rerender(<CampusSessionGoogleLink schoolId="nthu" />);
  expect(view.queryByRole('button')).toBeNull();
  expect(mockRequest).toHaveBeenCalledTimes(1);
  mockSession = null;
});


it('rechecks the inventory when returning from linking on a different screen', async () => {
  const accountId = 'pa_11111111-1111-4111-8111-111111111111';
  const listeners = new Map<string, () => void>();
  const navigation = { addListener: (event: string, listener: () => void) => {
    listeners.set(event, listener);
    return () => listeners.delete(event);
  } };
  mockRequest.mockReset()
    .mockResolvedValueOnce({ platformAccountId: accountId, methods: ['tronclass'], googleLink: 'available' })
    .mockResolvedValueOnce({ platformAccountId: accountId, methods: ['tronclass', 'google'], googleLink: 'linked' });
  const view = render(
    <NavigationContext.Provider value={navigation as never}>
      <CampusGoogleLink accountId={accountId} context="same-session" />
    </NavigationContext.Provider>,
  );
  await view.findByText('選擇 Google 帳號並綁定');
  await act(async () => { listeners.get('blur')!(); listeners.get('focus')!(); });
  expect(view.queryByRole('button')).toBeNull();
  expect(mockRequest).toHaveBeenCalledTimes(2);
});
