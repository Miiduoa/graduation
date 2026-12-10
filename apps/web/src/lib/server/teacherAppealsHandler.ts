import { createListTeacherAppealsHandler } from '../../../../../backend/functions/teacherAppeals.js';
import type { CallableRequest } from './groupInviteHandlers';

type TeacherAppealsHandler = (request: CallableRequest) => Promise<unknown>;
type TeacherAppealsFactory = (options: { db: unknown }) => TeacherAppealsHandler;

/** Same teacher-workbench list as Cloud Functions. Do not fork it. */
export function invokeListTeacherAppeals(request: CallableRequest, db: unknown): Promise<unknown> {
  return (createListTeacherAppealsHandler as TeacherAppealsFactory)({ db })(request);
}
