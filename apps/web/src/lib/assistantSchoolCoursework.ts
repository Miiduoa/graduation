import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import type { PersonalImportScope } from './personalImports';
import type { AssistantSchoolCourseworkSource } from './assistantCoursework';
import { createTronClassAgentClient } from './tronClassAgentClient';
import { createTronClassClient, TronClassRequestError } from './tronClassIntegrationClient';
import {
  captureTronClassSnapshotGuard,
  publishTronClassSnapshot,
  readTronClassSnapshot,
  type TronClassSnapshotScope,
} from './tronClassSnapshotContinuity';
import { tronClassHomeData } from './tronClassTodaySnapshot';

export type AssistantSchoolTask = {
  source: AssistantSchoolCourseworkSource;
  dueAt: string | null;
  submitted: boolean;
};

export type AssistantSchoolCoursework = {
  tasks: AssistantSchoolTask[];
  courseCount: number;
  error: string | null;
  binding?: { revision: string; grantVersion: string; fetchedAt: string };
};

const unavailable = (error: string): AssistantSchoolCoursework => ({ tasks: [], courseCount: 0, error });
const clean = (value: string) => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').slice(0, 500);

/**
 * Reuse the dated Today/classroom snapshot after fresh binding and Agent grant
 * checks. A direct coursework question with no fresh snapshot reads through
 * the permission-scoped school Agent and publishes into the same cache.
 */
export async function readAssistantSchoolCoursework(
  scope: PersonalImportScope,
  options: { context: string; signal: AbortSignal },
): Promise<AssistantSchoolCoursework | null> {
  if (!isProvidenceSchoolId(scope.schoolId)) return null;
  if (!/^platform:[^\s:][^\r\n]{0,199}$/.test(scope.owner) || !options.context.trim())
    throw new Error('請先確認登入帳號與校園，再查詢個人資料。');
  const snapshotScope: TronClassSnapshotScope = {
    kind: 'platform', accountId: scope.owner.slice(9), context: options.context, schoolId: 'pu',
  };
  const current = captureTronClassSnapshotGuard(snapshotScope);
  const assertActive = () => {
    options.signal.throwIfAborted();
    if (!current()) throw new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '學校課程連線已變更，請重新查詢。', 409);
  };
  try {
    assertActive();
    const connection = await createTronClassClient({ kind: 'platform', context: options.context }).status(options.signal);
    assertActive();
    if (!connection.connected || connection.schoolId !== 'pu' || !connection.revision)
      return unavailable('學校課程尚未連接，這次未能核對校方作業。');
    const connectionFresh = () => connection.expiresAt === null || Date.parse(connection.expiresAt) > Date.now();
    if (!connectionFresh()) return unavailable('學校課程連線已到期，請重新連接玩課雲。');
    let snapshot = readTronClassSnapshot(snapshotScope, connection);
    const agent = createTronClassAgentClient({ kind: 'platform', context: options.context });
    const grant = await agent.grant(options.signal, connection.revision);
    assertActive();
    if (grant.revision !== connection.revision)
      return unavailable('學校課程連線已變更，請重新查詢。');
    if (!grant.version || !grant.permissions.readCourseData)
      return unavailable('尚未開啟助理讀取 TronClass 課程的權限，這次未能核對作業。可到設定 → 助理權限的「TronClass 助理權限」開啟。');
    if (!snapshot) {
      if (!connectionFresh()) return unavailable('學校課程連線已到期，請重新連接玩課雲。');
      // This fixed read asks for all homework, including submitted records. The
      // server rechecks the account, grant and per-course roles before replying.
      const reply = await agent.ask({ question: '查詢 TronClass 作業', revision: connection.revision }, options.signal);
      assertActive();
      if (reply.revision !== connection.revision || reply.grantVersion !== grant.version ||
        !reply.capabilities.readCourseData)
        return unavailable('學校課程讀取權限已變更，請重新查詢。');
      if (reply.intent !== 'homework' || reply.selection !== null || !reply.snapshot)
        return unavailable('這次尚未取得完整的校方作業清單，請重新查詢。');
      if (!connectionFresh()) return unavailable('學校課程連線已到期，請重新連接玩課雲。');
      snapshot = reply.snapshot;
      publishTronClassSnapshot(snapshotScope, connection.revision, snapshot, 'all');
    }
    // A slow grant response cannot extend the snapshot or connection lifetime.
    const verified = readTronClassSnapshot(snapshotScope, connection);
    if (!verified || verified.fetchedAt !== snapshot.fetchedAt)
      return unavailable('學校課程資料已更新或過期，請重新查詢。');
    const students = new Map(verified.courses.filter(authorizedTronClassStudentCourse)
      .map(course => [course.id, course]));
    const projection = tronClassHomeData(verified);
    if (!projection.courses.length && (verified.courses.length || verified.homework.length))
      return unavailable('學校課程來源無法核對，請重新讀取。');
    return {
      tasks: verified.homework.flatMap(item => {
        const course = students.get(item.courseId);
        if (!course || (item.submitted !== true && item.submitted !== false) ||
          (item.deadline && parseTaipeiInstant(item.deadline) === null)) return [];
        return [{ source: {
          source: 'tronclass' as const, revision: verified.revision,
          courseId: item.courseId, homeworkId: item.id, kind: 'assignment' as const,
          title: clean(item.title), courseTitle: clean(course.name),
        }, dueAt: item.deadline, submitted: item.submitted }];
      }),
      courseCount: students.size,
      error: projection.tasksError ?? null,
      binding: { revision: verified.revision, grantVersion: grant.version, fetchedAt: verified.fetchedAt },
    };
  } catch (error) {
    options.signal.throwIfAborted();
    if (error instanceof TronClassRequestError && ['SIGN_IN_REQUIRED', 'SESSION_CHANGED'].includes(error.code)) throw error;
    return unavailable(error instanceof TronClassRequestError && error.code === 'TRONCLASS_BINDING_CHANGED'
      ? '學校課程連線已變更，請重新查詢。'
      : '學校課程資料暫時無法核對，這次未能確認校方作業。');
  }
}
