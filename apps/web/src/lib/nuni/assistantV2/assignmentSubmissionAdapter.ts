import { createHash } from 'node:crypto';
import { createCourseAccess } from '@campus/shared/src/courseAccessClient';
import type { CourseCandidate } from '@campus/shared/src/courseAccess';
import { createNuniClasses, parseNuniAssignment, type NuniAssignment, type NuniWorkspace } from '@campus/shared/src/nuni';
import { submitFirstNuniAssignment } from '@campus/shared/src/nuniAssignmentFirstSubmission';
import type { AssistantAssignmentSubmissionTask } from '@campus/shared/src/assistantAssignmentSubmission';
import {
  assignmentFilePlatformFromClasses, assignmentFileSubmitEnabled, createAssignmentFileService,
  type AssignmentFileActor,
} from '../assignmentFileService';
import {
  defaultAssignmentFileStores, resolveAssignmentFileStores, type AssignmentFileRuntimeStores,
} from '../assignmentFileStore';
import type { PlatformSession } from '../server';
import { fail, type Obj } from './contracts';
import { operationSignal } from './operation';
import {
  assignmentSubmissionArgs, assignmentSubmissionFingerprint, assertAssignmentSubmissionScope,
  assertFirstAssignmentSubmission, parseAssignmentSubmissionRequest,
  type AssignmentSubmissionAdapter, type AssignmentSubmissionSource,
} from './assignmentSubmission';

type Options = {
  session: PlatformSession; schoolId: string;
  account(): string;
  check(): void;
  request(path: string, input?: Obj): Promise<unknown>;
  classes: ReturnType<typeof createNuniClasses>;
  env?: Record<string, string | undefined>;
  stores?: AssignmentFileRuntimeStores;
  now?: () => number;
};
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** Uses the same persistent attachment/idempotency store and hydration as the course page. */
export function createAssignmentSubmissionAdapter(options: Options): AssignmentSubmissionAdapter {
  const env = options.env ?? process.env, now = options.now ?? Date.now;
  const base = assignmentFilePlatformFromClasses(options.classes);
  const access = createCourseAccess(options.request);
  const check = () => { options.check(); operationSignal()?.throwIfAborted(); };
  function context() {
    check();
    const secret = env.ASSIGNMENT_FILE_SIGNING_SECRET?.trim() || env.BFF_SESSION_SECRET?.trim();
    if (!secret || secret.length < 32) return fail('ASSIGNMENT_SUBMISSION_UNAVAILABLE', 503);
    const actor: AssignmentFileActor = { platformAccountId: options.account(), session: options.session };
    const stores = options.stores ?? (env.NODE_ENV === 'production'
      ? resolveAssignmentFileStores(env) : defaultAssignmentFileStores());
    return { secret, actor, stores };
  }
  async function course(workspaceId: string): Promise<CourseCandidate> {
    const value = await access.workspace(workspaceId, options.schoolId);
    check();
    if (value.status !== 'reviewed' || value.memberRole !== 'student' || !value.membershipActive)
      return fail('FORBIDDEN_SCOPE', 403);
    return value.course;
  }
  async function prior(stores: AssignmentFileRuntimeStores, account: string, assignmentId: string) {
    const [version, visible] = await Promise.all([
      stores.index.currentVersion(assignmentId, account), stores.index.listVisible(assignmentId, account),
    ]);
    check();
    return version !== null || visible.length > 0;
  }
  async function operation(stores: AssignmentFileRuntimeStores, actor: AssignmentFileActor,
    task: AssistantAssignmentSubmissionTask, mutationId?: string): Promise<AssignmentSubmissionSource['operation']> {
    if (!mutationId) return 'none';
    if (!/^av2_[a-f0-9]{32}$/.test(mutationId)) return fail('CONFIRMATION_INVALID', 409);
    const expected = sha(JSON.stringify({ workspaceId: task.workspaceId, assignmentId: task.assignmentId,
      body: task.body, fileIds: [] }));
    const [receipt, pending] = await Promise.all([
      stores.index.getIdempotency(actor.platformAccountId, mutationId),
      stores.index.getIdempotency(actor.platformAccountId, `submit-operation:${sha(mutationId)}`),
    ]);
    check();
    if ((receipt && receipt.hash !== expected) || (pending && pending.hash !== expected))
      return fail('IDEMPOTENCY_CONFLICT', 409);
    if (receipt) {
      const value = parseNuniAssignment(receipt.payload);
      if (value.id !== task.assignmentId || value.workspaceId !== task.workspaceId ||
          value.mySubmission?.platformAccountId !== actor.platformAccountId || value.mySubmission.body !== task.body)
        return fail('IDEMPOTENCY_CONFLICT', 409);
    }
    if (pending) {
      const value = pending.payload as { assignment?: { id?: unknown; workspaceId?: unknown }; text?: unknown } | null;
      if (!value || value.text !== task.body || value.assignment?.id !== task.assignmentId ||
          value.assignment.workspaceId !== task.workspaceId) return fail('IDEMPOTENCY_CONFLICT', 409);
    }
    return receipt ? 'confirmed' : pending ? 'pending' : 'none';
  }
  async function snapshot(task: AssistantAssignmentSubmissionTask, mutationId?: string) {
    const { secret, actor, stores } = context();
    if (!mutationId && !assignmentFileSubmitEnabled(env)) return fail('ASSIGNMENT_SUBMISSION_NOT_CONNECTED', 503);
    // Validate this school's reviewed membership before requesting private work.
    const reviewed = await course(task.workspaceId);
    if (!mutationId) {
      let capability: unknown;
      try { capability = await options.request(`class-workspaces/${task.workspaceId}/assignments/${task.assignmentId}/submit-first`); }
      catch (error) {
        if ((error as { status?: number }).status === 401) throw error;
        if ((error as { status?: number }).status === 404) return fail('ASSIGNMENT_SUBMISSION_NOT_CONNECTED', 503);
        return fail('ASSIGNMENT_SUBMISSION_UNAVAILABLE', 503);
      }
      const value = capability as Record<string, unknown> | null;
      if (!value || value.version !== 1 || value.atomicIfUnsubmitted !== true ||
          value.workspaceId !== task.workspaceId || value.assignmentId !== task.assignmentId)
        return fail('ASSIGNMENT_SUBMISSION_NOT_CONNECTED', 503);
    }
    const [workspace, raw] = await Promise.all([
      base.workspace(actor, task.workspaceId),
      base.assignment(actor, task.workspaceId, task.assignmentId),
    ]);
    check();
    const service = createAssignmentFileService({ platform: base, secret, stores, env });
    const [mySubmission, hasPriorSubmission, observed] = await Promise.all([
      service.hydrateSubmission(actor, workspace, raw, raw.mySubmission, actor.platformAccountId),
      prior(stores, actor.platformAccountId, task.assignmentId), operation(stores, actor, task, mutationId),
    ]);
    check();
    const source: AssignmentSubmissionSource = { platformAccountId: actor.platformAccountId,
      schoolId: options.schoolId, workspace, course: reviewed, assignment: { ...raw, mySubmission },
      hasPriorSubmission: hasPriorSubmission || raw.mySubmission !== null, operation: observed };
    assertAssignmentSubmissionScope(source, { account: options.account(), schoolId: options.schoolId }, task);
    return source;
  }
  return {
    read: (task, mutationId) => snapshot(parseAssignmentSubmissionRequest({ workspaceId: task.workspaceId,
      assignmentId: task.assignmentId, body: task.body }), mutationId),
    async submit(raw, mutationId, beforeDispatch) {
      const args = assignmentSubmissionArgs(raw), { secret, actor, stores } = context();
      if (!assignmentFileSubmitEnabled(env)) return fail('ASSIGNMENT_SUBMISSION_UNAVAILABLE', 503);
      let workspace: NuniWorkspace | undefined, reviewed: CourseCandidate | undefined, dispatched = false;
      const platform = {
        workspace: async () => {
          workspace = await base.workspace(actor, args.workspaceId);
          check();
          return workspace;
        },
        assignment: async () => {
          const assignment = await base.assignment(actor, args.workspaceId, args.assignmentId);
          check();
          if (!dispatched && (assignment.mySubmission || await prior(stores, actor.platformAccountId, args.assignmentId)))
            return fail('ASSIGNMENT_ALREADY_SUBMITTED', 409);
          return assignment;
        },
        submitText: async (_actor: AssignmentFileActor, workspaceId: string, assignmentId: string,
          body: string, idempotencyKey: string): Promise<NuniAssignment> => {
          check();
          if (workspaceId !== args.workspaceId || assignmentId !== args.assignmentId || body !== args.body ||
              idempotencyKey !== `${mutationId}:text` || !workspace) return fail('CONFIRMATION_INVALID', 409);
          const latestCourse = await course(workspaceId);
          const [assignment, hasPriorSubmission] = await Promise.all([
            base.assignment(actor, workspaceId, assignmentId),
            prior(stores, actor.platformAccountId, assignmentId),
          ]);
          reviewed = latestCourse;
          const source: AssignmentSubmissionSource = { platformAccountId: actor.platformAccountId,
            schoolId: options.schoolId, workspace, course: reviewed, assignment, hasPriorSubmission, operation: 'pending' };
          assertAssignmentSubmissionScope(source, { account: options.account(), schoolId: options.schoolId }, args);
          assertFirstAssignmentSubmission(source, now());
          if (assignmentSubmissionFingerprint(source) !== args.sourceFingerprint)
            return fail('ASSIGNMENT_SUBMISSION_CHANGED', 409);
          await beforeDispatch();
          check();
          dispatched = true;
          // The atomic API route is mandatory. Never fall back to the updating /submit endpoint.
          return submitFirstNuniAssignment(options.request, async () => options.account(),
            workspaceId, assignmentId, body, idempotencyKey);
        },
      };
      const service = createAssignmentFileService({ platform, secret, stores, env, now: () => new Date(now()) });
      await service.submitFiles(actor, args.workspaceId, args.assignmentId,
        { body: args.body, fileIds: [], idempotencyKey: mutationId });
      check();
      if (!workspace || !reviewed) return fail('EXECUTION_UNKNOWN', 503);
      // The command response is insufficient: read the authoritative current submission separately.
      const latest = await base.assignment(actor, args.workspaceId, args.assignmentId);
      const hydrated = await service.hydrateSubmission(actor, workspace, latest, latest.mySubmission, actor.platformAccountId);
      const observed = await operation(stores, actor, args, mutationId);
      check();
      return { platformAccountId: actor.platformAccountId, schoolId: options.schoolId, workspace, course: reviewed,
        assignment: { ...latest, mySubmission: hydrated }, hasPriorSubmission: latest.mySubmission !== null,
        operation: observed };
    },
  };
}
