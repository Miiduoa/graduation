const { HttpsError } = require('firebase-functions/v2/https');
const { assertTronClassSchoolSession } = require('./tronClassSchoolSession');

function isAccountUnavailable(data) {
  return !data || data.accountDeletionInProgress === true
    || ['deleted', 'disabled', 'suspended', 'inactive'].includes(data.status);
}

async function assertAccountAvailable(db, uid) {
  if (!uid) return;
  const profile = await db.collection('users').doc(uid).get();
  const data = profile.exists ? profile.data() : {};
  if (isAccountUnavailable(data)) {
    throw new HttpsError('failed-precondition', '帳號正在刪除或已停用。', {
      reason: 'account-deletion',
    });
  }
}

async function isOwnAccountDeletionRetry(db, request) {
  const uid = request.auth?.uid;
  if (!uid || request.data?.expectedUserId !== uid ||
      request.data?.confirmation !== 'DELETE_MY_ACCOUNT') return false;
  const profile = await db.collection('users').doc(uid).get();
  // Only the server can set this marker. A disabled account or a client-supplied
  // flag does not prove that a previously authorized deletion has started.
  return profile.exists && profile.data()?.accountDeletionInProgress === true;
}

// This admission check blocks new calls. Handlers with in-flight writes still need
// to read the account marker inside their transaction to serialize with deletion.
function createAccountGuardedOnCall({ onCall, getDb }) {
  return (options, handler) => {
    const { allowClosingAccount = false, preflight, ...firebaseOptions } = options;
    return onCall(firebaseOptions, async (request, ...args) => {
      // Authentication and input limits can reject a request without reading the account.
      if (preflight) await preflight(request, ...args);
      if (request.auth) {
        const db = getDb();
        try {
          await assertTronClassSchoolSession(db, { ...request.auth.token, uid: request.auth.uid });
        } catch (error) {
          // Deletion closes its school grant before erasing private data. Auth
          // stays present after cleanup failure so this same owner can retry.
          // The deletion handler still enforces its recent-login, balance and
          // ownership checks; no ordinary callable gets this exception.
          if (!allowClosingAccount || error?.code !== 'unauthenticated' ||
              error?.details?.reason !== 'school-session' ||
              !(await isOwnAccountDeletionRetry(db, request))) throw error;
        }
      }
      if (!allowClosingAccount) await assertAccountAvailable(getDb(), request.auth?.uid);
      return handler(request, ...args);
    });
  };
}

module.exports = { isAccountUnavailable, assertAccountAvailable, createAccountGuardedOnCall };
