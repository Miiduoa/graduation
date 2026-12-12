'use strict';

function millis(value) {
  const ms =
    typeof value?.toMillis === 'function'
      ? value.toMillis()
      : value instanceof Date
        ? +value
        : typeof value === 'string'
          ? Date.parse(value)
          : NaN;
  return Number.isFinite(ms) ? ms : null;
}
async function readDocuments(db, paths) {
  const result = new Map();
  const unique = [...new Set(paths)];
  for (let start = 0; start < unique.length; start += 100) {
    const batch = await db.getAll(...unique.slice(start, start + 100).map((path) => db.doc(path)));
    for (const snap of batch) result.set(snap.ref.path, snap.exists ? snap.data() : null);
  }
  return result;
}

/** Collection-group reads locate the owner's candidates. The parent course determines its school. */
async function schoolWeeklyStats(db, uid, schoolId, start, end) {
  const root = db.collection('users').doc(uid).collection('schools').doc(schoolId);
  const [achievements, ...snapshots] = await Promise.all([
    root
      .collection('achievements')
      .where('unlocked', '==', true)
      .where('updatedAt', '>=', start)
      .where('updatedAt', '<=', end)
      .get(),
    ...['uid', 'userId', 'studentId'].map((field) =>
      db
        .collectionGroup('submissions')
        .where(field, '==', uid)
        .where('submittedAt', '>=', start)
        .where('submittedAt', '<=', end)
        .get(),
    ),
  ]);
  const rows = new Map();
  for (const snapshot of snapshots)
    for (const entry of snapshot.docs) {
      const parts = entry.ref.path.split('/');
      const data = entry.data();
      if (
        parts.length !== 6 ||
        parts[0] !== 'groups' ||
        parts[2] !== 'assignments' ||
        parts[4] !== 'submissions'
      )
        continue;
      const owners = [data.uid, data.userId, data.studentId].filter((id) => id !== undefined);
      if (!owners.length || owners.some((id) => id !== uid)) continue;
      rows.set(entry.ref.path, {
        data,
        group: parts.slice(0, 2).join('/'),
        assignment: parts.slice(0, 4).join('/'),
      });
    }
  const candidates = [...rows.values()];
  const groups = await readDocuments(
    db,
    candidates.map((row) => row.group),
  );
  const scoped = candidates.filter((row) => groups.get(row.group)?.schoolId === schoolId);
  const assignments = await readDocuments(
    db,
    scoped.map((row) => row.assignment),
  );
  let totalSubmissions = 0,
    onTimeSubmissions = 0,
    classified = 0;
  for (const { data, assignment } of scoped) {
    const work = assignments.get(assignment);
    if (
      !work ||
      work.published === false ||
      work.status === 'draft' ||
      ['quiz', 'exam'].includes(work.type)
    )
      continue;
    const at = millis(data.submittedAt),
      due = millis(work.dueAt);
    if (at === null) continue;
    totalSubmissions++;
    const late = typeof data.isLate === 'boolean' ? data.isLate : due === null ? null : at > due;
    if (late !== null) {
      classified++;
      if (!late) onTimeSubmissions++;
    }
  }
  return {
    newAchievements: achievements.docs.length,
    totalSubmissions,
    onTimeSubmissions,
    classified,
    onTimeRate: classified ? Math.round((onTimeSubmissions * 100) / classified) : null,
  };
}
module.exports = { schoolWeeklyStats };
