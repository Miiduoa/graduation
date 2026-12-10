'use strict';

const { createHash } = require('node:crypto');
const { HttpsError } = require('firebase-functions/v2/https');
const {
  assertTronClassSchoolSessionGrant,
  hasTronClassSchoolSessionClaims,
  readTronClassSchoolSessionClaims,
} = require('./generated/shared/tronClassSchoolSessionGrant');

async function assertTronClassSchoolSession(db, identity) {
  if (!hasTronClassSchoolSessionClaims(identity)) return;
  try {
    const claims = readTronClassSchoolSessionClaims(identity);
    if (!claims || createHash('sha256').update(claims.tronClassOwnerKey).digest('hex') !== claims.tronClassGrantId)
      throw new Error('Invalid school identity');
    await assertTronClassSchoolSessionGrant(identity, async (path) => {
      const snapshot = await db.doc(path).get();
      return snapshot.exists ? snapshot.data() : undefined;
    });
  } catch {
    throw new HttpsError('unauthenticated', '學校身分需要重新驗證。', {
      reason: 'school-session',
    });
  }
}

module.exports = { assertTronClassSchoolSession, hasTronClassSchoolSessionClaims };
