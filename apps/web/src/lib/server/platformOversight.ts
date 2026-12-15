import { createHash } from 'node:crypto';
import { NuniError } from '@campus/shared/src/nuni';
import type {
  CourseVerificationItem,
  CourseVerificationList,
  CourseVerificationStatus,
} from '@campus/shared/src/courseVerification';
import { getSchoolLearningEntry } from '@campus/shared/src/schoolLearningPlatforms';
import {
  resolveSchoolLostFoundSource,
  resolveSchoolPublicServices,
} from '@campus/shared/src/schoolPublicServices';

export type OversightKind = 'lost-found' | 'clubs' | 'events';
export type OversightDecision = 'approve' | 'reject' | 'hide';
export type OversightState = 'pending' | 'approved' | 'rejected' | 'hidden';
export type EventSourceName = 'clubEvents' | 'events' | 'legacy-events';

export type OversightActor = { platformAccountId: string };

export type OversightItem = {
  id: string;
  kind: OversightKind;
  schoolId: string;
  schoolName: string;
  title: string;
  state: OversightState;
  version: number;
  updatedAt: string | null;
  source?: EventSourceName | 'lostFound' | 'lostFoundItems';
};

export type DataSourceKind = 'courses' | 'dormitory' | 'health' | 'career' | 'learning' | 'lost-found';

export type DataSourceRow = {
  id: string;
  kind: DataSourceKind;
  label: string;
  url: string;
  enabled: boolean;
};

export type AnnouncementRow = {
  id: string;
  schoolId: string;
  title: string;
  body: string;
  source: string | null;
  pinned: boolean;
  visible: boolean;
  publishedAt: string | null;
};

type DocData = Record<string, unknown>;
type DocSnap = { id: string; exists: boolean; data: () => DocData; ref: { path: string } };
type QuerySnap = { docs: DocSnap[]; size: number; empty: boolean };
type DocRef = {
  path: string;
  id: string;
  collection: (name: string) => QueryRef;
  get: () => Promise<DocSnap>;
};
type QueryRef = {
  path: string;
  doc: (id?: string) => DocRef;
  where: (field: string, op: string, value: unknown) => QueryRef;
  orderBy: (field: string, direction?: string) => QueryRef;
  limit: (count: number) => QueryRef;
  startAfter: (cursor: DocSnap) => QueryRef;
  get: () => Promise<QuerySnap>;
};
type Tx = {
  get: (query: DocRef | QueryRef) => Promise<DocSnap | QuerySnap>;
  getAll: (...refs: DocRef[]) => Promise<DocSnap[]>;
  set: (reference: DocRef, data: DocData, options?: { merge?: boolean }) => void;
  update: (reference: DocRef, data: DocData) => void;
  create: (reference: DocRef, data: DocData) => void;
};

export type OversightDb = {
  doc: (path: string) => DocRef;
  collection: (name: string) => QueryRef;
  collectionGroup: (name: string) => QueryRef;
  runTransaction: <T>(callback: (tx: Tx) => Promise<T>) => Promise<T>;
};

const TENANT = /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/;
const IDENTIFIER = /^[A-Za-z0-9_-]{1,120}$/;
const LIST_CAP = 200;
const SCAN_PAGE = 200;
const SCAN_CAP = 2000;
const TEXT_MAX = 500;
const COURSE_STATUSES: CourseVerificationStatus[] = [
  'unverified',
  'verified_teacher',
  'verified_org',
  'rejected',
];

function fail(status: number, code: string): never {
  throw new NuniError(status, code);
}

function tenantId(value: string): string {
  if (!TENANT.test(value)) fail(400, 'INVALID_INPUT');
  return value;
}

function identifier(value: string): string {
  if (!IDENTIFIER.test(value) || value.includes('/')) fail(400, 'INVALID_INPUT');
  return value;
}

function actorId(actor: OversightActor): string {
  const id = actor.platformAccountId.trim();
  if (!id || id.length > 80) fail(400, 'INVALID_INPUT');
  return `operator:${id}`;
}

function iso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function') {
    const date = (value as { toDate: () => Date }).toDate();
    return date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  return null;
}

function text(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function boundedText(value: unknown, min: number, max: number): string {
  const next = text(value);
  if (next.length < min || next.length > max) fail(400, 'INVALID_INPUT');
  return next;
}

function httpsUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500) fail(400, 'INVALID_INPUT');
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) fail(400, 'INVALID_INPUT');
    return url.href;
  } catch {
    fail(400, 'INVALID_INPUT');
  }
}

function versionOf(data: DocData): number {
  const value = data.moderationVersion;
  return Number.isSafeInteger(value) && (value as number) >= 1 ? (value as number) : 1;
}

function recordState(data: DocData, kind: OversightKind): OversightState {
  const decision = text(data.moderationDecision);
  if (data.visible === false) return decision === 'reject' ? 'rejected' : 'hidden';
  if (kind === 'clubs') {
    const status = text(data.status) || 'unverified';
    if (status === 'approved') return 'approved';
    if (status === 'suspended') return decision === 'reject' ? 'rejected' : 'hidden';
    return 'pending';
  }
  if (decision === 'approve') return 'approved';
  return 'pending';
}

function matchesState(state: OversightState, filter: OversightState | 'all'): boolean {
  return filter === 'all' || state === filter;
}

async function collectPages(
  base: QueryRef,
  visit: (snap: DocSnap) => Promise<boolean | void> | boolean | void,
): Promise<void> {
  let after: DocSnap | undefined;
  let scanned = 0;
  while (scanned < SCAN_CAP) {
    const page = (
      await (after ? base.startAfter(after).limit(SCAN_PAGE) : base.limit(SCAN_PAGE)).get()
    ).docs;
    if (page.length === 0) break;
    scanned += page.length;
    for (const snap of page) {
      if ((await visit(snap)) === false) return;
    }
    after = page[page.length - 1];
    if (page.length < SCAN_PAGE) break;
  }
}

function mutationId(actor: string, key: string): string {
  return createHash('sha256').update(`${actor}\0${key}`).digest('hex').slice(0, 40);
}

async function firebaseUidsForOperator(db: OversightDb, platformAccountId: string): Promise<string[]> {
  const snap = await db
    .collection('_tronClassSchoolGrants')
    .where('ownerKey', '==', `platform:${platformAccountId}`)
    .limit(20)
    .get();
  const uids = new Set<string>();
  for (const doc of snap.docs) {
    const uid = text(doc.data().uid);
    if (uid) uids.add(uid);
  }
  return [...uids];
}

export function catalogSchoolDataSources(schoolId: string): DataSourceRow[] {
  const rows: DataSourceRow[] = [];
  const publicServices = resolveSchoolPublicServices(schoolId);
  if (publicServices) {
    (['courses', 'dormitory', 'health', 'career'] as const).forEach((kind) => {
      const item = publicServices.services[kind];
      rows.push({
        id: kind,
        kind,
        label: item.label,
        url: item.url,
        enabled: true,
      });
    });
  }
  const learning = getSchoolLearningEntry(schoolId);
  learning?.links.forEach((link, index) => {
    rows.push({
      id: `learning:${index}`,
      kind: 'learning',
      label: link.label,
      url: link.url,
      enabled: true,
    });
  });
  const lost = resolveSchoolLostFoundSource(schoolId);
  if (lost) {
    rows.push({
      id: 'lost-found',
      kind: 'lost-found',
      label: `${lost.schoolName}${lost.office}失物招領`,
      url: lost.url,
      enabled: true,
    });
  }
  return rows;
}

function mergeDataSources(catalog: DataSourceRow[], overlay: unknown): DataSourceRow[] {
  if (!overlay || typeof overlay !== 'object') return catalog;
  const saved = (overlay as { rows?: unknown }).rows;
  if (!Array.isArray(saved)) return catalog;
  const byId = new Map(catalog.map((row) => [row.id, row]));
  for (const raw of saved) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const id = text(row.id);
    if (!id) continue;
    const current = byId.get(id);
    const kind = (text(row.kind) || current?.kind) as DataSourceKind;
    if (
      !['courses', 'dormitory', 'health', 'career', 'learning', 'lost-found'].includes(kind)
    ) {
      continue;
    }
    try {
      byId.set(id, {
        id,
        kind,
        label: boundedText(row.label ?? current?.label, 1, 160),
        url: httpsUrl(row.url ?? current?.url),
        enabled: row.enabled !== false,
      });
    } catch {
      // Skip a broken overlay row and keep the catalog copy.
    }
  }
  return [...byId.values()];
}

function projectCourse(id: string, group: DocData): CourseVerificationItem {
  const verification = (group.verification && typeof group.verification === 'object'
    ? (group.verification as DocData)
    : {}) as DocData;
  const status = COURSE_STATUSES.includes(verification.status as CourseVerificationStatus)
    ? (verification.status as CourseVerificationStatus)
    : 'unverified';
  return {
    id,
    name: text(group.name) || '（未命名課程）',
    description: text(group.description) || null,
    createdBy: text(group.createdBy) || null,
    createdAt: iso(group.createdAt),
    memberCount: Number.isSafeInteger(group.memberCount) ? (group.memberCount as number) : null,
    verification: {
      status,
      decidedBy: text(verification.decidedBy) || text(verification.verifiedByUid) || null,
      decidedAt: iso(verification.decidedAt) ?? iso(verification.verifiedAt),
      note: text(verification.note) || null,
      rejectionReason: text(verification.rejectionReason) || null,
    },
  };
}

function replayResult<T>(snap: DocSnap): T | null {
  if (!snap.exists) return null;
  return snap.data().result as T;
}

const SCRAPE_ORIGIN = 'public_scrape';
const ADMIN_EDITABLE_SOURCE_FIELDS = { title: 160, body: 4000, source: 160 } as const;

function normalizedAnnouncementField(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

/** Same rules as campusAnnouncements/adminOverrides.adminEditedSourceFields. */
function adminEditedSourceFields(existing: DocData, payload: DocData): Array<
  keyof typeof ADMIN_EDITABLE_SOURCE_FIELDS
> {
  if (existing.origin !== SCRAPE_ORIGIN) return [];
  return (Object.keys(ADMIN_EDITABLE_SOURCE_FIELDS) as Array<keyof typeof ADMIN_EDITABLE_SOURCE_FIELDS>).filter(
    (field) =>
      Object.prototype.hasOwnProperty.call(payload, field) &&
      normalizedAnnouncementField(payload[field], ADMIN_EDITABLE_SOURCE_FIELDS[field]) !==
        normalizedAnnouncementField(existing[field], ADMIN_EDITABLE_SOURCE_FIELDS[field]),
  );
}

function unionAdminOverrides(existing: unknown, added: string[]): string[] {
  const current = Array.isArray(existing)
    ? existing.filter((field): field is string => typeof field === 'string')
    : [];
  return [...new Set([...current, ...added])];
}

function announcementRow(id: string, schoolId: string, data: DocData): AnnouncementRow | null {
  const title = text(data.title);
  if (!title) return null;
  if (data.schoolId != null && data.schoolId !== schoolId) return null;
  return {
    id,
    schoolId,
    title,
    body: typeof data.body === 'string' ? data.body : '',
    source: text(data.source) || null,
    pinned: data.pinned === true,
    visible: data.visible !== false,
    publishedAt: iso(data.publishedAt),
  };
}

export function createPlatformOversight(options: { db: OversightDb; now?: () => string }) {
  const db = options.db;
  const now = options.now ?? (() => new Date().toISOString());

  async function schoolName(schoolId: string): Promise<string> {
    const snap = await db.doc(`schools/${schoolId}`).get();
    if (!snap.exists) return schoolId;
    const data = snap.data();
    return text(data.displayName) || text(data.name) || schoolId;
  }

  async function writeAudit(
    tx: Tx,
    actor: OversightActor,
    schoolId: string,
    action: string,
    details: string,
  ) {
    const at = now();
    const stamp = actorId(actor);
    tx.create(db.collection('schools').doc(schoolId).collection('adminLogs').doc(), {
      action,
      details,
      actorUid: stamp,
      createdAt: at,
    });
    tx.create(db.collection('platformOperatorAudit').doc(), {
      action,
      details,
      schoolId,
      actorUid: stamp,
      platformAccountId: actor.platformAccountId,
      createdAt: at,
    });
  }

  async function decideDocument(input: {
    actor: OversightActor;
    schoolId: string;
    ref: DocRef;
    kind: OversightKind;
    decision: OversightDecision;
    reason: string;
    expectedVersion: number;
    idempotencyKey: string;
    club?: boolean;
    createIfMissing?: boolean;
  }) {
    const stamp = actorId(input.actor);
    const mutationRef = db.doc(
      `platformOperatorMutations/${mutationId(stamp, input.idempotencyKey)}`,
    );
    return db.runTransaction(async (tx) => {
      const replayed = replayResult<{
        id: string;
        kind: OversightKind;
        schoolId: string;
        state: string;
        version: number;
      }>((await tx.get(mutationRef)) as DocSnap);
      if (replayed) return replayed;
      const snap = (await tx.get(input.ref)) as DocSnap;
      if (!snap.exists && !input.createIfMissing) fail(404, 'NOT_FOUND');
      const data = snap.exists ? snap.data() : {};
      if (data.schoolId != null && data.schoolId !== input.schoolId) fail(404, 'NOT_FOUND');
      const currentVersion = versionOf(data);
      if (currentVersion !== input.expectedVersion) fail(409, 'CONFLICT');
      const nextVersion = currentVersion + 1;
      const patch: DocData = {
        moderationDecision: input.decision,
        moderationReason: input.reason,
        moderationActor: stamp,
        moderationAt: now(),
        moderationVersion: nextVersion,
        updatedAt: now(),
      };
      if (input.club) {
        patch.status = input.decision === 'approve' ? 'approved' : 'suspended';
        patch.confirmedBy = stamp;
        patch.confirmedAt = now();
      } else if (input.decision === 'approve') {
        patch.visible = true;
      } else {
        patch.visible = false;
      }
      tx.set(input.ref, patch, { merge: true });
      const result = {
        id: snap.id,
        kind: input.kind,
        schoolId: input.schoolId,
        state:
          input.decision === 'approve'
            ? 'approved'
            : input.decision === 'reject'
              ? 'rejected'
              : 'hidden',
        version: nextVersion,
      };
      await writeAudit(
        tx,
        input.actor,
        input.schoolId,
        `oversight_${input.kind}_${input.decision}`,
        `id=${snap.id};from=${currentVersion};to=${nextVersion}`,
      );
      tx.create(mutationRef, {
        actor: stamp,
        key: input.idempotencyKey,
        result,
        createdAt: now(),
      });
      return result;
    });
  }

  async function listLostFound(filter: {
    tenantId?: string;
    state: OversightState | 'all';
  }): Promise<OversightItem[]> {
    const rows: OversightItem[] = [];
    const seen = new Set<string>();
    const add = async (snap: DocSnap, source: 'lostFound' | 'lostFoundItems') => {
      if (rows.length >= LIST_CAP) return false;
      const data = snap.data();
      const schoolId =
        filter.tenantId ||
        text(data.schoolId) ||
        (snap.ref.path.startsWith('schools/') ? snap.ref.path.split('/')[1] : '');
      if (!schoolId || !TENANT.test(schoolId)) return;
      const key = `${schoolId}:${snap.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      const state = recordState(data, 'lost-found');
      if (!matchesState(state, filter.state)) return;
      rows.push({
        id: snap.id,
        kind: 'lost-found',
        schoolId,
        schoolName: await schoolName(schoolId),
        title: text(data.title) || '未命名物品',
        state,
        version: versionOf(data),
        updatedAt: iso(data.updatedAt) ?? iso(data.createdAt),
        source,
      });
      return rows.length < LIST_CAP;
    };
    if (filter.tenantId) {
      await collectPages(db.collection('schools').doc(filter.tenantId).collection('lostFound'), (snap) =>
        add(snap, 'lostFound'),
      );
      await collectPages(
        db.collection('lostFoundItems').where('schoolId', '==', filter.tenantId),
        (snap) => add(snap, 'lostFoundItems'),
      );
    } else {
      await collectPages(db.collectionGroup('lostFound'), (snap) => add(snap, 'lostFound'));
      await collectPages(db.collectionGroup('lostFoundItems'), (snap) => add(snap, 'lostFoundItems'));
    }
    return rows.slice(0, LIST_CAP);
  }

  async function listClubs(filter: {
    tenantId?: string;
    state: OversightState | 'all';
  }): Promise<OversightItem[]> {
    let query = db.collection('groups').where('type', '==', 'club');
    if (filter.tenantId) query = query.where('schoolId', '==', filter.tenantId);
    const rows: OversightItem[] = [];
    await collectPages(query, async (group) => {
      if (rows.length >= LIST_CAP) return false;
      const data = group.data();
      if (data.type !== 'club') return;
      const schoolId = text(data.schoolId);
      if (!schoolId || !TENANT.test(schoolId)) return;
      const official = await db.doc(`schools/${schoolId}/clubs/${group.id}`).get();
      const officialData = official.exists ? official.data() : {};
      const state = recordState(officialData, 'clubs');
      if (!matchesState(state, filter.state)) return;
      rows.push({
        id: group.id,
        kind: 'clubs',
        schoolId,
        schoolName: await schoolName(schoolId),
        title: text(data.name) || '未命名社團',
        state,
        version: versionOf(officialData),
        updatedAt: iso(officialData.confirmedAt) ?? iso(data.updatedAt),
      });
      return rows.length < LIST_CAP;
    });
    return rows;
  }

  function eventSourceOf(path: string): EventSourceName {
    if (path.includes('/clubEvents/')) return 'clubEvents';
    if (path.startsWith('events/')) return 'legacy-events';
    return 'events';
  }

  async function listEvents(filter: {
    tenantId?: string;
    state: OversightState | 'all';
  }): Promise<OversightItem[]> {
    const rows: OversightItem[] = [];
    const seen = new Set<string>();
    const add = async (snap: DocSnap) => {
      if (rows.length >= LIST_CAP) return false;
      const data = snap.data();
      const schoolId =
        filter.tenantId ||
        text(data.schoolId) ||
        (snap.ref.path.startsWith('schools/') ? snap.ref.path.split('/')[1] : '');
      if (!schoolId || !TENANT.test(schoolId)) return;
      const source = eventSourceOf(snap.ref.path);
      const key = `${schoolId}:${source}:${snap.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      const state = recordState(data, 'events');
      if (!matchesState(state, filter.state)) return;
      rows.push({
        id: snap.id,
        kind: 'events',
        schoolId,
        schoolName: await schoolName(schoolId),
        title: text(data.title) || '未命名活動',
        state,
        version: versionOf(data),
        updatedAt: iso(data.updatedAt) ?? iso(data.startsAt),
        source,
      });
      return rows.length < LIST_CAP;
    };
    if (filter.tenantId) {
      await collectPages(
        db.collection('schools').doc(filter.tenantId).collection('clubEvents'),
        add,
      );
      await collectPages(db.collection('schools').doc(filter.tenantId).collection('events'), add);
      await collectPages(db.collection('events').where('schoolId', '==', filter.tenantId), add);
    } else {
      await collectPages(db.collectionGroup('clubEvents'), add);
      await collectPages(db.collectionGroup('events'), add);
    }
    return rows.slice(0, LIST_CAP);
  }

  function eventRef(schoolId: string, source: EventSourceName, id: string): DocRef {
    if (source === 'clubEvents') return db.doc(`schools/${schoolId}/clubEvents/${id}`);
    if (source === 'events') return db.doc(`schools/${schoolId}/events/${id}`);
    return db.doc(`events/${id}`);
  }

  function lostFoundRef(schoolId: string, source: 'lostFound' | 'lostFoundItems', id: string): DocRef {
    return source === 'lostFoundItems'
      ? db.doc(`lostFoundItems/${id}`)
      : db.doc(`schools/${schoolId}/lostFound/${id}`);
  }

  return {
    async list(kind: OversightKind, query: { tenantId?: string; state?: string }) {
      const state = (['pending', 'approved', 'rejected', 'hidden', 'all'] as const).includes(
        query.state as OversightState | 'all',
      )
        ? (query.state as OversightState | 'all')
        : 'pending';
      const tenant = query.tenantId ? tenantId(query.tenantId) : undefined;
      if (kind === 'lost-found') return { items: await listLostFound({ tenantId: tenant, state }) };
      if (kind === 'clubs') return { items: await listClubs({ tenantId: tenant, state }) };
      return { items: await listEvents({ tenantId: tenant, state }) };
    },

    async decide(
      kind: OversightKind,
      input: {
        schoolId: string;
        id: string;
        decision: unknown;
        reason: unknown;
        expectedVersion: unknown;
        idempotencyKey: unknown;
        source?: unknown;
        actor: OversightActor;
      },
    ) {
      const schoolId = tenantId(input.schoolId);
      const id = identifier(input.id);
      if (input.decision !== 'approve' && input.decision !== 'reject' && input.decision !== 'hide') {
        fail(400, 'INVALID_INPUT');
      }
      const reason = boundedText(input.reason, 5, TEXT_MAX);
      if (
        typeof input.expectedVersion !== 'number' ||
        !Number.isSafeInteger(input.expectedVersion) ||
        input.expectedVersion < 1
      ) {
        fail(400, 'INVALID_INPUT');
      }
      const idempotencyKey = boundedText(input.idempotencyKey, 8, 100);
      if (kind === 'clubs') {
        const group = await db.doc(`groups/${id}`).get();
        if (!group.exists || group.data().type !== 'club' || group.data().schoolId !== schoolId) {
          fail(404, 'NOT_FOUND');
        }
        return decideDocument({
          actor: input.actor,
          schoolId,
          ref: db.doc(`schools/${schoolId}/clubs/${id}`),
          kind,
          decision: input.decision,
          reason,
          expectedVersion: input.expectedVersion,
          idempotencyKey,
          club: true,
          createIfMissing: true,
        });
      }
      if (kind === 'lost-found') {
        const source =
          input.source === 'lostFoundItems' || input.source === 'lostFound'
            ? input.source
            : 'lostFound';
        return decideDocument({
          actor: input.actor,
          schoolId,
          ref: lostFoundRef(schoolId, source, id),
          kind,
          decision: input.decision,
          reason,
          expectedVersion: input.expectedVersion,
          idempotencyKey,
        });
      }
      const source: EventSourceName =
        input.source === 'clubEvents' || input.source === 'events' || input.source === 'legacy-events'
          ? input.source
          : 'clubEvents';
      return decideDocument({
        actor: input.actor,
        schoolId,
        ref: eventRef(schoolId, source, id),
        kind,
        decision: input.decision,
        reason,
        expectedVersion: input.expectedVersion,
        idempotencyKey,
      });
    },

    async listDataSources(schoolId: string) {
      const id = tenantId(schoolId);
      const catalog = catalogSchoolDataSources(id);
      const snap = await db.doc(`schools/${id}/platformConfig/dataSources`).get();
      const rows = snap.exists ? mergeDataSources(catalog, snap.data()) : catalog;
      return {
        schoolId: id,
        schoolName: await schoolName(id),
        version: snap.exists ? versionOf(snap.data()) : 1,
        rows,
      };
    },

    async saveDataSources(input: {
      schoolId: string;
      rows: unknown;
      expectedVersion: unknown;
      idempotencyKey: unknown;
      actor: OversightActor;
    }) {
      const schoolId = tenantId(input.schoolId);
      if (!Array.isArray(input.rows) || input.rows.length > 40) fail(400, 'INVALID_INPUT');
      if (
        typeof input.expectedVersion !== 'number' ||
        !Number.isSafeInteger(input.expectedVersion) ||
        input.expectedVersion < 1
      ) {
        fail(400, 'INVALID_INPUT');
      }
      const idempotencyKey = boundedText(input.idempotencyKey, 8, 100);
      const kinds: DataSourceKind[] = [
        'courses',
        'dormitory',
        'health',
        'career',
        'learning',
        'lost-found',
      ];
      const rows: DataSourceRow[] = input.rows.map((raw) => {
        if (!raw || typeof raw !== 'object') fail(400, 'INVALID_INPUT');
        const row = raw as Record<string, unknown>;
        const kind = text(row.kind) as DataSourceKind;
        if (!kinds.includes(kind)) fail(400, 'INVALID_INPUT');
        return {
          id: boundedText(row.id, 1, 80),
          kind,
          label: boundedText(row.label, 1, 160),
          url: httpsUrl(row.url),
          enabled: row.enabled !== false,
        };
      });
      const stamp = actorId(input.actor);
      const mutationRef = db.doc(`platformOperatorMutations/${mutationId(stamp, idempotencyKey)}`);
      const ref = db.doc(`schools/${schoolId}/platformConfig/dataSources`);
      return db.runTransaction(async (tx) => {
        const replayed = replayResult<{
          schoolId: string;
          version: number;
          rows: DataSourceRow[];
        }>((await tx.get(mutationRef)) as DocSnap);
        if (replayed) return replayed;
        const snap = (await tx.get(ref)) as DocSnap;
        const currentVersion = snap.exists ? versionOf(snap.data()) : 1;
        if (currentVersion !== input.expectedVersion) fail(409, 'CONFLICT');
        const nextVersion = currentVersion + 1;
        const payload = {
          rows,
          moderationVersion: nextVersion,
          updatedAt: now(),
          updatedBy: stamp,
        };
        tx.set(ref, payload);
        await writeAudit(
          tx,
          input.actor,
          schoolId,
          'oversight_data_sources_save',
          `count=${rows.length};version=${nextVersion}`,
        );
        const result = { schoolId, version: nextVersion, rows };
        tx.create(mutationRef, {
          actor: stamp,
          key: idempotencyKey,
          result,
          createdAt: now(),
        });
        return result;
      });
    },

    async listAnnouncements(schoolId: string) {
      const id = tenantId(schoolId);
      const snap = await db
        .collection('schools')
        .doc(id)
        .collection('announcements')
        .orderBy('publishedAt', 'desc')
        .limit(80)
        .get();
      return {
        items: snap.docs
          .map((doc) => announcementRow(doc.id, id, doc.data()))
          .filter((row): row is AnnouncementRow => row !== null),
      };
    },

    async upsertAnnouncement(input: {
      schoolId: string;
      announcementId?: unknown;
      title: unknown;
      body?: unknown;
      source?: unknown;
      pinned?: unknown;
      idempotencyKey: unknown;
      actor: OversightActor;
    }) {
      const schoolId = tenantId(input.schoolId);
      const title = boundedText(input.title, 1, 160);
      const body = typeof input.body === 'string' ? input.body.slice(0, 4000) : '';
      const source =
        input.source == null || input.source === ''
          ? ''
          : boundedText(input.source, 1, 160);
      const stamp = actorId(input.actor);
      const idempotencyKey = boundedText(input.idempotencyKey, 8, 100);
      const announcementId =
        typeof input.announcementId === 'string' && input.announcementId.trim()
          ? identifier(input.announcementId)
          : null;
      const mutationRef = db.doc(`platformOperatorMutations/${mutationId(stamp, idempotencyKey)}`);
      const announcements = db.collection('schools').doc(schoolId).collection('announcements');
      return db.runTransaction(async (tx) => {
        const replayed = replayResult<{ success: true; announcementId: string }>(
          (await tx.get(mutationRef)) as DocSnap,
        );
        if (replayed) return replayed;
        const target = announcementId ? announcements.doc(announcementId) : announcements.doc();
        const existing = announcementId ? ((await tx.get(target)) as DocSnap) : null;
        if (announcementId && existing && !existing.exists) fail(404, 'NOT_FOUND');
        const payload: DocData = {
          title,
          body,
          source: source || null,
          pinned: input.pinned === true,
          schoolId,
          updatedAt: now(),
          updatedBy: stamp,
        };
        if (existing?.exists) {
          const current = existing.data();
          const edited = adminEditedSourceFields(current, payload);
          tx.set(
            target,
            edited.length
              ? { ...payload, adminOverrides: unionAdminOverrides(current.adminOverrides, edited) }
              : payload,
            { merge: true },
          );
        } else {
          tx.create(target, {
            ...payload,
            publishedAt: now(),
            createdBy: stamp,
            visible: true,
          });
        }
        await writeAudit(
          tx,
          input.actor,
          schoolId,
          announcementId ? 'update_announcement' : 'create_announcement',
          `id=${target.id};title=${title}`,
        );
        const result = { success: true, announcementId: target.id };
        tx.create(mutationRef, {
          actor: stamp,
          key: idempotencyKey,
          result,
          createdAt: now(),
        });
        return result;
      });
    },

    async deleteAnnouncement(input: {
      schoolId: string;
      announcementId: string;
      idempotencyKey: unknown;
      actor: OversightActor;
    }) {
      const schoolId = tenantId(input.schoolId);
      const announcementId = identifier(input.announcementId);
      const stamp = actorId(input.actor);
      const idempotencyKey = boundedText(input.idempotencyKey, 8, 100);
      const mutationRef = db.doc(`platformOperatorMutations/${mutationId(stamp, idempotencyKey)}`);
      const ref = db.doc(`schools/${schoolId}/announcements/${announcementId}`);
      return db.runTransaction(async (tx) => {
        const replayed = replayResult<{ success: true; announcementId: string }>(
          (await tx.get(mutationRef)) as DocSnap,
        );
        if (replayed) return replayed;
        const snap = (await tx.get(ref)) as DocSnap;
        if (!snap.exists) fail(404, 'NOT_FOUND');
        tx.set(
          ref,
          {
            visible: false,
            moderationDecision: 'hide',
            moderationActor: stamp,
            moderationAt: now(),
            updatedAt: now(),
            updatedBy: stamp,
          },
          { merge: true },
        );
        await writeAudit(
          tx,
          input.actor,
          schoolId,
          'hide_announcement',
          `id=${announcementId}`,
        );
        const result = { success: true, announcementId };
        tx.create(mutationRef, {
          actor: stamp,
          key: idempotencyKey,
          result,
          createdAt: now(),
        });
        return result;
      });
    },

    async listCourseVerifications(schoolId: string): Promise<CourseVerificationList> {
      const id = tenantId(schoolId);
      const snap = await db
        .collection('groups')
        .where('schoolId', '==', id)
        .where('type', '==', 'course')
        .limit(LIST_CAP + 1)
        .get();
      const courses = snap.docs
        .slice(0, LIST_CAP)
        .filter((doc) => doc.data().type === 'course' && doc.data().schoolId === id)
        .map((doc) => projectCourse(doc.id, doc.data()))
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
      return { courses, truncated: snap.docs.length > LIST_CAP };
    },

    async decideCourseVerification(input: {
      schoolId: string;
      groupId: string;
      decision: unknown;
      expectedStatus: unknown;
      note?: unknown;
      reason?: unknown;
      idempotencyKey: unknown;
      actor: OversightActor;
    }) {
      const schoolId = tenantId(input.schoolId);
      const groupId = identifier(input.groupId);
      if (input.decision !== 'approve' && input.decision !== 'reject') fail(400, 'INVALID_INPUT');
      const expectedStatus = input.expectedStatus;
      if (!COURSE_STATUSES.includes(expectedStatus as CourseVerificationStatus)) {
        fail(400, 'INVALID_INPUT');
      }
      const textValue = input.decision === 'approve' ? input.note : input.reason;
      const note =
        textValue == null || textValue === ''
          ? null
          : boundedText(textValue, 1, TEXT_MAX);
      const stamp = actorId(input.actor);
      const idempotencyKey = boundedText(input.idempotencyKey, 8, 100);
      const target = input.decision === 'approve' ? 'verified_teacher' : 'rejected';
      const allowedFrom =
        input.decision === 'approve' ? ['unverified', 'rejected'] : ['unverified'];
      const linkedUids = await firebaseUidsForOperator(db, input.actor.platformAccountId);
      const mutationRef = db.doc(`platformOperatorMutations/${mutationId(stamp, idempotencyKey)}`);
      const groupRef = db.doc(`groups/${groupId}`);
      return db.runTransaction(async (tx) => {
        const replayed = replayResult<{
          success: true;
          groupId: string;
          status: CourseVerificationStatus;
          alreadyDecided: boolean;
          decidedBy?: string | null;
          decidedAt?: string | null;
        }>((await tx.get(mutationRef)) as DocSnap);
        if (replayed) return replayed;
        const groupDoc = (await tx.get(groupRef)) as DocSnap;
        const group = groupDoc.exists ? groupDoc.data() : null;
        if (!group || group.type !== 'course' || group.schoolId !== schoolId) {
          fail(404, 'COURSE_NOT_FOUND');
        }
        const current = projectCourse(groupId, group).verification.status;
        if (current === target) {
          const result = {
            success: true,
            groupId,
            status: current,
            alreadyDecided: true,
            decidedBy: projectCourse(groupId, group).verification.decidedBy,
            decidedAt: projectCourse(groupId, group).verification.decidedAt,
          };
          tx.create(mutationRef, {
            actor: stamp,
            key: idempotencyKey,
            result,
            createdAt: now(),
          });
          return result;
        }
        if (current !== expectedStatus) fail(409, 'COURSE_STATE_CHANGED');
        if (!allowedFrom.includes(current)) fail(409, 'COURSE_ALREADY_VERIFIED');
        const creatorUid = text(group.createdBy);
        if (creatorUid && linkedUids.includes(creatorUid)) {
          fail(403, 'COURSE_SELF_REVIEW_FORBIDDEN');
        }
        if (input.decision === 'approve') {
          if (!creatorUid) fail(409, 'COURSE_OWNER_CHANGED');
          const [ownerDoc, creatorSchoolDoc, creatorAccountDoc] = await tx.getAll(
            groupRef.collection('members').doc(creatorUid),
            db.doc(`schools/${schoolId}/members/${creatorUid}`),
            db.doc(`users/${creatorUid}`),
          );
          const owner = ownerDoc.exists ? ownerDoc.data() : null;
          if (!owner || owner.status !== 'active' || owner.role !== 'owner') {
            fail(409, 'COURSE_OWNER_CHANGED');
          }
          const membership = creatorSchoolDoc.exists ? creatorSchoolDoc.data() : null;
          const account = creatorAccountDoc.exists ? creatorAccountDoc.data() : {};
          if (
            !membership ||
            membership.status !== 'active' ||
            (membership.schoolId != null && membership.schoolId !== schoolId) ||
            account.accountDeletionInProgress === true ||
            ['deleted', 'disabled', 'suspended', 'inactive'].includes(String(account.status ?? ''))
          ) {
            fail(409, 'COURSE_OWNER_INACTIVE');
          }
          const activeMembers = (await tx.get(
            groupRef.collection('members').where('status', '==', 'active').limit(2),
          )) as QuerySnap;
          const others = activeMembers.docs.filter((doc) => doc.id !== creatorUid);
          if (others.length > 0) fail(409, 'COURSE_MEMBERS_JOINED');
        }
        tx.update(groupRef, {
          verification: {
            status: target,
            decidedBy: stamp,
            decidedAt: now(),
            previousStatus: current,
            ...(input.decision === 'approve' ? { note } : { rejectionReason: note }),
          },
        });
        await writeAudit(
          tx,
          input.actor,
          schoolId,
          input.decision === 'approve' ? 'verify_course' : 'reject_course',
          `group=${groupId};from=${current};to=${target}`,
        );
        const result = { success: true, groupId, status: target, alreadyDecided: false };
        tx.create(mutationRef, {
          actor: stamp,
          key: idempotencyKey,
          result,
          createdAt: now(),
        });
        return result;
      });
    },
  };
}

export type PlatformOversight = ReturnType<typeof createPlatformOversight>;
