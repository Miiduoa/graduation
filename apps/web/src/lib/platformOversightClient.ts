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
  const result = nuniRecord(
    await adminRequest(`oversight/announcements/${encodeURIComponent(input.schoolId)}`, context, {
      announcementId: input.announcementId ?? null,
      title: input.title,
      body: input.body ?? '',
      source: input.source ?? '',
      pinned: input.pinned === true,
    }),
  );
  if (result.success !== true || typeof result.announcementId !== 'string') {
    throw new Error('Announcement save not confirmed');
  }
  return { success: true, announcementId: result.announcementId };
}

export async function hideOperatorAnnouncement(
  context: string,
  input: { schoolId: string; announcementId: string },
): Promise<void> {
  const result = nuniRecord(
    await adminRequest(
      `oversight/announcements/${encodeURIComponent(input.schoolId)}/${encodeURIComponent(input.announcementId)}/delete`,
      context,
      {},
    ),
  );
  if (result.success !== true) throw new Error('Announcement delete not confirmed');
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
};

function rethrowCourseError(error: unknown): never {
  if (error instanceof NuniError && COURSE_REASONS[error.code]) {
    throw Object.assign(new Error(error.code), {
      code: error.status === 404 ? 'not-found' : 'failed-precondition',
      details: { reason: COURSE_REASONS[error.code] },
    });
  }
  throw error;
}

export async function decideOperatorCourseVerification(
  context: string,
  input: CourseVerificationDecisionInput,
): Promise<CourseVerificationDecisionResult> {
  try {
    const result = nuniRecord(
      await adminRequest(
        `oversight/course-verifications/${encodeURIComponent(input.schoolId)}/${encodeURIComponent(input.groupId)}/decision`,
        context,
        {
          decision: input.decision,
          expectedStatus: input.expectedStatus,
          note: input.note ?? null,
          reason: input.reason ?? null,
        },
      ),
    );
    if (result.success !== true || result.groupId !== input.groupId) {
      throw new Error('invalid-receipt');
    }
    return result as CourseVerificationDecisionResult;
  } catch (error) {
    rethrowCourseError(error);
  }
}
