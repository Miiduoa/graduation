'use strict';

const { FieldPath, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { lectureWatchSchoolId } = require('./generated/shared/lectureWatchWindow');
const { toCourseRole } = require('./generated/shared/roles');
const { readAssignmentWatch } = require('./generated/shared/assistantWatchRules');
const { validClassDate } = require('./generated/shared/timetable/classExceptions');
const { isAccountUnavailable } = require('./accountLifecycle');
const { hashEventKey } = require('./lib/coherenceNotify');
const { assignmentVisible } = require('./assignmentDueReminder');
const { saveProgress, inBatches, sendReservedWatchPush, watchInboxAllowsPush } = require('./lib/watchJobs');

const DAY = 86_400_000;
const TAIPEI = 8 * 3_600_000;
const unavailable = new Set([
  'draft',
  'closed',
  'scheduled',
  'pending',
  'unpublished',
  'archived',
  'cancelled',
  'canceled',
  'deleted',
]);
const deadlineLabel = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function tomorrow(now) {
  const start = (Math.floor((now + TAIPEI) / DAY) + 1) * DAY - TAIPEI;
  return { start, end: start + DAY };
}

function dueMillis(value) {
  if (value instanceof Timestamp) return value.toMillis();
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      value,
    ) ||
    !validClassDate(value.slice(0, 10))
  )
    return NaN;
  return Date.parse(value);
}

function validId(id) {
  return (
    typeof id === 'string' &&
    !!id &&
    id.length <= 128 &&
    id !== '.' &&
    id !== '..' &&
    !id.includes('/')
  );
}

function sourceOf(doc, now) {
  const [root, groupId, assignments, assignmentId, ...extra] = doc.ref.path.split('/');
  if (
    root !== 'groups' ||
    assignments !== 'assignments' ||
    extra.length ||
    !validId(groupId) ||
    !validId(assignmentId)
  )
    return null;
  const data = doc.data();
  return data &&
    assignmentVisible(data, groupId, null, now) &&
    (data.type == null || data.type === 'assignment') &&
    typeof data.title === 'string' &&
    data.title.trim()
    ? { groupId, assignmentId, dueAt: dueMillis(data.dueAt), data }
    : null;
}

function unsubmitted(doc, uid, groupId, assignmentId) {
  if (!doc.exists) return true;
  const s = doc.data();
  const owners = [s.userId, s.uid, s.studentId].filter((value) => value != null);
  // Existing incomplete or foreign receipts cannot prove that the student still needs to submit.
  return (
    s.status === 'draft' &&
    s.submittedAt == null &&
    s.gradedAt == null &&
    s.gradeScore == null &&
    s.gradePublishedAt == null &&
    s.grade == null &&
    !s.gradePublished &&
    owners.length > 0 &&
    owners.every((value) => value === uid) &&
    (!s.groupId || s.groupId === groupId) &&
    (!s.assignmentId || s.assignmentId === assignmentId)
  );
}

async function confirmUnsubmitted(tx, sourceRef, uid, canonical) {
  const groupId = sourceRef.parent.parent.id,
    id = sourceRef.id;
  if (!unsubmitted(canonical, uid, groupId, id)) return false;
  // Older writers generated document IDs independently of the student ID. Query only this
  // student's aliases and fail closed when the bounded history cannot prove the absence of a hand-in.
  const collection = sourceRef.collection('submissions');
  const aliases = await Promise.all(
    ['userId', 'uid', 'studentId'].map((field) =>
      tx.get(collection.where(field, '==', uid).limit(8)),
    ),
  );
  return aliases.every(
    (page) => page.size < 8 && page.docs.every((doc) => unsubmitted(doc, uid, groupId, id)),
  );
}

function deliveryRef(db, uid, source) {
  return db
    .collection('users')
    .doc(uid)
    .collection('assignmentWatchReceipts')
    .doc(hashEventKey(JSON.stringify([source.groupId, source.assignmentId, source.dueAt])));
}

function receiptRef(db, uid, ledger) {
  return db
    .collection('users')
    .doc(uid)
    .collection('notifications')
    .doc('assignment_due_' + ledger.id);
}

async function readEligibility(tx, db, sourceRef, uid, expected, now) {
  const assignment = await tx.get(sourceRef);
  const source = sourceOf(assignment, now);
  const window = tomorrow(now);
  if (
    !source ||
    source.dueAt !== expected ||
    source.dueAt < window.start ||
    source.dueAt >= window.end ||
    source.data.createdBy === uid
  )
    return null;
  const groupRef = sourceRef.parent.parent;
  const user = db.collection('users').doc(uid);
  const [group, member, profile, submission] = await tx.getAll(
    groupRef,
    groupRef.collection('members').doc(uid),
    user,
    sourceRef.collection('submissions').doc(uid),
  );
  const school = group.get('schoolId');
  const canonical = lectureWatchSchoolId(school);
  if (
    !canonical ||
    group.get('type') !== 'course' ||
    group.get('archived') === true ||
    unavailable.has(group.get('status')) ||
    (source.data.schoolId != null && source.data.schoolId !== school) ||
    group.get('ownerId') === uid ||
    member.get('status') !== 'active' ||
    toCourseRole(member.get('role')) !== 'student' ||
    isAccountUnavailable(profile.data()) ||
    profile.get('notificationDeliveryDisabled') === true ||
    !unsubmitted(submission, uid, source.groupId, source.assignmentId)
  )
    return null;
  const [watch, campus, prefs] = await tx.getAll(
    user.collection('assignmentWatches').doc(canonical),
    db.doc('schools/' + school + '/members/' + uid),
    user.collection('settings').doc('notifications'),
  );
  if (
    campus.get('status') !== 'active' ||
    !readAssignmentWatch(watch.data(), canonical) ||
    !(watch.get('updatedAt') instanceof Timestamp) ||
    prefs.get('enabled') === false ||
    prefs.get('assignments') === false
  )
    return null;
  if (!(await confirmUnsubmitted(tx, sourceRef, uid, submission))) return null;
  return { ...source, school };
}

async function enqueue(db, sourceRef, uid, expected, now) {
  const source = {
    groupId: sourceRef.parent.parent.id,
    assignmentId: sourceRef.id,
    dueAt: expected,
  };
  const ledger = deliveryRef(db, uid, source);
  return db.runTransaction(async (tx) => {
    const [previous, generalReminder] = await Promise.all([
      tx.get(ledger),
      tx.get(
        db
          .collection('notificationClaims')
          .doc(hashEventKey(JSON.stringify(['assignment_due', sourceRef.path, uid]))),
      ),
    ]);
    if (previous.get('conditionalCreated') === true) return false;
    const eligible = await readEligibility(tx, db, sourceRef, uid, expected, now());
    if (!eligible) return false;
    const inbox = receiptRef(db, uid, ledger);
    const data = {
      type: 'assignment',
      channel: 'assignments',
      schoolId: eligible.school,
      groupId: source.groupId,
      assignmentId: source.assignmentId,
      assistantWatch: 'assignment-due-tomorrow',
    };
    // An old assignment-wide sent flag cannot prove which user or which deadline was alerted.
    // Only this recipient's exact occurrence reservation can suppress their first conditional push.
    // The general hourly reminder records its own per-person claim; it has the same effect.
    const legacySent = previous.get('legacyReserved') === true || generalReminder.exists;
    tx.create(inbox, {
      type: 'assignment',
      title: 'nuni 提醒你有作業明天截止',
      body:
        eligible.data.title.trim().slice(0, 160) +
        ' · ' +
        deadlineLabel.format(expected) +
        '（台灣時間）',
      schoolId: eligible.school,
      data,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(
      ledger,
      {
        groupId: source.groupId,
        assignmentId: source.assignmentId,
        schoolId: eligible.school,
        dueAt: Timestamp.fromMillis(expected),
        conditionalCreated: true,
        ...(legacySent
          ? { state: previous.get('state') || 'legacy-reserved' }
          : { state: 'pending', nextPushAt: Timestamp.fromMillis(now()) }),
      },
      { merge: true },
    );
    return true;
  });
}

async function legacyDelivery(tx, db, sourceRef, uid, dueAt, now) {
  const group = sourceRef.parent.parent;
  const [assignment, course, member, submission] = await tx.getAll(
    sourceRef,
    group,
    group.collection('members').doc(uid),
    sourceRef.collection('submissions').doc(uid),
  );
  if (
    !assignment.exists ||
    !course.exists ||
    dueMillis(assignment.get('dueAt')) !== dueAt ||
    dueAt <= now ||
    dueAt > now + DAY ||
    assignment.get('createdBy') === uid ||
    member.get('status') !== 'active' ||
    !(await confirmUnsubmitted(tx, sourceRef, uid, submission))
  )
    return null;
  const hours = Math.round((dueAt - now) / 3600000);
  return {
    notification: {
      title: '⏰ ' + (course.get('name') || '課程') + ' 作業即將截止',
      body: (assignment.get('title') || '作業') + ' 還有約 ' + hours + ' 小時截止，請盡快繳交！',
    },
    data: {
      type: 'assignment_due',
      groupId: group.id,
      assignmentId: sourceRef.id,
      channel: 'groups',
    },
  };
}

async function dispatch(db, ref, sendPushToUser, now) {
  const uid = ref.parent.parent.id;
  const ready = await db.runTransaction(async (tx) => {
    const live = await tx.get(ref),
      data = live.data();
    if (
      !data ||
      !['pending', 'legacy-pending'].includes(data.state) ||
      data.nextPushAt.toMillis() > now()
    )
      return null;
    const sourceRef = db.doc('groups/' + data.groupId + '/assignments/' + data.assignmentId);
    const due = data.dueAt.toMillis();
    let payload = null;
    if (data.state === 'legacy-pending' && !data.conditionalCreated) {
      payload = await legacyDelivery(tx, db, sourceRef, uid, due, now());
    } else {
      const match = await readEligibility(tx, db, sourceRef, uid, due, now());
      const inbox = await tx.get(receiptRef(db, uid, ref));
      if (match && match.school === data.schoolId && watchInboxAllowsPush(inbox))
        payload = {
          notification: { title: 'nuni 校園助理', body: '有一則新提醒，開啟通知查看。' },
          data: { type: 'inbox' },
        };
    }
    tx.update(ref, { state: payload ? 'attempted' : 'cancelled', nextPushAt: FieldValue.delete() });
    return payload
      ? { ...payload, priorState: data.state, conditional: data.conditionalCreated === true }
      : null;
  });
  if (!ready) return;
  const result = await sendReservedWatchPush(
    ref,
    now,
    () => sendPushToUser(uid, ready.notification, ready.data, 'assignments'),
    ready.priorState,
  );
  if (result?.reason === 'quiet_hours' && ready.conditional) {
    await ref.update({
      state: ready.priorState,
      nextPushAt: Timestamp.fromMillis(now() + 15 * 60 * 1000),
    });
  } else {
    await ref.update({
      state:
        result?.accepted > 0 ? 'accepted' : result?.status === 'skipped' ? 'skipped' : 'failed',
    });
    if (result?.failed) throw new Error('Assignment reminder provider reported a delivery failure');
  }
}

// Store work before contacting a provider. Other recipients' database failures cannot lose it.
// The old generic reminder delegates only if this actual person and source match the newer rule.
async function reserveLegacyDuePush(db, sourceRef, uid, dueAt, now) {
  if (!validId(uid) || !Number.isFinite(dueAt)) return false;
  const source = { groupId: sourceRef.parent.parent.id, assignmentId: sourceRef.id, dueAt };
  const ledger = deliveryRef(db, uid, source);
  return db.runTransaction(async (tx) => {
    const prior = await tx.get(ledger);
    if (
      prior.exists ||
      !(await legacyDelivery(tx, db, sourceRef, uid, dueAt, now())) ||
      (await readEligibility(tx, db, sourceRef, uid, dueAt, now()))
    )
      return false;
    tx.create(ledger, {
      groupId: source.groupId,
      assignmentId: source.assignmentId,
      dueAt: Timestamp.fromMillis(dueAt),
      state: 'legacy-pending',
      legacyReserved: true,
      nextPushAt: Timestamp.fromMillis(now()),
    });
    return true;
  });
}

async function deliverLegacyRoster({
  db,
  sourceRef,
  memberUids,
  dueAt,
  now = Date.now,
  sendPushToUser,
}) {
  let hasLegacy = false;
  await inBatches(memberUids, 8, async (uid) => {
    if (!validId(uid)) return;
    const ledger = deliveryRef(db, uid, {
      groupId: sourceRef.parent.parent.id,
      assignmentId: sourceRef.id,
      dueAt,
    });
    const queued = await reserveLegacyDuePush(db, sourceRef, uid, dueAt, now);
    if (!queued && !(await ledger.get()).get('legacyReserved')) return;
    hasLegacy = true;
    await dispatch(db, ledger, sendPushToUser, now);
  });
  return hasLegacy;
}

async function drain(db, now, sendPushToUser, size) {
  const queue = await db
    .collectionGroup('assignmentWatchReceipts')
    .where('nextPushAt', '<=', Timestamp.fromMillis(now()))
    .orderBy('nextPushAt')
    .limit(size)
    .get();
  await inBatches(queue.docs, 8, (doc) => dispatch(db, doc.ref, sendPushToUser, now));
}

async function scanRange({ db, kind, now, assignmentPage, memberPage, maxRosterPages }) {
  const { start, end } = tomorrow(now());
  const state = await db.doc('_flyRuntime/assignmentDue_' + kind).get();
  let cursor = state.get('day') === start ? state.get('cursor') : null;
  // Source timestamps and timezone-qualified ISO strings have different Firestore sort orders.
  // Read a conservative date prefix range for ISO strings and test their exact instant afterwards.
  const dayKey = (n) => new Date(n).toISOString().slice(0, 10);
  const bounds =
    kind === 'timestamp'
      ? [Timestamp.fromMillis(start), Timestamp.fromMillis(end)]
      : [dayKey(start - 2 * DAY), dayKey(end + 2 * DAY)];
  let query = db
    .collectionGroup('assignments')
    .where('dueAt', '>=', bounds[0])
    .where('dueAt', '<', bounds[1])
    .where(FieldPath.documentId(), '>=', db.doc('groups/!'))
    .where(FieldPath.documentId(), '<', db.doc('groups0/!'))
    .orderBy('dueAt')
    .orderBy(FieldPath.documentId())
    .limit(assignmentPage);
  if (cursor)
    query = cursor.member
      ? query.startAt(cursor.dueAt, db.doc(cursor.path))
      : query.startAfter(cursor.dueAt, db.doc(cursor.path));
  const rows = await query.get();
  let pages = 0,
    created = 0,
    interrupted = false;
  for (const row of rows.docs) {
    const resume = cursor?.path === row.ref.path ? cursor.member : null;
    cursor = { path: row.ref.path, dueAt: row.get('dueAt'), member: null };
    const source = sourceOf(row, now());
    if (!source || !(source.dueAt >= start && source.dueAt < end)) continue;
    const course = await row.ref.parent.parent.get();
    const school = lectureWatchSchoolId(course.get('schoolId'));
    if (!school || course.get('type') !== 'course') continue;
    const members = row.ref.parent.parent.collection('members');
    let last = resume;
    for (;;) {
      const query = members
        .where('status', '==', 'active')
        .orderBy(FieldPath.documentId())
        .limit(memberPage);
      const roster = await (last ? query.startAfter(last) : query).get();
      const studentRefs = roster.docs
        .filter((member) => validId(member.id) && toCourseRole(member.get('role')) === 'student')
        .map((member) =>
          db.collection('users').doc(member.id).collection('assignmentWatches').doc(school),
        );
      // Other course members' submissions and profiles are outside this optional watch.
      const settings = studentRefs.length ? await db.getAll(...studentRefs) : [];
      await inBatches(settings, 8, async (watch) => {
        if (
          readAssignmentWatch(watch.data(), school) &&
          (await enqueue(db, row.ref, watch.ref.parent.parent.id, source.dueAt, now))
        )
          created++;
      });
      pages++;
      if (roster.size < memberPage) break;
      last = roster.docs.at(-1).id;
      if (pages >= maxRosterPages) {
        cursor.member = last;
        interrupted = true;
        break;
      }
    }
    if (interrupted || pages >= maxRosterPages) {
      interrupted = true;
      break;
    }
  }
  if (!interrupted && rows.size < assignmentPage) cursor = null;
  if (cursor || state.get('cursor')) await saveProgress(db, state, { day: start, cursor });
  return { created, more: cursor !== null };
}

async function runAssignmentDueWatch({
  db,
  sendPushToUser,
  now = Date.now,
  assignmentPage = 25,
  memberPage = 60,
  maxRosterPages = 8,
  pushPage = 120,
  maxRounds = 24,
}) {
  const deadline = Date.now() + 4 * 60 * 1000;
  await drain(db, now, sendPushToUser, pushPage);
  let created = 0;
  let pending = ['timestamp', 'iso'];
  for (let round = 0; pending.length && round < maxRounds && Date.now() < deadline; round++) {
    const next = [];
    const pages = await Promise.allSettled(
      pending.map((kind) =>
        scanRange({ db, kind, now, assignmentPage, memberPage, maxRosterPages }),
      ),
    );
    for (const [index, page] of pages.entries()) {
      if (page.status === 'fulfilled') {
        created += page.value.created;
        if (page.value.more) next.push(pending[index]);
      }
    }
    await drain(db, now, sendPushToUser, pushPage);
    const failure = pages.find((page) => page.status === 'rejected');
    if (failure) throw failure.reason;
    pending = next;
  }
  return { created };
}

// True when this person's own rule owns the deadline reminder for the exact occurrence.
async function watchCoversRecipient(tx, db, sourceRef, uid, dueAt, now) {
  const expected = dueMillis(dueAt);
  const groupId = sourceRef.parent.parent.id;
  const assignmentId = sourceRef.id;
  if (!Number.isFinite(expected) || !validId(uid) || !validId(groupId) || !validId(assignmentId))
    return false;
  const prior = await tx.get(deliveryRef(db, uid, { groupId, assignmentId, dueAt: expected }));
  // A personal inbox already created for this deadline must suppress the hourly path after midnight,
  // when readEligibility's tomorrow window no longer matches.
  if (prior.get('conditionalCreated') === true) return true;
  return !!(await readEligibility(tx, db, sourceRef, uid, expected, now));
}

module.exports = {
  runAssignmentDueWatch,
  reserveLegacyDuePush,
  deliverLegacyRoster,
  watchCoversRecipient,
  sourceOf,
  dispatch,
};
