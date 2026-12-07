'use strict';

const { FieldValue, Filter, Timestamp } = require('firebase-admin/firestore');
const { isClosedAccount } = require('./campusStoryAccessBinding');
const { hashEventKey } = require('./lib/coherenceNotify');

const DAY = 24 * 60 * 60 * 1000;
const taipeiDeadline = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

async function* pages(query, size, read = (page) => page.get()) {
  let cursor;
  for (;;) {
    const page = await read((cursor ? query.startAfter(cursor) : query).limit(size));
    if (page.empty) return;
    yield page.docs;
    if (page.size < size) return;
    cursor = page.docs[page.size - 1];
  }
}

const unavailableStatuses = new Set([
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

function instant(value) {
  if (typeof value === 'string') return Date.parse(value);
  if (typeof value === 'number') return value;
  return value?.toMillis?.();
}

function assignmentVisible(row, courseId, schoolId, time) {
  return !(
    !row ||
    row.published === false ||
    unavailableStatuses.has(
      String(row.status ?? '')
        .trim()
        .toLowerCase(),
    ) ||
    ['cancelled', 'canceled', 'deleted', 'isDeleted', 'archived'].some(
      (field) => row[field] === true,
    ) ||
    ['cancelledAt', 'canceledAt', 'deletedAt', 'archivedAt'].some((field) => row[field] != null) ||
    ['opensAt', 'startAt', 'availableFrom', 'publishAt', 'publishedAt'].some(
      (field) => row[field] != null && !(instant(row[field]) <= time),
    ) ||
    (row.groupId != null && row.groupId !== courseId) ||
    (schoolId != null && row.schoolId != null && row.schoolId !== schoolId)
  );
}

function pendingDeadline(row, courseId, schoolId, time) {
  if (
    !assignmentVisible(row, courseId, schoolId, time) ||
    row.dueReminderSent === true ||
    ['quiz', 'exam'].includes(
      String(row.type ?? '')
        .trim()
        .toLowerCase(),
    )
  )
    return null;
  const due = instant(row.dueAt);
  return Number.isFinite(due) && due > time && due <= time + DAY ? due : null;
}

function isStudent(member) {
  return member?.status === 'active' && ['member', 'student'].includes(member.role ?? 'member');
}

function createAssignmentDueReminder({
  db,
  sendPushToUser,
  // A person's own "due tomorrow" rule sends that reminder instead of this general one.
  isPersonallyWatched = async () => false,
  now = Date.now,
  pageSize = 100,
  log = console,
}) {
  async function remind(assignmentRef, group, schoolId, memberRef) {
    const uid = memberRef.id;
    const user = db.collection('users').doc(uid);
    const id = hashEventKey(JSON.stringify(['assignment_due', assignmentRef.path, uid]));
    const claim = db.collection('notificationClaims').doc(id);
    const inbox = user.collection('notifications').doc(id);
    const schoolMember = db.collection('schools').doc(schoolId).collection('members').doc(uid);
    const submission = assignmentRef.collection('submissions').doc(uid);
    const data = {
      type: 'assignment_due',
      groupId: group.id,
      assignmentId: assignmentRef.id,
      schoolId,
      channel: 'assignments',
    };

    // Match Firestore submissionOwnerId: present keys take precedence even if a
    // lower-priority alias matches the recipient. Older imports used random document IDs.
    function belongsToStudent(doc) {
      const row = doc.data();
      if (!row) return false;
      for (const key of ['userId', 'uid', 'studentId']) {
        if (Object.hasOwn(row, key)) return row[key] === uid;
      }
      return doc.id === uid;
    }

    async function eligibleNotification(tx) {
      const [course, work, member, access, profile, canonical] = await tx.getAll(
        group,
        assignmentRef,
        memberRef,
        schoolMember,
        user,
        submission,
      );
      const row = work.data();
      const due = pendingDeadline(row, group.id, schoolId, now());
      if (
        !due ||
        course.get('type') !== 'course' ||
        course.get('schoolId') !== schoolId ||
        uid === row.createdBy ||
        !isStudent(member.data()) ||
        access.get('status') !== 'active' ||
        !profile.exists ||
        isClosedAccount(profile.data()) ||
        profile.get('notificationDeliveryDisabled') === true ||
        (canonical.exists && (!belongsToStudent(canonical) || canonical.get('submittedAt') != null))
      ) {
        return null;
      }
      if (await isPersonallyWatched(tx, assignmentRef, uid, row.dueAt)) return null;
      const legacy = assignmentRef
        .collection('submissions')
        .where(
          Filter.or(...['userId', 'uid', 'studentId'].map((key) => Filter.where(key, '==', uid))),
        );
      for await (const receipts of pages(legacy, pageSize, (page) => tx.get(page))) {
        if (
          receipts.some(
            (receipt) => belongsToStudent(receipt) && instant(receipt.get('submittedAt')) > 0,
          )
        )
          return null;
      }
      return {
        title: (course.get('name') || '課程') + ' 作業截止提醒',
        body:
          '「' + (row.title || '作業') + '」於台北時間 ' + taipeiDeadline.format(due) + ' 截止。',
      };
    }

    const ready = await db.runTransaction(async (tx) => {
      const marker = await tx.get(claim);
      if (marker.exists) return marker.get('stage') === 'inbox_ready';
      const note = await eligibleNotification(tx);
      if (!note) return false;
      tx.create(inbox, {
        ...note,
        type: data.type,
        schoolId,
        data,
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.create(claim, {
        kind: 'assignment_due',
        stage: 'inbox_ready',
        claimedAt: FieldValue.serverTimestamp(),
      });
      return true;
    });
    if (!ready) return;

    // A crash after inbox creation leaves a recoverable marker. Check the live
    // source and receipt again immediately before reserving the external attempt.
    const note = await db.runTransaction(async (tx) => {
      const [marker, receipt] = await tx.getAll(claim, inbox);
      if (marker.get('stage') !== 'inbox_ready') return null;
      if (!receipt.exists || receipt.get('read') === true || receipt.get('readAt') != null) {
        tx.update(claim, { stage: 'dismissed' });
        return null;
      }
      const current = await eligibleNotification(tx);
      if (!current) return null;
      tx.update(claim, { stage: 'push_reserved' });
      return current;
    });
    if (!note) return;
    try {
      await sendPushToUser(uid, note, data, 'assignments');
    } catch (error) {
      // A thrown setup/preference read error precedes dispatch. Provider outcomes,
      // including uncertain network delivery, are returned and retain the reservation.
      await claim.update({ stage: 'inbox_ready' });
      throw error;
    }
  }

  async function processAssignment(doc) {
    const group = doc.ref.parent.parent;
    if (!group || group.parent.path !== 'groups' || doc.get('dueReminderSent') === true) return;
    const course = await group.get();
    const schoolId = course.get('schoolId');
    if (
      course.get('type') !== 'course' ||
      typeof schoolId !== 'string' ||
      !schoolId ||
      schoolId.includes('/') ||
      !pendingDeadline(doc.data(), group.id, schoolId, now())
    )
      return;
    let failures = 0;
    for await (const members of pages(
      group.collection('members').where('status', '==', 'active'),
      pageSize,
    )) {
      const students = members.filter(
        (member) => isStudent(member.data()) && member.id !== doc.get('createdBy'),
      );
      for (let i = 0; i < students.length; i += 8) {
        const results = await Promise.allSettled(
          students.slice(i, i + 8).map((student) => remind(doc.ref, group, schoolId, student.ref)),
        );
        failures += results.filter((result) => result.status === 'rejected').length;
      }
    }
    if (failures) throw new Error('Assignment reminders failed for ' + failures + ' recipient(s)');
  }

  return async function assignmentDueReminder() {
    const start = now();
    const end = start + DAY;
    // Web stores UTC ISO strings. Older Firestore writers stored timestamps.
    // Expand the string range by a day for offset-bearing dates and check the actual instant above.
    const bounds = [
      [Timestamp.fromMillis(start), Timestamp.fromMillis(end)],
      [
        new Date(start - DAY).toISOString().slice(0, 10),
        new Date(end + 2 * DAY).toISOString().slice(0, 10),
      ],
    ];
    let failed = 0;
    for (const [from, until] of bounds) {
      const query = db
        .collectionGroup('assignments')
        .where('dueAt', '>=', from)
        .where('dueAt', '<=', until)
        .orderBy('dueAt');
      for await (const assignments of pages(query, pageSize)) {
        for (const doc of assignments) {
          try {
            await processAssignment(doc);
          } catch (error) {
            failed++;
            log.warn('[assignmentDueReminder] Could not finish assignment', {
              path: doc.ref.path,
              code: error.code,
            });
          }
        }
      }
    }
    if (failed) throw new Error('Incomplete assignment reminders: ' + failed);
  };
}

module.exports = { createAssignmentDueReminder, assignmentVisible };
