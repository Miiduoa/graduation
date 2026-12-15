import { NuniError } from '@campus/shared/src/nuni';
import { adminRequest } from '@/features/admin/api';
import type { Announcement } from '@/lib/firebase';
import type {
  UpsertSchoolAnnouncementInput,
  UpsertSchoolAnnouncementResult,
} from '@/lib/schoolAnnouncementsAdmin';
import type {
  CourseVerificationDecisionInput,
  CourseVerificationDecisionResult,
  CourseVerificationList,
} from '@campus/shared/src/courseVerification';
import { nuniRecord } from '@campus/shared/src/nuni';
import { parseAnnouncements, parseCourseVerifications } from '@/features/admin/contentModeration';

const pendingKeys = new Map<string, string>();

export function operatorMutationKey(signature: string): string {
  const existing = pendingKeys.get(signature);
  if (existing) return existing;
  const next = crypto.randomUUID();
  pendingKeys.set(signature, next);
  return next;
}

export function clearOperatorMutationKey(signature: string) {
  pendingKeys.delete(signature);
}

async function withIdempotencyKey<T>(
  signature: string,
  send: (idempotencyKey: string) => Promise<T>,
): Promise<T> {
  return send(operatorMutationKey(signature));
}

export async function listOperatorAnnouncements(
  context: string,
  schoolId: string,
): Promise<Announcement[]> {
  const items = parseAnnouncements(
    await adminRequest(`oversight/announcements?tenantId=${encodeURIComponent(schoolId)}`, context),
  );
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    body: item.body,
    summary: item.body,
    publishedAt: item.publishedAt ?? '',
    source: item.source ?? undefined,
    pinned: item.pinned,
    schoolId: item.schoolId,
  }));
}

export async function upsertOperatorAnnouncement(
  context: string,
  input: UpsertSchoolAnnouncementInput,
): Promise<UpsertSchoolAnnouncementResult> {
  const signature = `announcement-upsert:${input.schoolId}:${input.announcementId ?? 'new'}`;
  const result = nuniRecord(
    await withIdempotencyKey(signature, (idempotencyKey) =>
      adminRequest(`oversight/announcements/${encodeURIComponent(input.schoolId)}`, context, {
        announcementId: input.announcementId ?? null,
        title: input.title,
        body: input.body ?? '',
        source: input.source ?? '',
        pinned: input.pinned === true,
        idempotencyKey,
      }),
    ),
  );
  if (result.success !== true || typeof result.announcementId !== 'string') {
    throw new Error('Announcement save not confirmed');
  }
  clearOperatorMutationKey(signature);
  return { success: true, announcementId: result.announcementId };
}

export async function hideOperatorAnnouncement(
  context: string,
  input: { schoolId: string; announcementId: string },
): Promise<void> {
  const signature = `announcement-hide:${input.schoolId}:${input.announcementId}`;
  const result = nuniRecord(
    await withIdempotencyKey(signature, (idempotencyKey) =>
      adminRequest(
        `oversight/announcements/${encodeURIComponent(input.schoolId)}/${encodeURIComponent(input.announcementId)}/delete`,
        context,
        { idempotencyKey },
      ),
    ),
  );
  if (result.success !== true) throw new Error('Announcement delete not confirmed');
  clearOperatorMutationKey(signature);
}

export async function listOperatorCourseVerifications(
  context: string,
  schoolId: string,
): Promise<CourseVerificationList> {
  const courses = parseCourseVerifications(
    await adminRequest(
      `oversight/course-verifications?tenantId=${encodeURIComponent(schoolId)}`,
      context,
    ),
  );
  return { courses, truncated: courses.length >= 200 };
}

const COURSE_REASONS: Record<string, string> = {
  COURSE_NOT_FOUND: 'course-not-found',
  COURSE_STATE_CHANGED: 'verification-state-changed',
  COURSE_ALREADY_VERIFIED: 'course-already-verified',
  COURSE_OWNER_CHANGED: 'course-owner-changed',
  COURSE_OWNER_INACTIVE: 'course-owner-inactive',
  COURSE_MEMBERS_JOINED: 'course-members-joined',
  COURSE_SELF_REVIEW_FORBIDDEN: 'self-review-forbidden',
};

function rethrowCourseError(error: unknown): never {
  if (error instanceof NuniError && COURSE_REASONS[error.code]) {
    throw Object.assign(new Error(error.code), {
      code: error.status === 404 ? 'not-found' : error.status === 403 ? 'permission-denied' : 'failed-precondition',
      details: { reason: COURSE_REASONS[error.code] },
    });
  }
  throw error;
}

export async function decideOperatorCourseVerification(
  context: string,
  input: CourseVerificationDecisionInput,
): Promise<CourseVerificationDecisionResult> {
  const signature = `course-decide:${input.schoolId}:${input.groupId}:${input.decision}`;
  try {
    const result = nuniRecord(
      await withIdempotencyKey(signature, (idempotencyKey) =>
        adminRequest(
          `oversight/course-verifications/${encodeURIComponent(input.schoolId)}/${encodeURIComponent(input.groupId)}/decision`,
          context,
          {
            decision: input.decision,
            expectedStatus: input.expectedStatus,
            note: input.note ?? null,
            reason: input.reason ?? null,
            idempotencyKey,
          },
        ),
      ),
    );
    if (result.success !== true || result.groupId !== input.groupId) {
      throw new Error('invalid-receipt');
    }
    clearOperatorMutationKey(signature);
    return result as CourseVerificationDecisionResult;
  } catch (error) {
    rethrowCourseError(error);
  }
}
