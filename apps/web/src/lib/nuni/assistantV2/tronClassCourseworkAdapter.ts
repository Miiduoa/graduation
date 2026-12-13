import 'server-only';
import { parseAssistantCourseworkIdentity } from '@campus/shared/src/assistantCourseworkFollowup';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import { createTronClassBindingService } from '../../server/tronClassBinding';
import { createTronClassAgentGrantService } from '../../server/tronClassAgentGrants';
import { createTronClassIntegrationReader } from '../../server/tronClassIntegrationSource';
import { verifyTronClassSchoolIdentity } from '../../server/tronClassSchoolIdentity';
import { canonicalizePuCampusAccount } from '../../server/puIdentity';
import { fail, hash, text, type Course, type Task, type TronClassCourseworkSource } from './contracts';

type Bindings = Pick<ReturnType<typeof createTronClassBindingService>, 'requireBinding' | 'assertCurrent' | 'refreshCookies'>;
type Grants = Pick<ReturnType<typeof createTronClassAgentGrantService>, 'require' | 'assertCurrent'>;
export type TronClassCourseworkDependencies = {
  bindings?: Bindings;
  grants?: Grants;
  read?: ReturnType<typeof createTronClassIntegrationReader>;
  identity?: typeof verifyTronClassSchoolIdentity;
  now?: () => number;
};
type Input = {
  schoolId: string;
  accountId: string;
  target: TronClassCourseworkSource;
  signal: AbortSignal;
  /** Refresh the platform session, not a caller-supplied account or school login. */
  revalidateAccount: () => Promise<void>;
};

/** Display courseRole is not a homework or planning grant. */
function courseAuthorizesStudentHomework(course: TronClassCourseSummary | undefined): boolean {
  return authorizedTronClassStudentCourse(course);
}

function selected(input: Input): { target: TronClassCourseworkSource; ownerKey: string } {
  input.signal.throwIfAborted();
  if (input.schoolId !== 'pu') return fail('FORBIDDEN_SCOPE', 403);
  if (!/^pa_[A-Za-z0-9_-]{1,160}$/.test(input.accountId)) return fail('UNAUTHENTICATED', 401);
  let target;
  try { target = parseAssistantCourseworkIdentity(input.target); } catch { return fail(); }
  if (target.source !== 'tronclass') return fail();
  return { target, ownerKey: `platform:${input.accountId}` };
}

/** Re-check the immutable school session and the exact consent version immediately before signing/writing. */
export async function assertTronClassCourseworkSourceCurrent(
  input: Input & { grantVersion: string }, dependencies: TronClassCourseworkDependencies = {},
): Promise<void> {
  const { target, ownerKey } = selected(input);
  if (!/^[a-f0-9]{32}$/.test(input.grantVersion)) return fail('COURSEWORK_UNAVAILABLE', 409);
  const bindings = dependencies.bindings ?? createTronClassBindingService();
  const grants = dependencies.grants ?? createTronClassAgentGrantService({ bindings });
  await input.revalidateAccount();
  input.signal.throwIfAborted();
  await bindings.assertCurrent(ownerKey, target.revision);
  input.signal.throwIfAborted();
  // The grant service checks the current binding row itself. Keep this last so
  // a revocation during the separate binding await cannot authorize a write.
  const grant = await grants.require(ownerKey, 'readCourseData', target.revision);
  input.signal.throwIfAborted();
  if (grant.permissions.readCourseData !== true) return fail('TRONCLASS_AGENT_PERMISSION_REQUIRED', 403);
  if (grant.revision !== target.revision || grant.version !== input.grantVersion)
    return fail('TRONCLASS_AGENT_PERMISSION_CHANGED', 409);
  const bound = await bindings.requireBinding(ownerKey, target.revision);
  input.signal.throwIfAborted();
  if (bound.schoolId !== 'pu' || bound.revision !== target.revision ||
      !Number.isSafeInteger(bound.userId) || bound.userId <= 0)
    return fail('TRONCLASS_BINDING_CHANGED', 409);
  const read = dependencies.read ?? createTronClassIntegrationReader({ bindings, now: dependencies.now });
  const snapshot = await read(ownerKey, {
    courseId: target.courseId,
    revision: target.revision,
    requireCompleteCourses: true,
    acceptCourseIndex: index => {
      const matches = index.courses.filter(course => course.id === target.courseId);
      return matches.length === 1 && courseAuthorizesStudentHomework(matches[0]);
    },
    include: { homework: false, announcements: false, materials: false },
  }, input.signal, {
    binding: bound,
    assertGrant: async () => {
      input.signal.throwIfAborted();
      await bindings.assertCurrent(ownerKey, target.revision, bound.userId);
      input.signal.throwIfAborted();
      await grants.assertCurrent(ownerKey, grant, 'readCourseData');
    },
  });
  if (snapshot.revision !== target.revision) return fail('TRONCLASS_BINDING_CHANGED', 409);
  if (snapshot.partial !== false || !Array.isArray(snapshot.errors) || snapshot.errors.length ||
      !Array.isArray(snapshot.courses))
    return fail('COURSEWORK_UNAVAILABLE', 502);
  const matches = snapshot.courses.filter(course => course.id === target.courseId);
  if (matches.length !== 1 || !courseAuthorizesStudentHomework(matches[0]))
    return fail('COURSEWORK_UNAVAILABLE', 403);
}

/**
 * One exact, read-only school source. No TC identifier is interpreted as a nuni
 * workspace and no school content is forwarded to a model or calendar record.
 */
export async function readTronClassCourseworkSource(
  input: Input, dependencies: TronClassCourseworkDependencies = {},
): Promise<{ course: Course; task: Task }> {
  const { course, tasks } = await readTronClassCourseworkBatch({ ...input, targets: [input.target] }, dependencies);
  return { course, task: tasks[0] };
}

/** Share one verified school/profile/feed snapshot, never independent reads per selected homework. */
export async function readTronClassCourseworkBatch(
  input: Omit<Input, 'target'> & { targets: readonly TronClassCourseworkSource[] },
  dependencies: TronClassCourseworkDependencies = {},
): Promise<{ course: Course; tasks: Task[] }> {
  if (!Array.isArray(input.targets) || input.targets.length < 1 || input.targets.length > 6) return fail();
  const targets = input.targets.map(target => selected({ ...input, target }).target);
  const target = targets[0];
  if (targets.some(item => item.courseId !== target.courseId || item.revision !== target.revision) ||
    new Set(targets.map(item => item.homeworkId)).size !== targets.length) return fail();
  const { ownerKey } = selected({ ...input, target });
  const bindings = dependencies.bindings ?? createTronClassBindingService();
  const grants = dependencies.grants ?? createTronClassAgentGrantService({ bindings });
  const now = dependencies.now ?? Date.now;
  await input.revalidateAccount();
  input.signal.throwIfAborted();
  const grant = await grants.require(ownerKey, 'readCourseData', target.revision);
  input.signal.throwIfAborted();
  if (grant.revision !== target.revision || !/^[a-f0-9]{32}$/.test(grant.version) ||
      grant.permissions.readCourseData !== true) return fail('TRONCLASS_AGENT_PERMISSION_REQUIRED', 403);
  const bound = await bindings.requireBinding(ownerKey, target.revision);
  input.signal.throwIfAborted();
  if (bound.schoolId !== 'pu' || bound.revision !== target.revision ||
      !Number.isSafeInteger(bound.userId) || bound.userId <= 0)
    return fail('TRONCLASS_BINDING_CHANGED', 409);
  const assertGrant = async () => {
    input.signal.throwIfAborted();
    await bindings.assertCurrent(ownerKey, target.revision, bound.userId);
    input.signal.throwIfAborted();
    await grants.assertCurrent(ownerKey, grant, 'readCourseData');
    input.signal.throwIfAborted();
  };
  await assertGrant();
  // The encrypted jar must still represent this bound student. Course lists or
  // an old home snapshot alone cannot prove the currently logged-in identity.
  const identity = await (dependencies.identity ?? verifyTronClassSchoolIdentity)(bound, {
    signal: input.signal, now,
  });
  input.signal.throwIfAborted();
  if (identity.schoolId !== 'pu' || identity.issuer !== 'https://tronclass.pu.edu.tw' ||
      identity.subject !== String(bound.userId) || identity.role !== 'student' ||
      !canonicalizePuCampusAccount(bound.account) ||
      canonicalizePuCampusAccount(identity.account) !== canonicalizePuCampusAccount(bound.account))
    return fail('COURSEWORK_UNAVAILABLE', 403);
  if (identity.updatedCookies) {
    await input.revalidateAccount();
    input.signal.throwIfAborted();
  }
  await assertGrant();
  if (identity.updatedCookies) {
    // Persist only this verified profile's rotation. The binding service compares
    // the original jar and identity so a late reply cannot overwrite a newer session.
    await bindings.refreshCookies(ownerKey, bound, identity.updatedCookies);
    input.signal.throwIfAborted();
    await assertGrant();
  }
  const read = dependencies.read ?? createTronClassIntegrationReader({ bindings, now });
  const snapshot = await read(ownerKey, {
    courseId: target.courseId,
    revision: target.revision,
    requireCompleteCourses: true,
    acceptCourseIndex: index => {
      const matches = index.courses.filter(course => course.id === target.courseId);
      return matches.length === 1 && courseAuthorizesStudentHomework(matches[0]);
    },
    include: { homework: true, announcements: false, materials: false },
  }, input.signal, {
    binding: identity.updatedCookies ? { ...bound, cookies: { ...identity.updatedCookies } } : bound,
    assertGrant,
  });
  input.signal.throwIfAborted();
  await assertGrant();
  await input.revalidateAccount();
  input.signal.throwIfAborted();
  await assertGrant();
  if (snapshot.revision !== target.revision) return fail('TRONCLASS_BINDING_CHANGED', 409);
  if (snapshot.partial !== false || !Array.isArray(snapshot.errors) || snapshot.errors.length ||
      !Array.isArray(snapshot.courses) || !Array.isArray(snapshot.homework))
    return fail('COURSEWORK_UNAVAILABLE', 502);
  const courses = snapshot.courses.filter(course => course.id === target.courseId);
  if (courses.length !== 1 || !courseAuthorizesStudentHomework(courses[0])) return fail('COURSEWORK_UNAVAILABLE', 403);
  const tasks = targets.map((selected): Task => {
    const matching = snapshot.homework.filter(task => task.courseId === selected.courseId && task.id === selected.homeworkId);
    if (matching.length !== 1) return fail('COURSEWORK_UNAVAILABLE', 403);
    const source = matching[0];
    if (typeof source.submitted !== 'boolean' || typeof source.description !== 'string' ||
        !(source.deadline === null || typeof source.deadline === 'string'))
      return fail('COURSEWORK_UNAVAILABLE', 502);
    return {
      id: String(selected.homeworkId), courseId: String(selected.courseId), kind: 'assignment',
      title: text(source.title, 1000), dueAt: source.deadline,
      // This feed does not prove that school submissions are closed. The known
      // deadline independently blocks new plans, including overdue work.
      state: 'open',
      submitted: source.submitted,
      courseworkSource: selected,
      courseworkGrantVersion: grant.version,
      courseworkContentHash: hash({ description: source.description, courseName: courses[0].name }),
    };
  });
  return {
    course: { id: String(target.courseId), title: text(courses[0].name, 1000) },
    tasks,
  };
}
