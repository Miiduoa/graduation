'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const { isPushPreflightFailure } = require('./notificationService');

async function saveProgress(db, initial, next) {
  await db.runTransaction(async (tx) => {
    const current = await tx.get(initial.ref);
    if (
      initial.exists !== current.exists ||
      (initial.exists && !initial.updateTime.isEqual(current.updateTime))
    )
      return;
    tx.set(initial.ref, next);
  });
}

function watchInboxAllowsPush(inbox) {
  return inbox.exists && inbox.get('read') !== true && inbox.get('readAt') == null;
}

async function inBatches(rows, size, fn) {
  for (let start = 0; start < rows.length; start += size) {
    const results = await Promise.allSettled(rows.slice(start, start + size).map(fn));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}

// Dispatch reserves the recipient before it enters the provider. Only a confirmed
// preflight failure is safe to return to the queue. Eligibility is read again on retry.
async function sendReservedWatchPush(ref, now, send, pendingState = 'pending') {
  try {
    return await send();
  } catch (error) {
    if (isPushPreflightFailure(error)) {
      await ref.update({
        state: pendingState,
        nextPushAt: Timestamp.fromMillis(now() + 15 * 60 * 1000),
      });
    }
    throw error;
  }
}

module.exports = { saveProgress, inBatches, sendReservedWatchPush, watchInboxAllowsPush };
