'use strict';

const { createHash } = require('node:crypto');
const { FieldPath, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { isAccountUnavailable } = require('./accountLifecycle');

const DAY = 24 * 60 * 60 * 1000;
const dateLabel = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23',
});

function dueNotice(doc, now) {
  const path = doc.ref.path.split('/');
  if (!doc.exists || path.length !== 4 || path[0] !== 'schools' || path[2] !== 'libraryLoans') return null;
  const [, schoolId, , loanId] = path;
  const loan = doc.data();
  const uid = loan.userId;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(schoolId) || loanId.length > 128 || loanId === '.' || loanId === '..' ||
      (loan.schoolId != null && loan.schoolId !== schoolId) ||
      typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/') || uid === '.' || uid === '..' ||
      !['borrowed', 'active'].includes(loan.status) || !(loan.dueAt instanceof Timestamp)) return null;
  const dueAt = loan.dueAt.toDate();
  if (dueAt.getTime() <= now || dueAt.getTime() > now + DAY) return null;
  const id = 'library_due_' + createHash('sha256')
    .update(JSON.stringify([uid, schoolId, loanId, dueAt.toISOString()])).digest('hex');
  if (Array.isArray(loan.libraryDueNoticeIds) && loan.libraryDueNoticeIds.includes(id)) return null;
  return { uid, id, schoolId, loanId, dueAt };
}

async function createNotice(db, source, now) {
  return db.runTransaction(async (tx) => {
    const doc = await tx.get(source);
    const notice = dueNotice(doc, now());
    if (!notice) return null;
    const { uid, id, schoolId, loanId, dueAt } = notice;
    const user = db.collection('users').doc(uid);
    const inbox = user.collection('notifications').doc(id);
    const [account, member, settings, existing] = await tx.getAll(
      user, db.doc(`schools/${schoolId}/members/${uid}`),
      user.collection('settings').doc('notifications'), inbox,
    );
    const prefs = settings.data();
    if (!account.exists || isAccountUnavailable(account.data()) || account.get('notificationDeliveryDisabled') === true ||
        !member.exists || member.get('status') !== 'active' ||
        (member.get('schoolId') != null && member.get('schoolId') !== schoolId) ||
        prefs?.libraryDueWatch !== true || (prefs.enabled !== undefined && prefs.enabled !== true)) return null;

    // The marker survives reading or deleting the notice. A renewed due date produces a new ID.
    tx.update(source, { libraryDueNoticeIds: FieldValue.arrayUnion(id) });
    if (existing.exists) return null;
    const savedTitle = doc.get('bookTitle') || doc.get('title');
    const book = typeof savedTitle === 'string' && savedTitle.trim()
      ? `《${savedTitle.trim().slice(0, 120)}》` : '一本借閱中的書';
    tx.create(inbox, {
      type: 'library_due', schoolId, read: false, createdAt: FieldValue.serverTimestamp(),
      title: 'nuni 借閱到期提醒', body: `${book}的還書期限為 ${dateLabel.format(dueAt)}。開啟借閱紀錄查看最新狀態。`,
      data: { type: 'library_due', schoolId, loanId, dueAt: dueAt.toISOString() },
    });
    return uid;
  });
}

async function runLibraryDueWatch({ db, sendPushToUser, now = Date.now, pageSize = 40, maxPages = 8 }) {
  const checkedAt = now();
  const checkpoint = db.doc('_flyRuntime/libraryDueWatch');
  const initial = await checkpoint.get();
  let cursor = initial.get('cursor') || null;
  let created = 0;
  let pushFailures = 0;
  let readFailures = 0;
  // Only the schools tree is authoritative. The users tree contains client-writable loan mirrors.
  const query = db.collectionGroup('libraryLoans')
    .where('dueAt', '>', Timestamp.fromMillis(checkedAt))
    .where('dueAt', '<=', Timestamp.fromMillis(checkedAt + DAY))
    .where(FieldPath.documentId(), '>=', 'schools/!')
    .where(FieldPath.documentId(), '<', 'schools/~')
    .orderBy('dueAt').orderBy(FieldPath.documentId()).limit(pageSize);
  for (let page = 0; page < maxPages; page++) {
    const batch = await (cursor ? query.startAfter(cursor.dueAt, db.doc(cursor.path)) : query).get();
    for (let offset = 0; offset < batch.size; offset += 8) {
      const results = await Promise.allSettled(batch.docs.slice(offset, offset + 8).map(async (doc) => {
        if (!dueNotice(doc, now())) return;
        const uid = await createNotice(db, doc.ref, now);
        if (!uid) return;
        created++;
        // A crash after the transaction leaves a durable inbox entry. A replay must never send
        // a second push. Lock-screen content and tap data carry no personal or school details.
        try {
          const result = await sendPushToUser(uid, {
            title: 'nuni 校園助理', body: '有一則新提醒，開啟通知查看。',
          }, { type: 'inbox' }, 'libraryDueWatch');
          if (result?.failed) pushFailures++;
        } catch {
          pushFailures++;
        }
      }));
      readFailures += results.filter(result => result.status === 'rejected').length;
    }
    // Retry this page while its earliest failed loan can still be due. Successful receipts
    // on the same page make that replay idempotent.
    if (readFailures) break;
    if (batch.size < pageSize) {
      cursor = null;
      break;
    }
    const last = batch.docs[batch.size - 1];
    cursor = { dueAt: last.get('dueAt'), path: last.ref.path };
  }
  if (cursor || initial.get('cursor')) {
    // Concurrent schedules may process the same page. Only its original reader may advance
    // the cursor; a late run cannot overwrite a newer scan position.
    await db.runTransaction(async (tx) => {
      const live = await tx.get(checkpoint);
      if (live.exists !== initial.exists || (live.exists && !live.updateTime.isEqual(initial.updateTime))) return;
      tx.set(checkpoint, { cursor });
    });
  }
  if (readFailures || pushFailures) {
    throw new Error(`Library due watch: ${readFailures} source transactions failed, ${pushFailures} push attempts failed`);
  }
  return { created };
}

module.exports = { runLibraryDueWatch };
