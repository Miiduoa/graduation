import { isTransientTokenRefreshError } from '../firebase';

describe('token refresh failures', () => {
  test.each(['auth/network-request-failed', 'auth/too-many-requests', 'auth/internal-error'])(
    '%s is a connection problem, not an expired school login',
    (code) => {
      expect(isTransientTokenRefreshError(code)).toBe(true);
    },
  );

  test.each(['auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-disabled', undefined])(
    '%s still counts toward an expired school login',
    (code) => {
      expect(isTransientTokenRefreshError(code)).toBe(false);
    },
  );
});
