'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { planTronClassSchoolGrantRevocation, isTronClassLoginSchoolId } = require('./tronClassSchoolGrantLifecycle');

const PAGE_SIZE = 200;
const BINDINGS = '_tronClassBindings';
const LOGIN_ATTEMPTS = '_tronClassLoginAttempts';
const OPERATIONS = '_tronClassSubmissionOperations';
const LOCKS = '_tronClassSubmissionLocks';

function ownerHash(ownerKey) {
  if (
    typeof ownerKey !== 'string' || ownerKey.length > 200 ||
    !/^(?:platform:pa_[A-Za-z0-9_-]+|firebase:[^\s/]{1,128})$/.test(ownerKey) ||
    [...ownerKey].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  ) throw new Error('Invalid TronClass owner');
  return createHash('sha256').update(ownerKey).digest('hex');
}

function referenceFromPath(db, path) {
  const split = path.lastIndexOf('/');
  return db.collection(path.slice(0, split)).doc(path.slice(split + 1));
}

// Every new binding/operation write reads this document in its transaction.
// A permanent, credential-free marker closes the race with an already running
// login or upload. Deleting it (including by TTL) would reopen that race.
async function closeBinding(db, ownerKey, timestamp, expectedSchoolUid) {
  const hashedOwner = ownerHash(ownerKey);
  const reference = db.collection(BINDINGS).doc(hashedOwner);
  return db.runTransaction(async (transaction) => {
    const [snapshot] = await transaction.getAll(reference);
    const current = snapshot.data();
    if (snapshot.exists && current?.ownerKey !== ownerKey && current?.ownerHash !== hashedOwner)
      throw new Error('TronClass owner record mismatch');
    const revocation = await planTronClassSchoolGrantRevocation({
      doc: path => referenceFromPath(db, path),
      read: async ref => (await transaction.getAll(ref))[0],
      ownerKey, expectedUid: expectedSchoolUid, revokedAt: timestamp,
    });
    // A school-user cleanup query may have raced with a different identity.
    // Only close this owner if its grant still belongs to the user being deleted.
    if (expectedSchoolUid !== undefined && !revocation.grant) return false;
    if (!(current?.state === 'closed' && current.ownerHash === hashedOwner)) {
      transaction.set(reference, {
        schoolId: isTronClassLoginSchoolId(current?.schoolId) ? current.schoolId : 'pu', state: 'closed', ownerHash: hashedOwner,
        revision: randomBytes(16).toString('hex'), updatedAt: timestamp,
      });
    }
    for (const write of revocation.writes) transaction.set(write.ref, write.data);
    return true;
  });
}

async function drainOwnedRecords(db, collection, ownerKey, visit) {
  // These are top-level exact-owner equality queries, with default single-field
  // indexes. Each page is drained instead of retaining a cursor over deleted data.
  const query = db.collection(collection).where('ownerKey', '==', ownerKey);
  while (true) {
    const page = await query.limit(PAGE_SIZE).get();
    if (page.empty) return;
    for (const document of page.docs) {
      await db.runTransaction(async (transaction) => {
        const [snapshot] = await transaction.getAll(document.ref);
        const current = snapshot.data();
        // A shared submission slot may have been acquired by another owner
        // between the query and this transaction. Never release their slot.
        if (!snapshot.exists || current?.ownerKey !== ownerKey) return;
        visit(transaction, document.ref, current);
      });
    }
  }
}

/**
 * Privileged lifecycle hook only; never expose ownerKey as an unauthenticated
 * request parameter. Firebase account deletion calls this after marking the
 * account closed. The external platform closure worker must invoke this same
 * hook with its independently verified platform account ID.
 * @param {{db: any, ownerKey: string, now?: () => number, expectedSchoolUid?: string}} input
 * @returns {Promise<void>}
 */
async function closeTronClassOwner({ db, ownerKey, now = Date.now, expectedSchoolUid }) {
  ownerHash(ownerKey);
  const timestamp = Number(now());
  if (!Number.isSafeInteger(timestamp) || timestamp < 0)
    throw new Error('Invalid TronClass closure time');
  if (!(await closeBinding(db, ownerKey, timestamp, expectedSchoolUid))) return;

  await drainOwnedRecords(db, LOCKS, ownerKey, (transaction, reference, current) => {
    if (current.state === 'not-sent') {
      // Only the durable pre-dispatch marker proves no submission started.
      transaction.delete(reference);
    } else {
      // A final request may still complete after account closure. Keep only the
      // opaque slot path and a blocking state, without identity, files, text,
      // receipt or a TTL. New owners of the same school account cannot resend.
      transaction.set(reference, { version: 1, state: 'owner-deleted', updatedAt: timestamp });
    }
  });
  await drainOwnedRecords(db, OPERATIONS, ownerKey, (transaction, reference) => {
    transaction.delete(reference);
  });
  await drainOwnedRecords(db, LOGIN_ATTEMPTS, ownerKey, (transaction, reference, current) => {
    if (current.scope === 'account') throw new Error('Invalid TronClass owner quota');
    transaction.delete(reference);
  });
  // Shared school-account login quotas deliberately survive until their short
  // purgeAt. Account deletion must not reset a cross-owner brute-force budget.
  // Keep the revoked grant until cleanup finishes: a school-user deletion retry
  // still needs its uid->owner pointer to find a platform owner's private data.
  const hash = ownerHash(ownerKey);
  await db.runTransaction(async transaction => {
    const grantRef = db.collection('_tronClassSchoolGrants').doc(hash);
    const bindingRef = db.collection(BINDINGS).doc(hash);
    const [grant, binding] = await transaction.getAll(grantRef, bindingRef);
    const current = grant.data();
    const closed = binding.data();
    if (grant.exists && current?.ownerKey === ownerKey && current.state === 'revoked' &&
        (expectedSchoolUid === undefined || current.uid === expectedSchoolUid) &&
        closed?.state === 'closed' && closed.ownerHash === hash) transaction.delete(grantRef);
  });
}

/** Called after the canonical school user has been marked unavailable. */
async function clearTronClassSchoolAccount({ db, uid, scanPages, now = Date.now }) {
  if (typeof uid !== 'string' || !/^[^\s/]{1,128}$/.test(uid) ||
      [...uid].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return;
  await scanPages(db.collection('_tronClassSchoolGrants').where('uid', '==', uid), async document => {
    const candidate = document.data();
    let hash;
    try { hash = ownerHash(candidate?.ownerKey); } catch { return; }
    if (document.id !== hash || candidate.uid !== uid || !isTronClassLoginSchoolId(candidate.schoolId)) return;
    await closeTronClassOwner({ db, ownerKey: candidate.ownerKey, now, expectedSchoolUid: uid });
  });

  // Immutable mappings are no longer personal data we need once all grants for
  // this deleted user have been retired. Never remove another user's mapping.
  const identityRef = db.collection('_tronClassSchoolIdentities').doc(uid);
  await scanPages(db.collection('_tronClassSchoolSubjects').where('uid', '==', uid), async document => {
    await db.runTransaction(async transaction => {
      const [subject, identity] = await transaction.getAll(document.ref, identityRef);
      const source = subject.data();
      const account = identity.data();
      if (!subject.exists || source?.uid !== uid || !isTronClassLoginSchoolId(source.schoolId) ||
          source.sourceKey !== document.id || !/^[a-f0-9]{64}$/.test(document.id)) return;
      if (identity.exists && account?.uid === uid && account.schoolId === source.schoolId && account.sourceKey === document.id)
        transaction.delete(identityRef);
      transaction.delete(document.ref);
    });
  });
  await db.runTransaction(async transaction => {
    const [identity] = await transaction.getAll(identityRef);
    if (identity.exists && identity.data()?.uid === uid && isTronClassLoginSchoolId(identity.data()?.schoolId))
      transaction.delete(identityRef);
  });
}

module.exports = { closeTronClassOwner, clearTronClassSchoolAccount };
