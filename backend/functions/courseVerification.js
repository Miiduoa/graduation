'use strict';

/**
 * 課程認證（groups/{groupId}.verification）的伺服器端 callable。
 *
 * Firestore 規則不讓用戶端跨群組列出課程，也不讓用戶端寫 verification，
 * 所以 App 的課程認證畫面改由這裡列出與寫入：
 *   - listCourseVerifications：本校有效管理員列出本校的課程群組與認證狀態。
 *   - decideCourseVerification：核准（verified_teacher）或拒絕（rejected）。
 *
 * 授權：呼叫者必須是該校 membership role 為 admin、status 為 active 的成員，
 * 帳號不能停用或刪除中（authz.assertSchoolAdmin，與其他校方 callable 相同）。
 *
 * 前置條件比照平台課程認證（deploy/nuni-api/course-access/service.ts 的
 * decide()／checkTeacherApproval() 會回 409 的情況），換成 Firestore 群組的對應條件：
 *   - 狀態已被別人改過（COURSE_STATE_CHANGED）→ aborted / verification-state-changed
 *   - 不能審自己的申請（COURSE_SELF_REVIEW_FORBIDDEN）→ permission-denied / self-review-forbidden
 *   - 已有其他成員加入（COURSE_MEMBER_MIGRATION_REVIEW_REQUIRED）→ failed-precondition / course-members-joined
 *   - 建立者不再是有效擁有者（COURSE_AUTHORIZED_AFFILIATION_REQUIRED 的擁有者條件、
 *     申請者帳號必須有效）→ failed-precondition / course-owner-changed、course-owner-inactive
 * 平台的 section_id（正式開課班別）條件沒有對應：Firestore 課程群組沒有連到開課班別的欄位。
 *
 * 寫入是冪等的：目標狀態已經成立時不再寫入，回傳原本的 decidedBy／decidedAt。
 * decidedAt 一律用伺服器時間。
 */

const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue: AdminFieldValue } = require('firebase-admin/firestore');
const { createAuthzHelpers, isActiveSchoolMembership } = require('./authz');
const { isAccountUnavailable } = require('./accountLifecycle');

const VERIFICATION_STATUSES = ['unverified', 'verified_teacher', 'verified_org', 'rejected'];
const DECISIONS = {
  approve: { target: 'verified_teacher', from: ['unverified', 'rejected'], audit: 'verify_course' },
  reject: { target: 'rejected', from: ['unverified'], audit: 'reject_course' },
};
const LIST_LIMIT = 200;
const TEXT_MAX = 500;

/** 錯誤原因代碼；App 依此顯示說明。 */
const COURSE_VERIFICATION_REASONS = Object.freeze({
  notSchoolAdmin: 'not-school-admin',
  courseNotFound: 'course-not-found',
  selfReviewForbidden: 'self-review-forbidden',
  stateChanged: 'verification-state-changed',
  alreadyVerified: 'course-already-verified',
  membersJoined: 'course-members-joined',
  ownerChanged: 'course-owner-changed',
  ownerInactive: 'course-owner-inactive',
});

function identifier(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || value.includes('/')) {
    throw new HttpsError('invalid-argument', `Invalid ${name}`);
  }
  return value.trim();
}

function optionalText(value) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', 'Invalid text');
  const text = value.trim();
  if (text.length > TEXT_MAX) throw new HttpsError('invalid-argument', 'Text too long');
  return text || null;
}

function verificationStatus(group) {
  const status = group?.verification?.status;
  return VERIFICATION_STATUSES.includes(status) ? status : 'unverified';
}

function isoOrNull(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (Object.prototype.toString.call(value) === '[object Date]' && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
  }
  return null;
}

function stringOrNull(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** 回給 App 的欄位；不含加入碼或建立者 email。 */
function projectCourse(id, group) {
  const verification = group.verification || {};
  return {
    id,
    name: stringOrNull(group.name) ?? '（未命名課程）',
    description: stringOrNull(group.description),
    createdBy: stringOrNull(group.createdBy),
    createdAt: isoOrNull(group.createdAt),
    memberCount: Number.isSafeInteger(group.memberCount) ? group.memberCount : null,
    verification: {
      status: verificationStatus(group),
      decidedBy: stringOrNull(verification.decidedBy) ?? stringOrNull(verification.verifiedByUid),
      decidedAt: isoOrNull(verification.decidedAt) ?? isoOrNull(verification.verifiedAt),
      note: stringOrNull(verification.note),
      rejectionReason: stringOrNull(verification.rejectionReason),
    },
  };
}

function refuse(code, message, reason, extra = {}) {
  return new HttpsError(code, message, { reason, ...extra });
}

function createCourseVerificationHandlers({ db, FieldValue = AdminFieldValue }) {
  const { assertSchoolAdmin } = createAuthzHelpers(db);

  async function requireSchoolAdmin(schoolId, uid, transaction = null) {
    try {
      return await assertSchoolAdmin(schoolId, uid, transaction);
    } catch (error) {
      if (error?.code === 'permission-denied') {
        throw refuse(
          'permission-denied',
          '只有本校管理員可以處理課程認證。',
          COURSE_VERIFICATION_REASONS.notSchoolAdmin,
        );
      }
      throw error;
    }
  }

  function caller(request) {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', '請先登入。');
    return uid;
  }

  async function listCourseVerifications(request) {
    const uid = caller(request);
    const schoolId = identifier(request.data?.schoolId, 'schoolId');
    await requireSchoolAdmin(schoolId, uid);
    const snapshot = await db
      .collection('groups')
      .where('schoolId', '==', schoolId)
      .where('type', '==', 'course')
      .limit(LIST_LIMIT + 1)
      .get();
    const courses = snapshot.docs
      .slice(0, LIST_LIMIT)
      .map((doc) => projectCourse(doc.id, doc.data() || {}))
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    return { courses, truncated: snapshot.docs.length > LIST_LIMIT };
  }

  async function decideCourseVerification(request) {
    const uid = caller(request);
    const schoolId = identifier(request.data?.schoolId, 'schoolId');
    const groupId = identifier(request.data?.groupId, 'groupId');
    const decision = DECISIONS[request.data?.decision];
    if (!decision) throw new HttpsError('invalid-argument', 'Invalid decision');
    const expectedStatus = request.data?.expectedStatus;
    if (!VERIFICATION_STATUSES.includes(expectedStatus)) {
      throw new HttpsError('invalid-argument', 'Invalid expectedStatus');
    }
    const text = optionalText(request.data?.decision === 'approve' ? request.data?.note : request.data?.reason);

    const groupRef = db.collection('groups').doc(groupId);
    const auditRef = db.collection('schools').doc(schoolId).collection('adminLogs').doc();

    return db.runTransaction(async (tx) => {
      await requireSchoolAdmin(schoolId, uid, tx);
      const groupDoc = await tx.get(groupRef);
      const group = groupDoc.exists ? groupDoc.data() || {} : null;
      if (!group || group.type !== 'course' || group.schoolId !== schoolId) {
        throw refuse(
          'not-found',
          '找不到這門課，可能已刪除或不屬於本校。',
          COURSE_VERIFICATION_REASONS.courseNotFound,
        );
      }

      const current = verificationStatus(group);
      if (current === decision.target) {
        // 冪等：同樣的決定已經成立，不改寫原本的處理者與時間。
        const projected = projectCourse(groupId, group);
        return {
          success: true,
          groupId,
          status: current,
          alreadyDecided: true,
          decidedBy: projected.verification.decidedBy,
          decidedAt: projected.verification.decidedAt,
        };
      }
      if (current !== expectedStatus) {
        throw refuse(
          'aborted',
          '這門課的認證狀態已被更新，請重新整理後再處理。',
          COURSE_VERIFICATION_REASONS.stateChanged,
          { currentStatus: current },
        );
      }
      if (!decision.from.includes(current)) {
        throw refuse(
          'failed-precondition',
          '這門課已經通過認證，不能在這裡拒絕或改判。',
          COURSE_VERIFICATION_REASONS.alreadyVerified,
          { currentStatus: current },
        );
      }
      const creatorUid = stringOrNull(group.createdBy);
      if (creatorUid === uid) {
        throw refuse(
          'permission-denied',
          '不能認證自己建立的課程，請由另一位本校管理員處理。',
          COURSE_VERIFICATION_REASONS.selfReviewForbidden,
        );
      }

      if (decision === DECISIONS.approve) {
        if (!creatorUid) {
          throw refuse('failed-precondition', '找不到課程建立者。', COURSE_VERIFICATION_REASONS.ownerChanged);
        }
        const [ownerDoc, creatorSchoolDoc, creatorAccountDoc] = await tx.getAll(
          groupRef.collection('members').doc(creatorUid),
          db.collection('schools').doc(schoolId).collection('members').doc(creatorUid),
          db.collection('users').doc(creatorUid),
        );
        const owner = ownerDoc.exists ? ownerDoc.data() || {} : null;
        if (!owner || owner.status !== 'active' || owner.role !== 'owner') {
          throw refuse(
            'failed-precondition',
            '建立者已不是這門課的擁有者，不能認證。',
            COURSE_VERIFICATION_REASONS.ownerChanged,
          );
        }
        const creatorAccount = creatorAccountDoc.exists ? creatorAccountDoc.data() || {} : {};
        if (
          !creatorSchoolDoc.exists ||
          !isActiveSchoolMembership(creatorSchoolDoc.data(), schoolId) ||
          isAccountUnavailable(creatorAccount)
        ) {
          throw refuse(
            'failed-precondition',
            '建立者已不是本校的有效成員，或帳號已停用，不能認證。',
            COURSE_VERIFICATION_REASONS.ownerInactive,
          );
        }
        const activeMembers = await tx.get(
          groupRef.collection('members').where('status', '==', 'active').limit(2),
        );
        const others = activeMembers.docs.filter((doc) => doc.id !== creatorUid);
        if (others.length > 0) {
          throw refuse(
            'failed-precondition',
            '這門課已有其他成員加入，不能直接認證。',
            COURSE_VERIFICATION_REASONS.membersJoined,
          );
        }
      }

      tx.update(groupRef, {
        // 整個欄位換掉，不保留舊版用戶端寫入的 email 等欄位。
        verification: {
          status: decision.target,
          decidedBy: uid,
          decidedAt: FieldValue.serverTimestamp(),
          previousStatus: current,
          ...(decision === DECISIONS.approve ? { note: text } : { rejectionReason: text }),
        },
      });
      tx.create(auditRef, {
        action: decision.audit,
        details: `group=${groupId};from=${current};to=${decision.target}`,
        actorUid: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      return { success: true, groupId, status: decision.target, alreadyDecided: false };
    });
  }

  return { listCourseVerifications, decideCourseVerification };
}

module.exports = {
  COURSE_VERIFICATION_REASONS,
  createCourseVerificationHandlers,
};
