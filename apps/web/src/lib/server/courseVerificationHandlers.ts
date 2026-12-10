import { FieldValue } from 'firebase-admin/firestore';
import { createCourseVerificationHandlers } from '../../../../../backend/functions/courseVerification.js';
import type { CallableRequest } from './groupInviteHandlers';

type CourseVerificationName = 'listCourseVerifications' | 'decideCourseVerification';

type CourseVerificationHandlers = {
  listCourseVerifications: (request: CallableRequest) => Promise<unknown>;
  decideCourseVerification: (request: CallableRequest) => Promise<unknown>;
};

type CourseVerificationFactory = (options: {
  db: unknown;
  FieldValue: typeof FieldValue;
}) => CourseVerificationHandlers;

/** Same list/decide logic as Cloud Functions. Do not fork it. */
export function invokeCourseVerification(
  name: CourseVerificationName,
  request: CallableRequest,
  db: unknown,
): Promise<unknown> {
  const handlers = (createCourseVerificationHandlers as CourseVerificationFactory)({
    db,
    FieldValue,
  });
  return handlers[name](request);
}
