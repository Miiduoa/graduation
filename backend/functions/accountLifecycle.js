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

// This admission check blocks new calls. Handlers with in-flight writes still need
// to read the account marker inside their transaction to serialize with deletion.
function createAccountGuardedOnCall({ onCall, getDb }) {
  return (options, handler) => {
    const { allowClosingAccount = false, preflight, ...firebaseOptions } = options;
    return onCall(firebaseOptions, async (request, ...args) => {
      // Authentication and input limits can reject a request without reading the account.
      if (preflight) await preflight(request, ...args);
      if (request.auth) await assertTronClassSchoolSession(getDb(), {
        ...request.auth.token, uid: request.auth.uid,
      });
      if (!allowClosingAccount) await assertAccountAvailable(getDb(), request.auth?.uid);
      return handler(request, ...args);
    });
  };
}

module.exports = { isAccountUnavailable, assertAccountAvailable, createAccountGuardedOnCall };
