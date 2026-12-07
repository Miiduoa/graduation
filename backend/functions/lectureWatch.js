'use strict';

const { FieldPath, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { saveProgress, inBatches, sendReservedWatchPush, watchInboxAllowsPush } = require('./lib/watchJobs');
const { lectureRuleSchool } = require('./generated/shared/assistantWatchRules');
const {
  lectureWatchSchoolId,
  lectureOccurrence,
  readLectureWatch,
  lectureFitsAvailability,
} = require('./generated/shared/lectureWatch');
const {
  announcementTopicsDocId,
  matchesAnnouncementTopics,
} = require('./generated/shared/announcementWatch');
const {
  hashEventKey,
  schoolAudienceIncludes,
  schoolAnnouncementAudience,
} = require('./lib/coherenceNotify');

const dateLabel = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});
const timeLabel = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function validId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    !value.includes('/') &&
    value !== '.' &&
    value !== '..'
  );
}

function sourceOf(ref) {
  const path = ref.path.split('/');
  if (
    path.length !== 4 ||
    path[0] !== 'schools' ||
    path[2] !== 'announcements' ||
    !lectureWatchSchoolId(path[1]) ||
    !validId(path[3])
  )
    return null;
  return { schoolId: path[1], announcementId: path[3] };
}

function sourceOccurrence(data, schoolId) {
  return data &&
    typeof data.title === 'string' &&
    data.title.trim() &&
    data.visible !== false &&
    (data.schoolId == null || data.schoolId === schoolId) &&
    schoolAnnouncementAudience(data)
    ? lectureOccurrence(data)
    : null;
}

function occurrenceCollection(db, canonicalSchool) {
  return db.collection('_lectureSources').doc(canonicalSchool).collection('occurrences');
}

// The index is derived exclusively from live server-owned sources, even on out-of-order deliveries.
async function indexLectureAnnouncement(db, ref) {
  const source = sourceOf(ref);
  if (!source) return;
  const index = occurrenceCollection(db, lectureWatchSchoolId(source.schoolId)).doc(
    hashEventKey(ref.path),
  );
  await db.runTransaction(async (tx) => {
    const [doc, existing] = await tx.getAll(ref, index);
    const occurrence = sourceOccurrence(doc.data(), source.schoolId);
    if (!occurrence) {
      if (existing.exists) tx.delete(index);
      return;
    }
    if (
      existing.get('startAt')?.toMillis() === occurrence.startAt &&
      existing.get('endAt')?.toMillis() === occurrence.endAt
    )
      return;
    tx.set(index, {
      ...source,
      startAt: Timestamp.fromMillis(occurrence.startAt),
      endAt: Timestamp.fromMillis(occurrence.endAt),
    });
  });
}

async function backfillSources(db, size) {
  const state = await db.doc('_flyRuntime/lectureSourceBackfill').get();
  if (state.get('done') === true) return;
  const query = db
    .collectionGroup('announcements')
    .orderBy(FieldPath.documentId())
    .startAt(db.doc('schools/!'))
    .endBefore(db.doc('schools/~'))
    .limit(size);
  const previous = state.get('path');
  const page = await (previous ? query.startAfter(db.doc(previous)) : query).get();
  await inBatches(page.docs, 8, (doc) => indexLectureAnnouncement(db, doc.ref));
  await saveProgress(db, state, {
    done: page.size < size,
    path: page.docs.at(-1)?.ref.path ?? null,
  });
}

function watchOwner(ref) {
  const [users, uid, watches, ruleId, ...extra] = ref.path.split('/');
  const school = lectureRuleSchool(ruleId);
  return users === 'users' &&
    validId(uid) &&
    watches === 'lectureWatches' &&
    !extra.length &&
    school
    ? { uid, school }
    : null;
}

function validWatch(watch, school) {
  return watch?.updatedAt instanceof Timestamp && !!readLectureWatch(watch, school);
}

// Re-check membership, topics, dates and exact private availability together on both enqueue and dispatch.
async function evaluate(tx, db, watchRef, source, expected, now, allowSiblings = false) {
  const { uid, school } = watchOwner(watchRef);
  if (
    !source ||
    lectureWatchSchoolId(source.schoolId) !== school ||
    !validId(source.announcementId)
  )
    return null;
  const user = db.collection('users').doc(uid);
  const [watch, profile, member, topicSettings, prefs, announcement] = await tx.getAll(
    watchRef,
    user,
    db.doc('schools/' + source.schoolId + '/members/' + uid),
    user.collection('settings').doc(announcementTopicsDocId(school)),
    user.collection('settings').doc('notifications'),
    db.doc('schools/' + source.schoolId + '/announcements/' + source.announcementId),
  );
  const raw = announcement.data();
  const occurrence = sourceOccurrence(raw, source.schoolId);
  if (
    !occurrence ||
    occurrence.startAt <= now ||
    occurrence.startAt !== expected.startAt ||
    occurrence.endAt !== expected.endAt ||
    !matchesAnnouncementTopics(
      topicSettings.get('topics'),
      raw.title,
      typeof raw.body === 'string' ? raw.body : '',
    ) ||
    raw.createdBy === uid ||
    member.get('status') !== 'active' ||
    !schoolAudienceIncludes(
      source.schoolId,
      String(member.get('role') || '')
        .trim()
        .toLowerCase(),
      profile.data(),
      schoolAnnouncementAudience(raw),
    ) ||
    prefs.get('enabled') === false ||
    prefs.get('announcements') === false
  )
    return null;
  const fits = (doc) =>
    watchOwner(doc.ref)?.school === school &&
    validWatch(doc.data(), school) &&
    lectureFitsAvailability(doc.data(), occurrence.startAt, occurrence.endAt);
  if (!fits(watch)) {
    if (!allowSiblings) return null;
    // The saved rule may have changed while a quiet-hours push was waiting.
    const query = watchRef.parent
      .where('schoolId', '==', school)
      .orderBy(FieldPath.documentId())
      .limit(40);
    let after = null;
    for (;;) {
      const page = await tx.get(after ? query.startAfter(after) : query);
      if (page.docs.some(fits)) break;
      if (page.size < 40) return null;
      after = page.docs.at(-1);
    }
  }
  return { uid, ...occurrence, raw };
}

function receiptRef(db, uid, source) {
  return db
    .collection('users')
    .doc(uid)
    .collection('notifications')
    .doc(hashEventKey('school_announcement__' + source.schoolId + '__' + source.announcementId));
}

async function enqueue(db, watchRef, candidate, now) {
  const { uid } = watchOwner(watchRef);
  const { schoolId, announcementId, startAt, endAt } = candidate.data();
  const source = { schoolId, announcementId };
  const expected = { startAt: startAt.toMillis(), endAt: endAt.toMillis() };
  const identity = hashEventKey(
    JSON.stringify([schoolId, announcementId, expected.startAt, expected.endAt]),
  );
  const ledger = db.collection('users').doc(uid).collection('lectureWatchReceipts').doc(identity);
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ledger)).exists) return false;
    const matched = await evaluate(tx, db, watchRef, source, expected, now());
    if (!matched) return false;
    const inbox = receiptRef(db, uid, source);
    const old = await tx.get(inbox);
    const data = {
      type: 'announcement',
      schoolId,
      announcementId,
      channel: 'announcements',
      assistantWatch: 'free-lecture',
    };
    const when =
      dateLabel.format(expected.startAt) +
      ' ' +
      timeLabel.format(expected.startAt) +
      '–' +
      timeLabel.format(expected.endAt);
    const receipt = {
      title: 'nuni 找到符合你空檔的講座',
      body: matched.raw.title.trim().slice(0, 160) + ' · ' + when + '（台灣時間）',
      type: 'announcement',
      schoolId,
      data,
    };
    const unread = { ...receipt, read: false, createdAt: FieldValue.serverTimestamp() };
    if (old.exists) tx.update(inbox, { ...unread, readAt: FieldValue.delete() });
    else tx.create(inbox, unread);
    tx.create(ledger, {
      ...source,
      ruleId: watchRef.id,
      startAt,
      endAt,
      nextPushAt: Timestamp.fromMillis(now()),
      state: 'pending',
    });
    return true;
  });
}

async function scanWatch(db, watch, now, size) {
  const owner = watchOwner(watch.ref);
  if (!owner || !validWatch(watch.data(), owner.school)) return 0;
  const end = Date.parse(String(watch.get('availability.throughDate')) + 'T23:59:59+08:00');
  if (!Number.isFinite(end) || end <= now()) return 0;
  const collection = occurrenceCollection(db, owner.school);
  const query = collection
    .where('startAt', '>', Timestamp.fromMillis(now()))
    .where('startAt', '<=', Timestamp.fromMillis(end))
    .orderBy('startAt')
    .orderBy(FieldPath.documentId())
    .limit(size);
  const state = await watch.ref.parent.parent
    .collection('lectureWatchProgress')
    .doc(watch.id)
    .get();
  const last = state.get('last');
  const batch = await (last ? query.startAfter(last.at, collection.doc(last.id)) : query).get();
  let created = 0;
  await inBatches(batch.docs, 5, async (candidate) => {
    if (
      lectureFitsAvailability(
        watch.data(),
        candidate.get('startAt').toMillis(),
        candidate.get('endAt').toMillis(),
      ) &&
      (await enqueue(db, watch.ref, candidate, now))
    )
      created++;
  });
  const tail = batch.docs.at(-1);
  if (batch.size === size || last)
    await saveProgress(db, state, {
      last: batch.size === size ? { at: tail.get('startAt'), id: tail.id } : null,
    });
  return created;
}

async function dispatch(db, delivery, sendPushToUser, now) {
  const uid = delivery.ref.parent.parent.id;
  const data = await db.runTransaction(async (tx) => {
    const live = await tx.get(delivery.ref);
    const raw = live.data();
    if (!raw || raw.state !== 'pending' || !raw.nextPushAt || raw.nextPushAt.toMillis() > now())
      return null;
    const source = { schoolId: raw.schoolId, announcementId: raw.announcementId };
    const watch = db
      .collection('users')
      .doc(uid)
      .collection('lectureWatches')
      .doc(raw.ruleId || lectureWatchSchoolId(raw.schoolId));
    const expected = { startAt: raw.startAt.toMillis(), endAt: raw.endAt.toMillis() };
    const match = await evaluate(tx, db, watch, source, expected, now(), true);
    const inbox = await tx.get(receiptRef(db, uid, source));
    // A provider request cannot be safely retried after an unknown outcome. Reserve it first.
    const ready = !!match && watchInboxAllowsPush(inbox);
    tx.update(delivery.ref, {
      state: ready ? 'attempted' : 'cancelled',
      nextPushAt: FieldValue.delete(),
    });
    return ready ? { type: 'announcement', channel: 'announcements', ...source } : null;
  });
  if (!data) return;
  const result = await sendReservedWatchPush(delivery.ref, now, () =>
    sendPushToUser(
      uid,
      { title: 'nuni 校園助理', body: '有一則新提醒，點選查看校園公告。' },
      data,
      'announcements',
    ),
  );
  if (result?.reason === 'quiet_hours') {
    // No provider was contacted. Defer within the remaining occurrence window and revalidate again.
    await delivery.ref.update({
      state: 'pending',
      nextPushAt: Timestamp.fromMillis(now() + 15 * 60 * 1000),
    });
  } else {
    await delivery.ref.update({
      state:
        result?.accepted > 0 ? 'accepted' : result?.status === 'skipped' ? 'skipped' : 'failed',
    });
    if (result?.failed)
      throw new Error('Lecture notification provider reported a delivery failure');
  }
}

async function drainPushQueue(db, sendPushToUser, now, size) {
  const page = await db
    .collectionGroup('lectureWatchReceipts')
    .where('nextPushAt', '<=', Timestamp.fromMillis(now()))
    .orderBy('nextPushAt')
    .limit(size)
    .get();
  await inBatches(page.docs, 8, (doc) => dispatch(db, doc, sendPushToUser, now));
}

async function runLectureWatch({
  db,
  sendPushToUser,
  now = Date.now,
  sourcePage = 80,
  watchPage = 40,
  candidatePage = 25,
  pushPage = 100,
  maxPages = 8,
}) {
  const deadline = Date.now() + 4 * 60 * 1000;
  // An interrupted previous run can have committed private receipts before it reached the provider.
  await drainPushQueue(db, sendPushToUser, now, pushPage);
  await backfillSources(db, sourcePage);
  let created = 0;
  for (let pageNumber = 0; pageNumber < maxPages && Date.now() < deadline; pageNumber++) {
    const progress = await db.doc('_flyRuntime/lectureWatches').get();
    let query = db
      .collectionGroup('lectureWatches')
      .orderBy(FieldPath.documentId())
      .limit(watchPage);
    if (progress.get('path')) query = query.startAfter(db.doc(progress.get('path')));
    const page = await query.get();
    await inBatches(page.docs, 4, async (watch) => {
      const count = await scanWatch(db, watch, now, candidatePage);
      created += count;
    });
    if (created || pageNumber) await drainPushQueue(db, sendPushToUser, now, pushPage);
    if (page.size === watchPage || progress.get('path'))
      await saveProgress(db, progress, {
        path: page.size === watchPage ? page.docs.at(-1).ref.path : null,
      });
    if (page.size < watchPage) break;
  }
  return { created };
}

module.exports = { indexLectureAnnouncement, runLectureWatch, dispatch };
