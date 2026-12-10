import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { CampusGoogleLink } from '../screens/tronclass/CampusAccountEntry';
import { requestGoogleCredential } from '../services/nuniGoogle';

const mockRequest = jest.fn();
const mockCurrent = jest.fn(() => true);
jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => ({ request: mockRequest, isSessionCurrent: mockCurrent }),
}));
jest.mock('../services/nuniGoogle', () => ({ requestGoogleCredential: jest.fn() }));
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
