import { NextRequest } from 'next/server';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { getFirebaseAdmin } from './server/firebaseAdmin';
import {
  createPlatformOversight,
  type OversightActor,
  type OversightKind,
  type PlatformOversight,
} from './server/platformOversight';
import { boundedJson, jsonResponse } from './nuni/server';

const tenant = '[a-z0-9][a-z0-9-]{0,78}[a-z0-9]';
const identifier = '[A-Za-z0-9_-]{1,120}';
const KIND: Record<string, OversightKind> = {
  'lost-found': 'lost-found',
  clubs: 'clubs',
  events: 'events',
};

function query(request: NextRequest, fields: Record<string, number>) {
  const result: Record<string, string> = {};
  for (const [name, value] of request.nextUrl.searchParams) {
    if (!(name in fields) || name in result || value.length > fields[name]) {
      throw new NuniError(400, 'INVALID_QUERY');
    }
    result[name] = value;
  }
  return result;
}

async function body(request: NextRequest) {
  try {
    return nuniRecord(await boundedJson(request, 48 * 1024));
  } catch (error) {
    if (error instanceof NuniError && error.code === 'BODY_TOO_LARGE') throw error;
    throw new NuniError(400, 'INVALID_INPUT');
  }
}

function onlyKeys(input: Record<string, unknown>, keys: string[]) {
  if (Object.keys(input).some((key) => !keys.includes(key))) {
    throw new NuniError(400, 'INVALID_INPUT');
  }
}

export function isPlatformOversightPath(path: string): boolean {
  return path === 'oversight' || path.startsWith('oversight/');
}

export async function handlePlatformOversight(
  request: NextRequest,
  path: string,
  actor: OversightActor,
  service?: PlatformOversight,
) {
  const ops =
    service ??
    (await (async () => {
      const admin = await getFirebaseAdmin();
      if (!admin) throw new NuniError(503, 'SERVICE_UNAVAILABLE');
      return createPlatformOversight({ db: admin.db as never });
    })());
  const rest = path.replace(/^oversight\/?/, '');
  if (request.method === 'GET') {
    const fields = { tenantId: 80, state: 20, limit: 3 };
    const params = query(request, fields);
    if (KIND[rest]) return jsonResponse(await ops.list(KIND[rest], params));
    if (rest === 'data-sources') {
      if (!params.tenantId) throw new NuniError(400, 'INVALID_QUERY');
      return jsonResponse(await ops.listDataSources(params.tenantId));
    }
    if (rest === 'announcements') {
      if (!params.tenantId) throw new NuniError(400, 'INVALID_QUERY');
      return jsonResponse(await ops.listAnnouncements(params.tenantId));
    }
    if (rest === 'course-verifications') {
      if (!params.tenantId) throw new NuniError(400, 'INVALID_QUERY');
      return jsonResponse(await ops.listCourseVerifications(params.tenantId));
    }
    throw new NuniError(404, 'NOT_FOUND');
  }
  if (request.method !== 'POST') throw new NuniError(405, 'METHOD_NOT_ALLOWED');
  query(request, {});
  const input = await body(request);
  const decision = new RegExp(
    `^(lost-found|clubs|events)/(${tenant})/(${identifier})/decision$`,
  ).exec(rest);
  if (decision) {
    onlyKeys(input, ['decision', 'reason', 'expectedVersion', 'idempotencyKey', 'source']);
    return jsonResponse(
      await ops.decide(KIND[decision[1]], {
        schoolId: decision[2],
        id: decision[3],
        decision: input.decision,
        reason: input.reason,
        expectedVersion: input.expectedVersion,
        idempotencyKey: input.idempotencyKey,
        source: input.source,
        actor,
      }),
    );
  }
  const dataSources = new RegExp(`^data-sources/(${tenant})$`).exec(rest);
  if (dataSources) {
    onlyKeys(input, ['rows', 'expectedVersion', 'idempotencyKey']);
    return jsonResponse(
      await ops.saveDataSources({
        schoolId: dataSources[1],
        rows: input.rows,
        expectedVersion: input.expectedVersion,
        idempotencyKey: input.idempotencyKey,
        actor,
      }),
    );
  }
  const upsertAnnouncement = new RegExp(`^announcements/(${tenant})$`).exec(rest);
  if (upsertAnnouncement) {
    onlyKeys(input, [
      'announcementId',
      'title',
      'body',
      'source',
      'pinned',
      'idempotencyKey',
    ]);
    return jsonResponse(
      await ops.upsertAnnouncement({
        schoolId: upsertAnnouncement[1],
        announcementId: input.announcementId,
        title: input.title,
        body: input.body,
        source: input.source,
        pinned: input.pinned,
        idempotencyKey: input.idempotencyKey,
        actor,
      }),
    );
  }
  const hideAnnouncement = new RegExp(
    `^announcements/(${tenant})/(${identifier})/delete$`,
  ).exec(rest);
  if (hideAnnouncement) {
    onlyKeys(input, ['idempotencyKey']);
    return jsonResponse(
      await ops.deleteAnnouncement({
        schoolId: hideAnnouncement[1],
        announcementId: hideAnnouncement[2],
        idempotencyKey: input.idempotencyKey,
        actor,
      }),
    );
  }
  const courseDecision = new RegExp(
    `^course-verifications/(${tenant})/(${identifier})/decision$`,
  ).exec(rest);
  if (courseDecision) {
    onlyKeys(input, [
      'decision',
      'expectedStatus',
      'note',
      'reason',
      'idempotencyKey',
    ]);
    return jsonResponse(
      await ops.decideCourseVerification({
        schoolId: courseDecision[1],
        groupId: courseDecision[2],
        decision: input.decision,
        expectedStatus: input.expectedStatus,
        note: input.note,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        actor,
      }),
    );
  }
  throw new NuniError(404, 'NOT_FOUND');
}
