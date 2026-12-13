import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  ATTENDANCE_ACTIVE_SESSION_CONTRACT,
  ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS,
  sameActiveSessionSet,
  type ActiveAttendanceSessionSummary,
  type ActiveAttendanceSessionsResult,
} from '@campus/shared/src/attendanceStartContract';
import { HttpsError } from './httpsError';
import type { CallableRequest, GroupFirestore } from './groupInviteHandlers';

const SCHEMA_VERSION = 2;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function documentId(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new HttpsError('invalid-argument', `${name} is invalid`);
  }
  return value;
}

function actor(request: CallableRequest): string {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Must be logged in');
  return request.auth.uid;
}

function requireMember(
  snapshot: { exists: boolean; data: () => Record<string, unknown> },
  instructor = false,
) {
  const member = snapshot.data();
  if (
    !snapshot.exists ||
    member.status !== 'active' ||
    (instructor && !['owner', 'instructor'].includes(String(member.role)))
  ) {
    throw new HttpsError(
      'permission-denied',
      instructor
        ? 'An active instructor membership is required'
        : 'An active group membership is required',
    );
  }
  return member;
}

function timestampMillis(value: unknown): number | null {
  const millis =
    value && typeof (value as { toMillis?: unknown }).toMillis === 'function'
      ? (value as { toMillis: () => number }).toMillis()
      : NaN;
  return Number.isFinite(millis) ? millis : null;
}

function startOptions(data: Record<string, unknown>) {
  const minutes = data.qrExpiryMinutes === undefined ? 5 : data.qrExpiryMinutes;
  if (!Number.isInteger(minutes) || Number(minutes) < 1 || Number(minutes) > 30) {
    throw new HttpsError('invalid-argument', 'qrExpiryMinutes must be an integer from 1 to 30');
  }
  const hasLat = data.classroomLat !== undefined && data.classroomLat !== null;
  const hasLng = data.classroomLng !== undefined && data.classroomLng !== null;
  let location: { lat: number; lng: number; radiusM: number } | null = null;
  if (hasLat || hasLng) {
    if (
      !hasLat ||
      !hasLng ||
      !Number.isFinite(data.classroomLat) ||
      Math.abs(Number(data.classroomLat)) > 90 ||
      !Number.isFinite(data.classroomLng) ||
      Math.abs(Number(data.classroomLng)) > 180
    ) {
      throw new HttpsError('invalid-argument', 'A valid latitude and longitude are required');
    }
    location = { lat: Number(data.classroomLat), lng: Number(data.classroomLng), radiusM: 100 };
  }
  return { qrExpiryMinutes: Number(minutes), location };
}

/**
 * null：舊版用戶端沒有帶前置條件，維持原本行為。
 * 陣列（可為空）：教師確認過的完整進行中場次集合，[] 代表明確預期沒有進行中場次。
 */
function expectedActiveSessions(data: Record<string, unknown>): string[] | null {
  if (data.expectedActiveSessionIds === undefined) {
    if (data.activeSessionContract !== undefined) {
      throw new HttpsError('invalid-argument', 'expectedActiveSessionIds is required');
    }
    return null;
  }
  if (data.activeSessionContract !== ATTENDANCE_ACTIVE_SESSION_CONTRACT) {
    throw new HttpsError('invalid-argument', 'Unsupported activeSessionContract');
  }
  const ids = data.expectedActiveSessionIds;
  if (!Array.isArray(ids) || ids.length > ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS) {
    throw new HttpsError('invalid-argument', 'expectedActiveSessionIds is invalid');
  }
  const unique = [
    ...new Set(ids.map((id: unknown) => documentId(id, 'expectedActiveSessionIds'))),
  ].sort();
  if (unique.length !== ids.length) {
    throw new HttpsError('invalid-argument', 'expectedActiveSessionIds is invalid');
  }
  return unique;
}

function profileFields(member: Record<string, unknown>) {
  const fields: { displayName?: string; studentId?: string } = {};
  const displayName = member.displayName || member.userName;
  if (typeof displayName === 'string' && displayName.trim()) {
    fields.displayName = displayName.trim().slice(0, 120);
  }
  if (typeof member.studentId === 'string' && member.studentId.trim()) {
    fields.studentId = member.studentId.trim().slice(0, 80);
  }
  return fields;
}

function sameToken(actual: unknown, expected: unknown): boolean {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function sessionIdsFromQuery(snapshot: { docs?: Array<{ id?: string }> } | null | undefined) {
  const ids: string[] = [];
  const docs = snapshot && Array.isArray(snapshot.docs) ? snapshot.docs : [];
  for (const entry of docs) {
    const id = typeof entry.id === 'string' ? entry.id : '';
    if (id) ids.push(id);
  }
  return ids;
}

type DocSnap = { exists: boolean; data: () => Record<string, unknown> };
type SessionTransaction = {
  get: (query: unknown) => Promise<{ docs?: Array<{ id?: string }> }>;
  getAll: (...refs: unknown[]) => Promise<DocSnap[]>;
  create: (ref: unknown, data: unknown) => void;
  update: (ref: unknown, data: unknown) => void;
};

export function createLiveSessionHandlers({
  db,
  now = Date.now,
  notifyStarted,
  logger = console,
}: {
  db: GroupFirestore;
  now?: () => number;
  notifyStarted?: (input: { groupId: string; sessionId: string; uid: string }) => Promise<void>;
  logger?: { warn: (...args: unknown[]) => void };
}) {
  function refs(groupId: string, sessionId: string, uid: string) {
    const group = db.collection('groups').doc(groupId);
    const attendance = group.collection('attendanceSessions').doc(sessionId);
    return {
      group,
      member: group.collection('members').doc(uid),
      live: group.collection('liveSessions').doc(sessionId),
      attendance,
      secret: group.collection('liveSessionSecrets').doc(sessionId),
      record: attendance.collection('attendanceRecords').doc(uid),
    };
  }

  async function requireSchoolMember(transaction: SessionTransaction, group: DocSnap, uid: string) {
    const schoolId = group.data()?.schoolId;
    if (typeof schoolId !== 'string' || !schoolId || schoolId.includes('/')) {
      throw new HttpsError('permission-denied', 'A school membership is required');
    }
    const schoolMember = db.collection('schools').doc(schoolId).collection('members').doc(uid);
    const [membership] = await transaction.getAll(schoolMember);
    requireMember(membership);
  }

  async function otherActiveSessionIds(
    transaction: SessionTransaction,
    group: {
      collection: (name: string) => {
        where: (field: string, op: string, value: unknown) => unknown;
      };
    },
    sessionId: string,
  ) {
    const [activeLive, activeAttendance] = await Promise.all([
      transaction.get(group.collection('liveSessions').where('active', '==', true)),
      transaction.get(group.collection('attendanceSessions').where('active', '==', true)),
    ]);
    return [
      ...new Set([...sessionIdsFromQuery(activeLive), ...sessionIdsFromQuery(activeAttendance)]),
    ].filter((id) => id !== sessionId);
  }

  function closeActiveSession(
    transaction: SessionTransaction,
    documents: { live: unknown; attendance: unknown },
    endedAt: unknown,
  ) {
    transaction.update(documents.live, { active: false, endedAt });
    transaction.update(documents.attendance, { active: false, endedAt });
  }

  type GroupRef = ReturnType<ReturnType<GroupFirestore['collection']>['doc']>;

  /**
   * 這個群組全部的進行中場次（liveSessions 與 attendanceSessions 的聯集，不限 schemaVersion、
   * 不受點名頁歷史範圍限制）。每邊最多多讀一筆，用來判斷是否超過一次可確認的上限。
   */
  async function activeSessionUnion(
    transaction: SessionTransaction,
    group: GroupRef,
    excludeId: string | null = null,
  ) {
    const query = (name: string) =>
      group
        .collection(name)
        .where('active', '==', true)
        .limit(ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS + 1);
    const [activeLive, activeAttendance] = await Promise.all([
      transaction.get(query('liveSessions')),
      transaction.get(query('attendanceSessions')),
    ]);
    const ids = [
      ...new Set([...sessionIdsFromQuery(activeLive), ...sessionIdsFromQuery(activeAttendance)]),
    ]
      .filter((id) => id !== excludeId)
      .sort();
    return { ids, overLimit: ids.length > ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS };
  }

  function sessionPairRefs(group: GroupRef, ids: string[]) {
    const extra: unknown[] = [];
    for (const id of ids) {
      extra.push(
        group.collection('liveSessions').doc(id),
        group.collection('attendanceSessions').doc(id),
      );
    }
    return extra;
  }

  /**
   * 場次紀錄上的開場教師。所有寫入 liveSessions／attendanceSessions 的版本（schemaVersion 2、
   * 沒有 schemaVersion 的舊版 startLiveSession，以及舊版 joinLiveSession 從 liveSessions 複製）
   * 都只用 teacherId 這個欄位，沒有其他欄位名稱可以代表開場教師。
   * 與 backend/functions/attendanceSessions.js 的同名函式一致。
   */
  function sessionTeacherId(snapshot: DocSnap): string | null {
    const value = snapshot.exists ? snapshot.data().teacherId : null;
    return typeof value === 'string' && value ? value : null;
  }

  /**
   * 兩份紀錄都要存在、active 一致，而且兩邊都有相同的 teacherId；
   * 與 endLiveSession 要求兩邊都是同一位教師的條件一致。任何一邊缺少或不同都需要管理員修復。
   */
  function pairNeedsRepair(live: DocSnap, attendance: DocSnap) {
    if (!live.exists || !attendance.exists) return true;
    if (
      typeof live.data().active !== 'boolean' ||
      live.data().active !== attendance.data().active
    ) {
      return true;
    }
    const teacherId = sessionTeacherId(live);
    return teacherId === null || teacherId !== sessionTeacherId(attendance);
  }

  async function closeOtherActiveSessions(
    transaction: SessionTransaction,
    groupId: string,
    sessionId: string,
    endedAt: unknown,
    expected: string[] | null = null,
  ) {
    const group = db.collection('groups').doc(groupId);
    if (expected !== null) {
      // 新版：比對伺服器端完整的進行中場次，先讀完、比對完再寫入；任何不一致都不留下寫入。
      const { ids, overLimit } = await activeSessionUnion(transaction, group, sessionId);
      if (overLimit) {
        throw new HttpsError('aborted', 'Too many active sessions; end them individually first');
      }
      if (!sameActiveSessionSet(ids, expected)) {
        throw new HttpsError('aborted', 'Active sessions changed after review; confirm again');
      }
      if (ids.length === 0) return;
      const extra = sessionPairRefs(group, ids);
      const snapshots = await transaction.getAll(...extra);
      for (let index = 0; index < ids.length; index += 1) {
        if (pairNeedsRepair(snapshots[index * 2], snapshots[index * 2 + 1])) {
          throw new HttpsError('aborted', 'An active session requires administrator repair');
        }
      }
      for (let index = 0; index < ids.length; index += 1) {
        if (snapshots[index * 2].data().active !== true) continue;
        closeActiveSession(
          transaction,
          { live: extra[index * 2], attendance: extra[index * 2 + 1] },
          endedAt,
        );
      }
      return;
    }
    // 舊版用戶端沒有確認集合：維持原本行為，結束其他所有進行中場次。
    const otherIds = await otherActiveSessionIds(transaction, group, sessionId);
    if (otherIds.length === 0) return;
    const extra = sessionPairRefs(group, otherIds);
    const snapshots = await transaction.getAll(...extra);
    for (let index = 0; index < otherIds.length; index += 1) {
      const live = snapshots[index * 2];
      const attendance = snapshots[index * 2 + 1];
      // 與新版同一條規則（含教師不一致）；舊版沒有確認畫面，照舊回報需要管理員修復。
      if (pairNeedsRepair(live, attendance)) {
        throw new HttpsError('failed-precondition', 'Session records require administrator repair');
      }
      if (live.data().active !== true) continue;
      closeActiveSession(
        transaction,
        {
          live: extra[index * 2],
          attendance: extra[index * 2 + 1],
        },
        endedAt,
      );
    }
  }

  function isoOrNull(value: unknown): string | null {
    const millis = timestampMillis(value);
    return millis === null ? null : new Date(millis).toISOString();
  }

  function shortText(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
  }

  /**
   * 開啟點名前讓教師確認的完整進行中場次。與開場相同的教師、課程成員與學校成員檢查；
   * 只讀這個群組自己的場次與授課教師名稱，不回傳簽到碼、出席紀錄或其他群組的資料。
   */
  async function listActiveAttendanceSessions(
    request: CallableRequest,
  ): Promise<ActiveAttendanceSessionsResult> {
    const uid = actor(request);
    const data = asRecord(request.data);
    const groupId = documentId(data.groupId, 'groupId');
    const group = db.collection('groups').doc(groupId);
    return db.runTransaction(async (transaction: SessionTransaction) => {
      const [course, member] = await transaction.getAll(
        group,
        group.collection('members').doc(uid),
      );
      requireMember(member, true);
      if (!course.exists) throw new HttpsError('not-found', 'Group not found');
      await requireSchoolMember(transaction, course, uid);
      const { ids: allIds, overLimit } = await activeSessionUnion(transaction, group);
      const ids = allIds.slice(0, ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS);
      const snapshots = ids.length ? await transaction.getAll(...sessionPairRefs(group, ids)) : [];
      const sessions: ActiveAttendanceSessionSummary[] = ids.map((id, index) => {
        const live = snapshots[index * 2];
        const attendance = snapshots[index * 2 + 1];
        const source = attendance.exists ? attendance.data() : live.exists ? live.data() : {};
        const status = pairNeedsRepair(live, attendance) ? 'needs-repair' : 'ok';
        // 需要修復的場次不顯示任何一邊的教師，避免把不一致的紀錄當成某位教師的場次。
        const teacherId = status === 'ok' ? sessionTeacherId(live) : null;
        return {
          id,
          schemaVersion: Number.isInteger(source.schemaVersion) ? Number(source.schemaVersion) : null,
          startedAt: isoOrNull(source.startedAt),
          teacherId,
          teacherName: null,
          title: shortText(source.title),
          own: teacherId !== null && teacherId === uid,
          status,
        };
      });
      const teacherIds = [
        ...new Set(
          sessions
            .map((entry) => entry.teacherId)
            .filter((id): id is string => !!id && /^[A-Za-z0-9_-]{1,128}$/.test(id)),
        ),
      ];
      if (teacherIds.length) {
        const teachers = await transaction.getAll(
          ...teacherIds.map((id) => group.collection('members').doc(id)),
        );
        const names = new Map<string, string>();
        teachers.forEach((snapshot, index) => {
          const name = snapshot.exists
            ? shortText(snapshot.data().displayName || snapshot.data().userName)
            : null;
          if (name) names.set(teacherIds[index], name);
        });
        for (const entry of sessions) {
          entry.teacherName = entry.teacherId ? names.get(entry.teacherId) ?? null : null;
        }
      }
      sessions.sort(
        (left, right) =>
          (left.startedAt ?? '￿').localeCompare(right.startedAt ?? '￿') ||
          left.id.localeCompare(right.id),
      );
      return {
        success: true,
        sessions,
        total: allIds.length,
        complete: !overLimit,
        limit: ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS,
        blocked: overLimit
          ? 'too-many'
          : sessions.some((entry) => entry.status === 'needs-repair')
            ? 'needs-repair'
            : null,
      };
    });
  }

  async function startLiveSession(request: CallableRequest) {
    const uid = actor(request);
    const data = asRecord(request.data);
    const groupId = documentId(data.groupId, 'groupId');
    const requestId =
      data.requestId === undefined ? randomUUID() : documentId(data.requestId, 'requestId');
    const options = startOptions(data);
    const expected = expectedActiveSessions(data);
    // 舊請求保留原本的識別方式；新版把確認過的場次集合一併納入重送識別。
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify(
          expected === null
            ? options
            : {
                ...options,
                activeSessionContract: ATTENDANCE_ACTIVE_SESSION_CONTRACT,
                expectedActiveSessionIds: expected,
              },
        ),
      )
      .digest('hex');
    // Scope retries to the caller and group, so another instructor cannot reuse a caller's key.
    const sessionId = `session_${createHash('sha256')
      .update(JSON.stringify([groupId, uid, requestId]))
      .digest('hex')}`;
    const documents = refs(groupId, sessionId, uid);
    const qrToken = randomBytes(32).toString('base64url');

    const result = await db.runTransaction(async (transaction) => {
      const [group, member, live, attendance, secret] = await transaction.getAll(
        documents.group,
        documents.member,
        documents.live,
        documents.attendance,
        documents.secret,
      );
      requireMember(member, true);
      if (!group.exists) throw new HttpsError('not-found', 'Group not found');
      await requireSchoolMember(transaction, group, uid);
      if (live.exists || attendance.exists || secret.exists) {
        if (!live.exists || !attendance.exists || !secret.exists) {
          throw new HttpsError(
            'failed-precondition',
            'Session records require administrator repair',
          );
        }
        if (secret.data().requestHash !== requestHash) {
          throw new HttpsError(
            'already-exists',
            'This requestId was used with different session settings',
          );
        }
        if (
          live.data().teacherId !== uid ||
          attendance.data().teacherId !== uid ||
          secret.data().teacherId !== uid
        ) {
          throw new HttpsError('permission-denied', 'Session ownership does not match');
        }
        const expiresAt = timestampMillis(secret.data().qrExpiresAt);
        if (expiresAt === null || live.data().active !== attendance.data().active) {
          throw new HttpsError(
            'failed-precondition',
            'Session records require administrator repair',
          );
        }
        // 新版重送只回傳原收據：原交易已比對並結束確認過的場次，之後出現的場次不在這次確認範圍內。
        if (expected === null && live.data().active === true) {
          await closeOtherActiveSessions(
            transaction,
            groupId,
            sessionId,
            Timestamp.fromMillis(now()),
          );
        }
        return {
          success: true,
          sessionId,
          qrToken: secret.data().qrToken,
          qrExpiresAt: new Date(expiresAt).toISOString(),
          active: live.data().active === true,
          reused: true,
        };
      }

      const startedAt = Timestamp.fromMillis(now());
      await closeOtherActiveSessions(transaction, groupId, sessionId, startedAt, expected);
      const qrExpiresAt = Timestamp.fromMillis(
        startedAt.toMillis() + options.qrExpiryMinutes * 60_000,
      );
      const metadata = {
        schemaVersion: SCHEMA_VERSION,
        sessionId,
        groupId,
        teacherId: uid,
        startedAt,
        endedAt: null,
        active: true,
        qrExpiresAt,
        attendeeCount: 0,
        ...(options.location ? { location: options.location } : {}),
      };
      transaction.create(documents.live, {
        ...metadata,
        reactions: { understood: 0, partial: 0, confused: 0 },
      });
      transaction.create(documents.attendance, {
        ...metadata,
        liveSessionId: sessionId,
        attendanceMode: 'qr',
        source: 'live_session',
        qrEnabled: true,
      });
      transaction.create(documents.secret, { teacherId: uid, qrToken, qrExpiresAt, requestHash });
      return {
        success: true,
        sessionId,
        qrToken,
        qrExpiresAt: qrExpiresAt.toDate().toISOString(),
        active: true,
        reused: false,
      };
    });

    if (!result.reused && notifyStarted) {
      try {
        await notifyStarted({ groupId, sessionId, uid });
      } catch (error) {
        logger.warn('Live session started; notification delivery failed', {
          groupId,
          sessionId,
          code: (error as { code?: unknown }).code || 'unknown',
        });
      }
    }
    return result;
  }

  async function endLiveSession(request: CallableRequest) {
    const uid = actor(request);
    const data = asRecord(request.data);
    const groupId = documentId(data.groupId, 'groupId');
    const sessionId = documentId(data.sessionId, 'sessionId');
    const documents = refs(groupId, sessionId, uid);
    return db.runTransaction(async (transaction) => {
      const [group, member, live, attendance] = await transaction.getAll(
        documents.group,
        documents.member,
        documents.live,
        documents.attendance,
      );
      requireMember(member, true);
      await requireSchoolMember(transaction, group, uid);
      if (!live.exists) throw new HttpsError('not-found', 'Session not found');
      if (live.data().teacherId !== uid)
        throw new HttpsError('permission-denied', 'Only the session instructor can end it');
      if (
        !attendance.exists ||
        attendance.data().teacherId !== uid ||
        attendance.data().active !== live.data().active
      ) {
        throw new HttpsError('failed-precondition', 'Session records require administrator repair');
      }
      if (live.data().active === false) return { success: true, alreadyEnded: true };
      if (live.data().active !== true)
        throw new HttpsError('failed-precondition', 'Invalid session status');
      const endedAt = Timestamp.fromMillis(now());
      transaction.update(documents.live, { active: false, endedAt });
      transaction.update(documents.attendance, { active: false, endedAt });
      return { success: true, alreadyEnded: false };
    });
  }

  async function joinLiveSession(request: CallableRequest) {
    const uid = actor(request);
    const data = asRecord(request.data);
    const groupId = documentId(data.groupId, 'groupId');
    const sessionId = documentId(data.sessionId, 'sessionId');
    if (typeof data.qrToken !== 'string' || data.qrToken.length < 16 || data.qrToken.length > 512) {
      throw new HttpsError('invalid-argument', 'A valid QR token is required');
    }
    const documents = refs(groupId, sessionId, uid);
    return db.runTransaction(async (transaction) => {
      const [group, member, live, attendance, secret, record] = await transaction.getAll(
        documents.group,
        documents.member,
        documents.live,
        documents.attendance,
        documents.secret,
        documents.record,
      );
      const membership = requireMember(member);
      await requireSchoolMember(transaction, group, uid);
      if (!live.exists || !attendance.exists) {
        throw new HttpsError('failed-precondition', 'Session records are missing');
      }
      // Legacy sessions exposed their token publicly. Never accept that token as proof of attendance.
      if (
        live.data().schemaVersion !== SCHEMA_VERSION ||
        attendance.data().schemaVersion !== SCHEMA_VERSION ||
        !secret.exists
      ) {
        throw new HttpsError(
          'failed-precondition',
          'Ask the instructor to start a new attendance session',
        );
      }
      if (!sameToken(data.qrToken, secret.data().qrToken))
        throw new HttpsError('permission-denied', 'Invalid QR token');
      if (record.exists) {
        const existing = record.data();
        const confirmedAt = timestampMillis(existing.checkedInAt);
        if (
          existing.uid !== uid ||
          existing.sessionId !== sessionId ||
          existing.groupId !== groupId ||
          confirmedAt === null ||
          existing.status !== 'present'
        ) {
          throw new HttpsError(
            'failed-precondition',
            'Attendance record requires administrator repair',
          );
        }
        // A lost response can be retried after the attendance window closes.
        // Current membership, the private token and the receipt identity still apply.
        return {
          success: true,
          alreadyJoined: true,
          checkedInAt: new Date(confirmedAt).toISOString(),
        };
      }
      if (live.data().active !== true || attendance.data().active !== true) {
        throw new HttpsError('failed-precondition', 'Session is not active');
      }
      const checkedInMillis = now();
      const expiresAt = timestampMillis(secret.data().qrExpiresAt);
      if (expiresAt === null || checkedInMillis >= expiresAt)
        throw new HttpsError('deadline-exceeded', 'QR code has expired');
      const checkedInAt = Timestamp.fromMillis(checkedInMillis);
      transaction.create(documents.record, {
        uid,
        sessionId,
        groupId,
        status: 'present',
        source: 'qr',
        checkedInAt,
        ...profileFields(membership),
      });
      transaction.update(documents.live, { attendeeCount: FieldValue.increment(1) });
      transaction.update(documents.attendance, { attendeeCount: FieldValue.increment(1) });
      return {
        success: true,
        alreadyJoined: false,
        checkedInAt: checkedInAt.toDate().toISOString(),
      };
    });
  }

  async function correctAttendanceRecord(request: CallableRequest) {
    const teacherUid = actor(request);
    const data = asRecord(request.data);
    const groupId = documentId(data.groupId, 'groupId');
    const sessionId = documentId(data.sessionId, 'sessionId');
    const studentUid = documentId(data.studentUid, 'studentUid');
    const requestId =
      data.requestId === undefined ? randomUUID() : documentId(data.requestId, 'requestId');
    if (teacherUid === studentUid)
      throw new HttpsError('permission-denied', 'Cannot correct your own record');
    const status = data.status;
    if (typeof status !== 'string' || !['present', 'late', 'absent', 'excused'].includes(status))
      throw new HttpsError('invalid-argument', 'A supported attendance status is required');
    const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
    if (reason.length < 6 || reason.length > 300)
      throw new HttpsError('invalid-argument', 'A reason between 6 and 300 characters is required');

    const group = db.collection('groups').doc(groupId);
    const attendance = group.collection('attendanceSessions').doc(sessionId);
    const record = attendance.collection('attendanceRecords').doc(studentUid);
    const correctionId = `correction_${createHash('sha256')
      .update(JSON.stringify([groupId, sessionId, teacherUid, requestId]))
      .digest('hex')}`;
    const correction = attendance.collection('attendanceCorrections').doc(correctionId);
    // 舊請求保留原本的識別方式；新版把核對過的版本一併納入重送識別。
    const requestHash = createHash('sha256')
      .update(JSON.stringify(data.expectedRevision === undefined
        ? [studentUid, status, reason]
        : [studentUid, status, reason, data.expectedRevision]))
      .digest('hex');

    return db.runTransaction(async (transaction: SessionTransaction) => {
      const [teacher, student, liveSnap, attendanceSnap, recordSnap, auditSnap, course, teacherAccount, studentAccount] =
        await transaction.getAll(
          group.collection('members').doc(teacherUid),
          group.collection('members').doc(studentUid),
          group.collection('liveSessions').doc(sessionId),
          attendance,
          record,
          correction,
          group,
          db.collection('users').doc(teacherUid),
          db.collection('users').doc(studentUid),
        );
      requireMember(teacher, true);
      const membership = requireMember(student);
      if (!['member', 'student'].includes(String(membership.role)))
        throw new HttpsError('permission-denied', 'Target must be an active student member');
      const schoolId = course.exists ? course.data().schoolId : null;
      if (
        !course.exists || course.data().type !== 'course' ||
        typeof schoolId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(schoolId)
      ) {
        throw new HttpsError('failed-precondition', 'A school-scoped course is required');
      }
      for (const account of [teacherAccount, studentAccount]) {
        if (account.exists && (
          account.data().accountDeletionInProgress === true ||
          account.data().status === 'deleted'
        )) {
          throw new HttpsError('permission-denied', 'Account is no longer available');
        }
      }
      // Admin SDK 會略過安全規則；學校成員資格若已撤銷，必須在這筆交易裡一併檢查，
      // 確認後才能新寫入或回傳已完成的更正結果。
      const schoolMembers = db.collection('schools').doc(schoolId).collection('members');
      const [teacherSchool, studentSchool] = await transaction.getAll(
        schoolMembers.doc(teacherUid), schoolMembers.doc(studentUid),
      );
      requireMember(teacherSchool);
      requireMember(studentSchool);
      if (
        !liveSnap.exists ||
        !attendanceSnap.exists ||
        liveSnap.data().schemaVersion !== SCHEMA_VERSION ||
        attendanceSnap.data().schemaVersion !== SCHEMA_VERSION ||
        liveSnap.data().groupId !== groupId ||
        attendanceSnap.data().groupId !== groupId ||
        liveSnap.data().sessionId !== sessionId ||
        attendanceSnap.data().sessionId !== sessionId ||
        typeof liveSnap.data().active !== 'boolean' ||
        liveSnap.data().active !== attendanceSnap.data().active
      ) {
        throw new HttpsError('failed-precondition', 'An active course record is required');
      }

      if (auditSnap.exists) {
        if (auditSnap.data().requestHash !== requestHash)
          throw new HttpsError('already-exists', 'Request ID already used for another correction');
        return {
          success: true,
          reused: true,
          status: auditSnap.data().nextStatus,
        };
      }

      // 學生還能簽到時，不要把狀態敲定成缺席或請假。
      if (liveSnap.data().active === true && ['absent', 'excused'].includes(status)) {
        throw new HttpsError('failed-precondition', 'Finish the attendance session before finalizing absence or leave');
      }
      const previous = recordSnap.exists ? recordSnap.data() : null;
      if (
        previous &&
        (previous.uid !== studentUid ||
          previous.groupId !== groupId ||
          previous.sessionId !== sessionId ||
          typeof previous.status !== 'string' ||
          !['present', 'late', 'absent', 'excused'].includes(previous.status))
      ) {
        throw new HttpsError(
          'failed-precondition',
          'Attendance record requires administrator repair',
        );
      }
      // 簽到憑證尚未建立與既有第 0 版必須區分，避免把剛完成的掃碼覆寫。
      const previousRevision = previous
        ? (previous.revision === undefined ? 0 : previous.revision)
        : null;
      if ((previous !== null && previousRevision === null) || (previousRevision !== null && (
        typeof previousRevision !== 'number' || !Number.isSafeInteger(previousRevision) ||
        previousRevision < 0 || previousRevision >= Number.MAX_SAFE_INTEGER
      ))) {
        throw new HttpsError('failed-precondition', 'Attendance revision requires administrator repair');
      }
      const expectedRevision = data.expectedRevision;
      if (expectedRevision !== undefined) {
        if (expectedRevision !== null && (
          typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0
        )) {
          throw new HttpsError('invalid-argument', 'Invalid attendance revision');
        }
        if (expectedRevision !== previousRevision) {
          throw new HttpsError('aborted', 'Attendance changed after review; reload before confirming');
        }
      }
      const nextRevision = (previousRevision ?? 0) + 1;
      const previousStatus = previous ? String(previous.status) : null;
      const wasPresent = previousStatus === 'present' || previousStatus === 'late';
      const isPresent = status === 'present' || status === 'late';
      const delta = Number(isPresent) - Number(wasPresent);
      const liveCount = liveSnap.data().attendeeCount;
      const attendanceCount = attendanceSnap.data().attendeeCount;
      if (
        typeof liveCount !== 'number' || typeof attendanceCount !== 'number' ||
        !Number.isSafeInteger(liveCount) ||
        !Number.isSafeInteger(attendanceCount) ||
        liveCount !== attendanceCount ||
        liveCount < 0 ||
        (delta < 0 && liveCount < 1)
      ) {
        throw new HttpsError('failed-precondition', 'Attendance counts require administrator repair');
      }
      const correctedAt = Timestamp.fromMillis(now());
      const oldMillis = timestampMillis(previous?.checkedInAt);
      const checkedInAt = isPresent
        ? Timestamp.fromMillis(wasPresent && oldMillis !== null ? oldMillis : correctedAt.toMillis())
        : null;
      const updatedRecord = {
        uid: studentUid,
        groupId,
        sessionId,
        status,
        source: 'manual',
        checkedInAt,
        correctedBy: teacherUid,
        correctedAt,
        revision: nextRevision,
        ...profileFields(membership),
      };
      if (recordSnap.exists) transaction.update(record, updatedRecord);
      else transaction.create(record, updatedRecord);
      if (delta !== 0) {
        transaction.update(attendance, { attendeeCount: FieldValue.increment(delta) });
        transaction.update(group.collection('liveSessions').doc(sessionId), {
          attendeeCount: FieldValue.increment(delta),
        });
      }
      transaction.create(correction, {
        requestHash,
        requestId,
        groupId,
        sessionId,
        studentUid,
        teacherUid,
        previousRevision,
        revision: nextRevision,
        previousStatus,
        nextStatus: status,
        reason,
        correctedAt,
      });
      return {
        success: true,
        reused: false,
        status,
        checkedInAt: checkedInAt ? checkedInAt.toDate().toISOString() : null,
      };
    });
  }

  return {
    startLiveSession,
    listActiveAttendanceSessions,
    endLiveSession,
    joinLiveSession,
    correctAttendanceRecord,
  };
}
