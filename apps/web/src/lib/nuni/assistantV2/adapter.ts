import { createNuniFoodClient } from '@campus/shared/src/nuniFood';
import { isWebOnlineOrderingEnabled } from '../../onlineOrdering';
import { operationSignal } from './operation';
import { createCourseAccess } from '@campus/shared/src/courseAccessClient';
import { createNuniClasses, parseNuniPrincipal } from '@campus/shared/src/nuni';
import {
  parsePersonalImportSnapshot,
  PERSONAL_IMPORT_SYNC_BODY_LIMIT,
  validatePersonalImportSyncRecords,
} from '@campus/shared/src/imports/sync';
import { createTransitService } from '../../transit-server';
import { apiOrigin, boundedJson, type PlatformSession } from '../server';
import { readPlatformAssistantPermissions } from '../platformAssistantPermissionStore';
import { executePublicCourseOperation } from '../../server/publicCourseOperations';
import { resolvePublicCourseOperation } from '@campus/shared/src/publicCourseOperations';
import { hasPublicCourseFilters } from '@campus/shared/src/publicCourseFilters';
import { parsePublicCourseArguments, publicCourseArguments, PUBLIC_COURSE_TOOL_TIMEOUT_MS } from './publicCourses';
import { bounded, id, object, V2Error, type Adapter, type Obj } from './contracts';
import { readPublicCampus } from './publicCampusAdapter';
import { readPublicEvent } from './publicEventAdapter';
import { parsePublicEventTarget } from './publicEvent';
import { readLostFound } from './lostFoundAdapter';
import { parseCampusMapArguments } from './campusMap';
import { readCampusMap } from './campusMapAdapter';
import { readPublicSocial } from './publicSocialAdapter';
import { readTeachingOverview } from './teacherWorkspaceAdapter';
import { readMerchantOverview } from './merchantWorkspaceAdapter';
import { createAssignmentSubmissionAdapter } from './assignmentSubmissionAdapter';
import { TRONCLASS_DUE_WORK_SOURCE_TIMEOUT_MS } from './tronClassDueWork';
import { isTronClassIntegrationEnabled } from '../../tronClassIntegrationEnabled';
function rows(raw: unknown, key: string, limit = 5): Obj[] {
  const v = object(raw);
  if (!Array.isArray(v[key])) throw new V2Error(502, 'INVALID_RESPONSE');
  return (v[key] as unknown[]).slice(0, limit).map((v) => object(v));
}
const value = (v: unknown, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
export function createAdapter(session: PlatformSession, schoolId: string, signal: AbortSignal) {
  let apiCalls = 0;
  const request = async (
    path: string,
    input?: Obj,
    query?: Record<string, string>,
    isPublic = false,
  ) => {
    signal.throwIfAborted();
    operationSignal()?.throwIfAborted();
    if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
    if (!/^[A-Za-z0-9/_-]+$/.test(path)) throw new V2Error(422, 'INVALID_INPUT');
    const local = AbortSignal.any([
      signal,
      ...(operationSignal() ? [operationSignal()!] : []),
      AbortSignal.timeout(4000),
    ]);
    return bounded(
      async () => {
        const response = await fetch(
          `${apiOrigin()}/${isPublic ? 'v1/public/' : 'v1/auth/platform/'}${path}${query ? '?' + new URLSearchParams(query) : ''}`,
          {
            method: input ? 'POST' : 'GET',
            cache: 'no-store',
            redirect: 'error',
            signal: local,
            headers: {
              Accept: 'application/json',
              ...(!isPublic ? { Authorization: 'Platform ' + session.sessionHandle } : {}),
              ...(input ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(input ? { body: JSON.stringify(input) } : {}),
          },
        );
        const data = await boundedJson(
          response,
          path.startsWith('personal-imports') ? PERSONAL_IMPORT_SYNC_BODY_LIMIT : 262144,
        );
        if (!response.ok) {
          const error = object(data).error;
          const code =
            typeof error === 'string'
              ? error
              : error && typeof error === 'object'
                ? (error as Obj).code
                : '';
          throw new V2Error(
            response.status,
            typeof code === 'string' && /^[A-Z_]{1,80}$/.test(code) ? code : 'UPSTREAM_UNAVAILABLE',
          );
        }
        return data;
      },
      local,
      4000,
    );
  };
  let verifiedPrincipal: ReturnType<typeof parseNuniPrincipal> | undefined;
  const courseworkAccount = () => {
    const expectedAccount = verifiedPrincipal?.platformAccountId;
    const active = AbortSignal.any([signal, ...(operationSignal() ? [operationSignal()!] : [])]);
    const check = () => {
      active.throwIfAborted();
      if (!expectedAccount || !verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      if (verifiedPrincipal.platformAccountId !== expectedAccount) throw new V2Error(401, 'SESSION_CHANGED');
      if (schoolId !== 'pu') throw new V2Error(403, 'FORBIDDEN_SCOPE');
    };
    check();
    return {
      accountId: expectedAccount!, signal: active,
      revalidateAccount: async () => {
        check();
        try {
          const current = parseNuniPrincipal(await request('sessions/current'));
          check();
          if (current.platformAccountId !== expectedAccount) throw new V2Error(401, 'SESSION_CHANGED');
          verifiedPrincipal = current;
        } catch (error) {
          verifiedPrincipal = undefined;
          throw error;
        }
      },
    };
  };
  const classes = createNuniClasses(
    (path, input, query) => request(path, input, query),
    async () => {
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      return verifiedPrincipal.platformAccountId;
    },
  );
  const transit = createTransitService({
    credentials: () => ({
      clientId: process.env.TDX_CLIENT_ID,
      clientSecret: process.env.TDX_CLIENT_SECRET,
    }),
    fetcher: async (url, init) => {
      if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
      return fetch(url, {
        ...init,
        signal: AbortSignal.any([
          signal,
          ...(init?.signal ? [init.signal] : []),
          ...(operationSignal() ? [operationSignal()!] : []),
          AbortSignal.timeout(4000),
        ]),
        redirect: 'error',
      });
    },
  });
  function scopedRealm(r: Obj) {
    const tenantId = id(r.tenantId);
    if (typeof r.schoolId === 'string') return { tenantId, schoolId: id(r.schoolId) };
    try {
      const map = object(JSON.parse(process.env.CAMPUS_ASSISTANT_V2_REALM_MAP || '{}'));
      const tenants = map[schoolId];
      if (
        Array.isArray(tenants) &&
        tenants.length <= 20 &&
        tenants.every((t) => typeof t === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(t)) &&
        tenants.includes(tenantId)
      )
        return { tenantId, schoolId };
    } catch {
      /* Missing mapping cannot authorize a school scope. */
    }
    return { tenantId };
  }
  const food = createNuniFoodClient((path, input, query) => request(path, input, query));
  const adapter: Adapter = {
    assignmentSubmission: createAssignmentSubmissionAdapter({ session, schoolId, classes, request,
      account: () => {
        if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
        return verifiedPrincipal.platformAccountId;
      },
      check: () => {
        signal.throwIfAborted();
        operationSignal()?.throwIfAborted();
        if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      },
    }),
    permissions: async () => {
      signal.throwIfAborted();
      operationSignal()?.throwIfAborted();
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      const state = await readPlatformAssistantPermissions(verifiedPrincipal.platformAccountId);
      signal.throwIfAborted();
      operationSignal()?.throwIfAborted();
      if (state.accountId !== verifiedPrincipal.platformAccountId) throw new V2Error(403, 'FORBIDDEN_SCOPE');
      return state.permissions;
    },
    food: {
      onlineEnabled: () => isWebOnlineOrderingEnabled(),
      enabled: () => isWebOnlineOrderingEnabled(),
      // Existing createOrder always creates awaiting_payment; never invoke it here.
      paymentRequired: false,
      locations: (tenant) => food.listLocations(tenant, { limit: 5 }),
      menu: (tenant, location) => food.getMenu(tenant, location),
      submit: async (cart, mutationId) => {
          const quote = await food.createQuote(cart.tenantId, {
            locationId: cart.locationId,
            requestedPickupAt: cart.requestedPickupAt,
            items: cart.items.map((item) => ({
              menuItemId: item.menuItemId,
              quantity: item.quantity,
              ...(item.selectedOptionIds?.length ? { selectedOptionIds: item.selectedOptionIds } : {}),
              ...(item.customerNote ? { customerNote: item.customerNote } : {}),
            })),
          });
          const order = await food.createOrder(cart.tenantId, { quoteId: quote.id, idempotencyKey: mutationId });
          return { ...order, quoteId: quote.id, total: quote.total };
        },
    },
    simulation: false,
    personalProfile: async () => {
      if (schoolId !== 'pu') return {
        source: 'tronclass', schoolId, checkedAt: new Date().toISOString(), status: 'unavailable', reason: 'unsupported_school',
      };
      const context = courseworkAccount();
      const { readPersonalProfile } = await import('./personalProfileAdapter');
      return readPersonalProfile({ ...context, schoolId });
    },
    remainingApiCalls: () => Math.max(0, 12 - apiCalls),
    publicCourses: async (requested) => {
      const search = parsePublicCourseArguments(publicCourseArguments(requested));
      const active = AbortSignal.any([signal, ...(operationSignal() ? [operationSignal()!] : [])]);
      active.throwIfAborted();
      if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
      const version = hasPublicCourseFilters(search.filters ?? {}) ? 2 : 1;
      const operation = resolvePublicCourseOperation(search.schoolId, version)!;
      // Only the public query enters this shared cache. Never pass the account,
      // private campus, session, history, headers or a caller-controlled URL.
      const result = await bounded(() => executePublicCourseOperation(operation.id,
        { query: search.query, ...search.filters }, version), active, PUBLIC_COURSE_TOOL_TIMEOUT_MS);
      active.throwIfAborted();
      return result;
    },
    publicCampus: async (kind, limit) => {
      const active = AbortSignal.any([signal, ...(operationSignal() ? [operationSignal()!] : [])]);
      active.throwIfAborted();
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      if (!['announcements', 'events'].includes(kind) || !Number.isInteger(limit) || limit < 1 || limit > 5 ||
          !/^[a-z0-9][a-z0-9-]{0,79}$/.test(schoolId) || schoolId === 'personal')
        throw new V2Error(422, 'INVALID_INPUT');
      return bounded(async (child) => {
        const check = () => {
          child.throwIfAborted();
          active.throwIfAborted();
          if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
        };
        const { publicCampusFirestore } = await import('../../server/publicCampusFirestore');
        check();
        const db = publicCampusFirestore();
        return readPublicCampus({ kind, schoolId, limit, guard: {
          db,
          beforeRead() {
            check();
            if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
          },
          afterRead: check,
        } });
      }, active, 4000);
    },
    campusMap: async (requested) => {
      const args = parseCampusMapArguments(requested);
      const active = AbortSignal.any([signal, ...(operationSignal() ? [operationSignal()!] : [])]);
      active.throwIfAborted();
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(schoolId) || schoolId === 'personal')
        throw new V2Error(422, 'INVALID_INPUT');
      return bounded(async (child) => {
        const check = () => {
          child.throwIfAborted();
          active.throwIfAborted();
          if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
        };
        const { publicCampusFirestore } = await import('../../server/publicCampusFirestore');
        check();
        let db: ReturnType<typeof publicCampusFirestore> | undefined;
        try { db = publicCampusFirestore(); }
        catch { check(); }
        // The map's reviewed bundled snapshot stays useful when its anonymous
        // source is not configured. Its reader keeps that coverage explicit.
        return readCampusMap({ schoolId, args, guard: {
          db,
          beforeRead() {
            check();
            if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
          },
          afterRead: check,
        } });
      }, active, 4000);
    },
    publicEvent: async (requested) => {
      const target = parsePublicEventTarget(requested);
      if (target.schoolId !== schoolId) throw new V2Error(403, 'FORBIDDEN_SCOPE');
      const active = AbortSignal.any([signal, ...(operationSignal() ? [operationSignal()!] : [])]);
      active.throwIfAborted();
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      return bounded(async (child) => {
        const check = () => {
          child.throwIfAborted();
          active.throwIfAborted();
          if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
        };
        const { publicCampusFirestore } = await import('../../server/publicCampusFirestore');
        check();
        return readPublicEvent({ target, guard: {
          db: publicCampusFirestore(),
          beforeRead() {
            check();
            if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
          },
          afterRead: check,
        } });
      }, active, 4000);
    },
    lostFound: async (args) => {
      signal.throwIfAborted();
      operationSignal()?.throwIfAborted();
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      const expectedAccount = verifiedPrincipal.platformAccountId;
      const result = await readLostFound(schoolId, args, async (path, input) => {
        try { return await request(path, input); }
        catch (error) {
          if ((error as { status?: number }).status !== 401) throw error;
          // Older deployments route unknown platform paths to school auth.
          // Probe this exact session once; never repeat the list operation or
          // adopt a different account into the original task's binding.
          let current: ReturnType<typeof parseNuniPrincipal>;
          try { current = parseNuniPrincipal(await request('sessions/current')); }
          catch (probeError) {
            signal.throwIfAborted();
            operationSignal()?.throwIfAborted();
            const failure = probeError as { status?: number; code?: string };
            if (failure.status === 401) {
              verifiedPrincipal = undefined;
              throw probeError;
            }
            if ([429, 499, 504].includes(failure.status || 0) ||
                ['API_BUDGET_EXCEEDED', 'TOOL_TIMEOUT', 'DEADLINE_EXCEEDED', 'ABORTED'].includes(failure.code || ''))
              throw probeError;
            throw new V2Error(503, 'SERVICE_UNAVAILABLE');
          }
          if (current.platformAccountId !== expectedAccount) {
            verifiedPrincipal = undefined;
            throw new V2Error(401, 'SESSION_CHANGED');
          }
          throw new V2Error(503, 'LOST_FOUND_UNAVAILABLE');
        }
      });
      signal.throwIfAborted();
      operationSignal()?.throwIfAborted();
      return result;
    },
    publicSocial: async (args) => {
      signal.throwIfAborted();
      operationSignal()?.throwIfAborted();
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      const expectedAccount = verifiedPrincipal.platformAccountId;
      const result = await readPublicSocial(schoolId, args, (path, input, query) => request(path, input, query));
      signal.throwIfAborted();
      operationSignal()?.throwIfAborted();
      if (verifiedPrincipal?.platformAccountId !== expectedAccount) throw new V2Error(401, 'SESSION_CHANGED');
      return result;
    },
    assignmentReviewQueue: async workspaceId => {
      if (!verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
      return createCourseAccess(request).assignmentReviewQueue(workspaceId, schoolId);
    },
    teachingOverview: async (args) => {
      const expectedAccount = verifiedPrincipal?.platformAccountId;
      const check = () => {
        signal.throwIfAborted();
        operationSignal()?.throwIfAborted();
        if (!expectedAccount || !verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
        if (verifiedPrincipal.platformAccountId !== expectedAccount) throw new V2Error(401, 'SESSION_CHANGED');
      };
      check();
      const result = await readTeachingOverview({ schoolId, args, request, accountId: expectedAccount!,
        guard: { beforeRead: check, afterRead: check }, remainingApiCalls: () => Math.max(0, 12 - apiCalls) });
      check();
      return result;
    },
    merchantOverview: async (args, expectedTarget) => {
      const expectedAccount = verifiedPrincipal?.platformAccountId;
      const guard = () => {
        signal.throwIfAborted();
        operationSignal()?.throwIfAborted();
        if (!expectedAccount || !verifiedPrincipal) throw new V2Error(401, 'UNAUTHENTICATED');
        if (verifiedPrincipal.platformAccountId !== expectedAccount) throw new V2Error(401, 'SESSION_CHANGED');
      };
      guard();
      const result = await readMerchantOverview({ schoolId, args, request, scopedRealm, guard, expectedTarget });
      guard();
      return result;
    },
    ledger: async () =>
      parsePersonalImportSnapshot(await request('personal-imports/read', { schoolId }), schoolId),
    tronClassCoursework: async (target) => {
      const context = courseworkAccount();
      // The school reader bounds its own pagination, reads and cancellation.
      if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
      const { readTronClassCourseworkSource } = await import('./tronClassCourseworkAdapter');
      context.signal.throwIfAborted();
      return readTronClassCourseworkSource({ ...context, schoolId, target });
    },
    tronClassCourseworkBatch: async (targets) => {
      const context = courseworkAccount();
      if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
      const { readTronClassCourseworkBatch } = await import('./tronClassCourseworkAdapter');
      context.signal.throwIfAborted();
      return readTronClassCourseworkBatch({ ...context, schoolId, targets });
    },
    assertTronClassCourseworkCurrent: async (target, grantVersion) => {
      const context = courseworkAccount();
      const { assertTronClassCourseworkSourceCurrent } = await import('./tronClassCourseworkAdapter');
      context.signal.throwIfAborted();
      return assertTronClassCourseworkSourceCurrent({ ...context, schoolId, target, grantVersion });
    },
    tronClassOverview: async (args) => {
      const context = courseworkAccount();
      if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
      const { readTronClassOverview } = await import('./tronClassOverviewAdapter');
      context.signal.throwIfAborted();
      return readTronClassOverview({ ...context, args });
    },
    tronClassDueWork: async () => {
      const context = courseworkAccount();
      if (!isTronClassIntegrationEnabled()) return {
        source: 'tronclass', tasks: [], partial: true, unqueried: [], href: '/tronclass', unavailable: 'unavailable',
      };
      if (++apiCalls > 12) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
      const { readTronClassDueWork } = await import('./tronClassOverviewAdapter');
      return bounded(child => readTronClassDueWork({ ...context, signal: child }),
        context.signal, TRONCLASS_DUE_WORK_SOURCE_TIMEOUT_MS);
    },
    workloadCourse: async (courseId) => {
      // This endpoint verifies the active workspace, active membership, approved
      // student request and school directory in one transaction. It does not
      // authorize through a client selection or a truncated list of courses.
      const receipt = await createCourseAccess(request).workspace(courseId, schoolId);
      return receipt.status === 'reviewed' && receipt.memberRole === 'student'
        ? { id: receipt.workspaceId, title: receipt.course.title }
        : null;
    },
    course: async (courseId) => {
      const active = (await classes.list()).some((course) =>
        course.id === courseId && course.state === 'active' && course.memberRole === 'student');
      if (!active) return null;
      const receipt = await createCourseAccess(request).workspace(courseId, schoolId);
      return receipt.status === 'reviewed' && receipt.memberRole === 'student'
        ? { id: receipt.workspaceId, title: receipt.course.title }
        : null;
    },
    courses: async (options) => {
      const candidates = (await classes.list()).filter(
        (course) => course.state === 'active' && course.memberRole === 'student',
      );
      // Discovery needs one scope receipt per course, followed by work only for
      // the selected course. Bulk coursework reserves both activity reads for
      // every selected course. Sharing the bulk limit hid all later courses
      // even when the user only wanted to select one course's materials.
      const reserve = options?.reserveApiCalls ?? 0;
      if (!Number.isInteger(reserve) || reserve < 0 || reserve > 10) throw new V2Error(422, 'INVALID_INPUT');
      const remaining = Math.max(0, 12 - apiCalls - reserve);
      const limit = options?.purpose === 'catalog'
        ? Math.max(0, remaining - 2)
        : Math.floor(remaining / 3);
      const access = createCourseAccess(request);
      const checked = await Promise.all(
        candidates.slice(0, limit).map(async ({ id }) => {
          try {
            const receipt = await access.workspace(id, schoolId);
            return receipt.status === 'reviewed' && receipt.memberRole === 'student'
              ? { id, title: receipt.course.title }
              : null;
          } catch (error) {
            if ((error as { status?: number }).status === 404) return null;
            throw error;
          }
        }),
      );
      return {
        courses: checked.filter((course) => course !== null),
        partial: candidates.length > limit || checked.includes(null),
        unverifiedCourseCount: candidates.length - checked.filter((course) => course !== null).length,
      };
    },
    work: async (courseId) => {
      if (12 - apiCalls < 2) throw new V2Error(429, 'API_BUDGET_EXCEEDED');
      const [assignments, quizzes] = await Promise.all([
        classes.assignments(courseId),
        classes.quizzes(courseId),
      ]);
      return [
        ...assignments.map((a) => ({
          id: a.id,
          courseId,
          title: a.title,
          dueAt: a.dueAt,
          submitted: Boolean(a.mySubmission?.submittedAt),
          kind: 'assignment' as const,
          state: a.state,
        })),
        ...quizzes.map((a) => ({
          id: a.id,
          courseId,
          title: a.title,
          dueAt: a.dueAt,
          submitted: Boolean(a.myResponse?.submittedAt),
          kind: 'quiz' as const,
          state: a.state,
        })),
      ];
    },
    materials: async (courseId, cursor) => {
      const page = await classes.materialsPage(courseId, cursor);
      return {
        materials: page.materials.slice(0, 5).map((m) => ({
          id: m.id,
          title: m.title,
          createdAt: m.createdAt,
          href: '/classroom/course/' + encodeURIComponent(courseId),
        })),
        nextCursor: page.materials.length > 5 ? undefined : page.nextCursor,
        truncated: page.materials.length > 5,
        completePageHref: '/classroom/course/' + encodeURIComponent(courseId),
        note:
          page.materials.length > 5 ? '本頁僅顯示前五筆，請開啟完整課程頁查看其餘教材' : undefined,
      };
    },
    realms: async () =>
      rows(await request('realms'), 'realms', 100)
        .map(scopedRealm)
        .filter((r) => r.schoolId === schoolId),
    orders: async (tenantId, cursor, options) => {
      const raw = await request(`realms/${id(tenantId)}/food/orders`, undefined, {
        limit: String(options?.limit || 5),
        ...(options?.state ? { state: options.state } : {}),
        ...(cursor ? { cursor } : {}),
      });
      return {
        orders: rows(raw, 'orders').map((r) => ({
          id: id(r.id),
          state: value(r.state),
          title: value(r.locationName),
          locationId: value(r.locationId),
          createdAt: value(r.createdAt, 40) || undefined,
        })),
        nextCursor: value(object(raw).nextCursor, 100) || undefined,
      };
    },
    order: async (tenantId, orderId) => {
      const r = object(await request(`realms/${id(tenantId)}/food/orders/${id(orderId)}`));
      if (r.id !== orderId) throw new V2Error(502, 'INVALID_RESPONSE');
      const pickup = r.pickup && typeof r.pickup === 'object' ? object(r.pickup) : {};
      return {
        id: value(r.id),
        state: value(r.state),
        location: value(r.locationName),
        locationId: value(r.locationId),
        requestedPickupAt: value(r.requestedPickupAt),
        pickupNumber: value(pickup.displayCode),
        readyAt: value(pickup.readyAt),
        lines: Array.isArray(r.lines)
          ? r.lines.slice(0, 5).map((line) => {
              const item = object(line);
              return {
                menuItemId: value(item.menuItemId),
                name: value(item.nameSnapshot),
                selectedOptions: Array.isArray(item.selectedOptions)
                  ? item.selectedOptions.slice(0, 20).map((o) => ({
                      name: value(object(o).nameSnapshot),
                      optionId: value(object(o).optionId),
                    }))
                  : [],
                quantity: Number.isSafeInteger(item.quantity) ? item.quantity : null,
              };
            })
          : [],
        updatedAt: value(r.updatedAt),
      };
    },
    clubs: async (tenantId, membership, cursor) => {
      const account = verifiedPrincipal?.platformAccountId;
      if (membership === 'moderated' && !account) throw new V2Error(401, 'UNAUTHENTICATED');
      const raw = await request(`realms/${id(tenantId)}/social/communities`, undefined, {
        kind: 'club',
        membership,
        limit: '5',
        ...(cursor ? { cursor } : {}),
      });
      if (verifiedPrincipal?.platformAccountId !== account) throw new V2Error(401, 'SESSION_CHANGED');
      const communities = rows(raw, 'communities', 6);
      if (communities.length > 5) throw new V2Error(502, 'INVALID_RESPONSE');
      const nextCursor = object(raw).nextCursor;
      if (nextCursor != null && (typeof nextCursor !== 'string' || !/^[A-Za-z0-9_-]{1,500}$/.test(nextCursor)))
        throw new V2Error(502, 'INVALID_RESPONSE');
      const allowedStates = membership === 'moderated' ? ['moderator', 'owner'] : ['member', 'moderator', 'owner'];
      if (membership !== 'all' && communities.some(row => row.kind !== 'club' ||
        typeof row.membershipState !== 'string' || !allowedStates.includes(row.membershipState)))
        throw new V2Error(403, 'FORBIDDEN_SCOPE');
      return {
        communities: communities.map((r) => ({
          id: id(r.id),
          title: value(r.title || r.name),
        })),
        nextCursor: nextCursor ?? undefined,
      };
    },
    feed: async (tenantId, communityId, cursor) => {
      const account = verifiedPrincipal?.platformAccountId;
      const raw = await request(`realms/${id(tenantId)}/social/feed`, undefined, {
        mode: 'community',
        communityId,
        limit: '5',
        ...(cursor ? { cursor } : {}),
      });
      if (verifiedPrincipal?.platformAccountId !== account) throw new V2Error(401, 'SESSION_CHANGED');
      return {
        posts: rows(raw, 'items').map((r) => {
          const post = object(r.post || r);
          return {
            title: value(post.title),
            text: value(post.text, 200),
            createdAt: value(post.createdAt),
          };
        }),
        source: 'social/feed; untrusted content',
        nextCursor: value(object(raw).nextCursor, 500) || undefined,
        truncated: Array.isArray(object(raw).items) && (object(raw).items as unknown[]).length > 5,
      };
    },
    dining: async (locationId) => {
      const raw = await request(
        `schools/${schoolId}/cafeterias${locationId ? '/' + id(locationId) : ''}`,
        undefined,
        undefined,
        true,
      );
      return {
        cafeterias: (locationId
          ? [object(object(raw).cafeteria || raw)]
          : rows(raw, 'cafeterias')
        ).map((r) => ({
          id: id(r.id),
          name: value(r.name),
          openingHours: value(r.openingHours),
          location: value(r.location),
        })),
        menus: Array.isArray(object(raw).menus)
          ? (object(raw).menus as unknown[]).slice(0, 5).map((item) => {
              const r = object(item);
              return {
                name: value(r.name),
                price: typeof r.price === 'number' ? r.price : null,
                available: r.available === true,
              };
            })
          : [],
        source: 'public cafeteria catalog; 價格/菜單可能缺漏',
        truncated: !locationId && Array.isArray(object(raw).cafeterias) &&
          (object(raw).cafeterias as unknown[]).length > 5,
      };
    },
    transit: async (args) => transit(args),
    notifications: async () => ({ unavailable: 'NOT_CONNECTED' }),
    write: async (input) => {
      validatePersonalImportSyncRecords(input.records, schoolId);
      return parsePersonalImportSnapshot(await request('personal-imports/write', input), schoolId);
    },
  };
  return {
    adapter,
    async principal() {
      // A failed refresh must not leave a previously verified account usable.
      verifiedPrincipal = undefined;
      verifiedPrincipal = parseNuniPrincipal(await request('sessions/current'));
      return verifiedPrincipal;
    },
    apiCalls: () => apiCalls,
  };
}
