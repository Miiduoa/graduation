import { createHash } from 'node:crypto';
import { NuniError } from '@campus/shared/src/nuni';
import { AGENT_AWARENESS_SOURCES, parseAgentAwarenessInstant, type AgentAwarenessSource, type AgentSourceSnapshot,
  type SourceObservation } from '@campus/shared/src/agentAwareness';
import { agentObservationVersion } from '@campus/shared/src/agentAttentionPolicy';
import { parsePersonalImportSnapshot } from '@campus/shared/src/imports/sync';
import { validatePersonalImportRow } from '@campus/shared/src/imports/validation';
import { currentTermClassCalendarMeetings } from '@campus/shared/src/classCalendarOverlap';
import { classDate } from '@campus/shared/src/timetable/classExceptions';
import type { AgentAwarenessDatabase, AgentAwarenessScope } from './agentAwarenessStore';
import type { AgentAwarenessSourceReader } from './agentAwarenessService';
import type { AnnouncementFeed } from '@/app/announcements/publicAnnouncements';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';

const LIMIT = 250;
const MINUTE = 60_000;
const DAY = 86_400_000;
type ObservationData = Omit<SourceObservation, 'observedAt' | 'validUntil' | 'version'>;
type SourceRead = { rows: ObservationData[]; partial?: boolean; message?: string;
  status?: 'ready' | 'not_connected' | 'unavailable' };
type SourceDependencies = {
  database: AgentAwarenessDatabase;
  now?: () => number;
  tronclass?: (scope: AgentAwarenessScope, signal: AbortSignal) => Promise<TronClassSnapshot>;
  announcements?: (schoolId: string, signal: AbortSignal) => Promise<{ feed: AnnouncementFeed; partial: boolean }>;
};

// Same administrator-reviewed membership/term/version gate used by CourseAccessService.workspace.
// A profile role, a timetable import or an old invite is never course-read authority.
export const AGENT_REVIEWED_COURSES_SQL = `WITH reviewed AS (
  SELECT DISTINCT w.id, m.role, d.metadata->>'title' AS course_title
  FROM class_workspace_members m
  JOIN platform_accounts owner ON owner.id=m.platform_account_id AND owner.state='active'
  JOIN class_workspaces w ON w.id=m.workspace_id AND w.state='active'
  JOIN course_access_directory d ON d.workspace_id=w.id AND d.state='active'
  JOIN course_access_requests teacher_request ON teacher_request.id=d.teacher_request_id AND teacher_request.state='approved'
  JOIN platform_accounts teacher ON teacher.id=d.teacher_id AND teacher.state='active'
  JOIN class_workspace_affiliations a ON a.workspace_id=w.id AND a.tenant_id=d.school_id AND a.state='active' AND a.section_id IS NOT NULL
  JOIN tenants t ON t.id=d.school_id AND t.state IN ('provisioned','open')
  JOIN course_access_requests proof ON proof.workspace_id=w.id AND proof.applicant_id=m.platform_account_id AND proof.state='approved'
    AND proof.school_id=d.school_id AND proof.academic_year=d.academic_year AND proof.semester=d.semester
    AND ((proof.kind='student' AND m.role='student' AND proof.course_id=d.id AND proof.course_version=d.version)
      OR (proof.kind='teacher' AND m.role='owner-teacher' AND proof.id=d.teacher_request_id AND proof.applicant_id=d.teacher_id))
  WHERE m.platform_account_id=$1 AND m.state='active' AND d.school_id=$2 AND d.metadata->>'schoolId'=$2
), work AS (
  SELECT a.id, a.workspace_id, r.role, r.course_title, a.title, a.state, a.due_at, a.created_at, 'assignment' AS kind,
    EXISTS(SELECT 1 FROM class_workspace_assignment_submissions s WHERE s.assignment_id=a.id AND s.platform_account_id=$1
      AND NOT EXISTS(SELECT 1 FROM class_assignment_submission_withdrawals x WHERE x.assignment_id=s.assignment_id
        AND x.platform_account_id=s.platform_account_id AND x.submitted_at=date_trunc('milliseconds',s.submitted_at))) AS submitted,
    CASE WHEN r.role='owner-teacher' THEN (SELECT count(*)::int FROM class_workspace_assignment_submissions s
      WHERE s.assignment_id=a.id AND (s.reviewed_at IS NULL OR s.reviewed_at<s.submitted_at)
      AND NOT EXISTS(SELECT 1 FROM class_assignment_submission_withdrawals x WHERE x.assignment_id=s.assignment_id
        AND x.platform_account_id=s.platform_account_id AND x.submitted_at=date_trunc('milliseconds',s.submitted_at))) ELSE 0 END AS pending_reviews
  FROM reviewed r JOIN class_workspace_assignments a ON a.workspace_id=r.id
  UNION ALL
  SELECT q.id, q.workspace_id, r.role, r.course_title, q.title, q.state, q.due_at, q.created_at, 'quiz' AS kind,
    EXISTS(SELECT 1 FROM class_workspace_quiz_responses s WHERE s.quiz_id=q.id AND s.platform_account_id=$1) AS submitted,
    CASE WHEN r.role='owner-teacher' THEN (SELECT count(*)::int FROM class_workspace_quiz_responses s
      WHERE s.quiz_id=q.id AND (s.reviewed_at IS NULL OR s.reviewed_at<s.submitted_at)) ELSE 0 END AS pending_reviews
  FROM reviewed r JOIN class_workspace_quizzes q ON q.workspace_id=r.id
), limited AS (
  SELECT * FROM work ORDER BY (state='open') DESC, due_at ASC NULLS LAST, created_at DESC, id LIMIT $3
)
SELECT (SELECT count(*)::int FROM reviewed) AS workspace_count,
  COALESCE((SELECT jsonb_agg(to_jsonb(limited)) FROM limited),'[]'::jsonb) AS items`;

function clean(value: unknown, length: number): string {
  return typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, length) : '';
}
function identifier(source: string, ...parts: unknown[]): string {
  return `${source}:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
}
function instant(value: unknown): string | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  // Ambiguous local times must not acquire the worker host's timezone.
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  try { return parseAgentAwarenessInstant(value); } catch { return null; }
}
function base(source: AgentAwarenessSource, scope: AgentAwarenessScope): Omit<ObservationData, 'id' | 'kind' | 'title' | 'detail' | 'href'> {
  return { source, schoolId: scope.schoolId, roles: ['personal'], state: 'pending', startsAt: null,
    endsAt: null, dueAt: null, publishedAt: null };
}

async function readCoursework(dependencies: SourceDependencies, scope: AgentAwarenessScope): Promise<SourceRead> {
  const [result] = await dependencies.database.query(AGENT_REVIEWED_COURSES_SQL, [scope.accountId, scope.schoolId, LIMIT + 1]);
  if (!result || !Array.isArray(result.items)) throw new Error('Invalid coursework source');
  if (Number(result.workspace_count) === 0) return { rows: [], status: 'not_connected', message: '尚未連結已核可的正式課程。' };
  let partial = result.items.length > LIMIT;
  const rows: ObservationData[] = [];
  for (const raw of result.items.slice(0, LIMIT)) {
    if (!raw || typeof raw !== 'object') { partial = true; continue; }
    const row = raw as Record<string, unknown>;
    const title = clean(row.title, 200), course = clean(row.course_title, 100);
    if (!title || typeof row.id !== 'string' || typeof row.workspace_id !== 'string' ||
        !['student', 'owner-teacher'].includes(String(row.role)) || !['assignment', 'quiz'].includes(String(row.kind)) ||
        !['open', 'closed'].includes(String(row.state))) { partial = true; continue; }
    const teacher = row.role === 'owner-teacher';
    const count = Number(row.pending_reviews);
    if (!Number.isSafeInteger(count) || count < 0 || typeof row.submitted !== 'boolean') { partial = true; continue; }
    const dueAt = instant(row.due_at);
    if (row.due_at != null && !dueAt) partial = true;
    rows.push({ ...base('coursework', scope), id: identifier('coursework', row.kind, row.workspace_id, row.id, row.role),
      kind: teacher ? 'review_queue' : row.kind as 'assignment' | 'quiz', roles: [teacher ? 'teacher' : 'student'],
      title, detail: teacher ? `${course}：${count} 份待批閱。` : `${course}：${row.submitted ? '已提交' : row.state === 'closed' ? '已關閉' : '尚未提交'}。`,
      // Platform workspaces use Classroom for both roles. /teacher/course is
      // the separate school-identity domain and must not receive platform IDs.
      href: `/classroom/course/${encodeURIComponent(row.workspace_id)}?${new URLSearchParams({ schoolId: scope.schoolId,
        [row.kind === 'quiz' ? 'quizId' : 'assignmentId']: row.id,
        ...(teacher && row.kind === 'assignment' ? { submissions: '1' } : {}) })}#${row.kind}-${encodeURIComponent(row.id)}`,
      state: teacher ? count > 0 ? 'pending' : 'completed' : row.submitted ? 'completed' : row.state === 'closed' ? 'closed' : 'pending',
      dueAt: teacher ? null : dueAt,
    });
  }
  return { rows, partial, message: partial ? '課務資料只取得部分結果；未出現的作業不代表已完成。' : undefined };
}

async function readCalendar(dependencies: SourceDependencies, scope: AgentAwarenessScope, now: number): Promise<SourceRead> {
  const [ledger] = await dependencies.database.query(`SELECT revision,records,updated_at FROM personal_import_ledgers
    WHERE platform_account_id=$1 AND school_id=$2`, [scope.accountId, scope.schoolId]);
  if (!ledger) return { rows: [], status: 'not_connected', message: '尚未同步個人課表與行程。' };
  const snapshot = parsePersonalImportSnapshot({ schoolId: scope.schoolId, revision: ledger.revision,
    records: ledger.records, updatedAt: instant(ledger.updated_at) }, scope.schoolId);
  const rows: ObservationData[] = [];
  let partial = false;
  const dayStart = Date.parse(`${classDate(new Date(now))}T00:00:00+08:00`);
  const horizon = dayStart + 7 * DAY;
  for (let day = dayStart; day < horizon; day += DAY) {
    const meetings = currentTermClassCalendarMeetings(snapshot.records, scope.schoolId, new Date(day + 12 * 60 * MINUTE));
    if (meetings.unplacedCount) partial = true;
    for (const meeting of meetings.classes) {
      if (meeting.endAt <= now) continue;
      rows.push({ ...base('calendar', scope), id: identifier('calendar', 'class', meeting.id, classDate(new Date(day))),
        kind: 'event', title: clean(meeting.title, 200), detail: '已同步的本學期課表；時間依校園節次與調課紀錄。',
        href: `/timetable?${new URLSearchParams({ schoolId: scope.schoolId, date: classDate(new Date(day)) })}`,
        startsAt: new Date(meeting.startAt).toISOString(), endsAt: new Date(meeting.endAt).toISOString() });
    }
  }
  for (const event of snapshot.records) {
    if (event.kind !== 'events') continue;
    if (validatePersonalImportRow(event).some(issue => issue.severity === 'error')) { partial = true; continue; }
    // The allDay flag preserves an actual date range; the policy excludes it
    // from appointment/conflict nudges rather than inventing a midnight meeting.
    const start = event.allDay ? Date.parse(`${event.date}T00:00:00+08:00`) : Date.parse(`${event.date}T${event.startTime}:00+08:00`);
    const end = event.allDay ? event.endDate ? Date.parse(`${event.endDate}T00:00:00+08:00`) : start + DAY
      : Date.parse(`${event.endDate || event.date}T${event.endTime}:00+08:00`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { partial = true; continue; }
    if (end <= now || start >= horizon) continue;
    rows.push({ ...base('calendar', scope), id: identifier('calendar', 'event', event.id), kind: 'event',
      title: clean(event.title, 200), detail: event.allDay ? `${event.date} 全天事項。` : '已同步的個人行程。',
      href: `/calendar?${new URLSearchParams({ schoolId: scope.schoolId, eventId: event.id })}`,
      startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), ...(event.allDay ? { allDay: true } : {}) });
  }
  rows.sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '') || a.id.localeCompare(b.id));
  partial ||= rows.length > LIMIT;
  return { rows: rows.slice(0, LIMIT), partial, message: partial ? '未排定時間或超過此次範圍的行程未納入比對。' : '核對未來七天已同步的課表與行程。' };
}

async function defaultTronclass(scope: AgentAwarenessScope, signal: AbortSignal): Promise<TronClassSnapshot> {
  const [{ createTronClassBindingService }, { createTronClassAgentGrantService }, { createTronClassIntegrationReader }] = await Promise.all([
    import('@/lib/server/tronClassBinding'), import('@/lib/server/tronClassAgentGrants'), import('@/lib/server/tronClassIntegrationSource'),
  ]);
  const ownerKey = `platform:${scope.accountId}`;
  const bindings = createTronClassBindingService();
  const grants = createTronClassAgentGrantService({ bindings });
  const grant = await grants.require(ownerKey, 'readCourseData');
  signal.throwIfAborted();
  const binding = await bindings.requireBinding(ownerKey, grant.revision);
  const assertGrant = async () => { signal.throwIfAborted(); await grants.assertCurrent(ownerKey, grant, 'readCourseData'); };
  const result = await createTronClassIntegrationReader({ bindings, budgetMs: 15_000 })(ownerKey,
    { revision: grant.revision, include: { homework: true, announcements: true, materials: false } }, signal, { binding, assertGrant });
  await assertGrant();
  return result;
}

async function readTronclass(dependencies: SourceDependencies, scope: AgentAwarenessScope, signal: AbortSignal): Promise<SourceRead> {
  if (scope.schoolId !== 'pu') return { rows: [], status: 'not_connected', message: '此校園尚未提供這個 TronClass 連線。' };
  const snapshot = await (dependencies.tronclass ?? defaultTronclass)(scope, signal);
  let partial = snapshot.partial || snapshot.errors.length > 0;
  const rows: ObservationData[] = snapshot.homework.map(item => ({ ...base('tronclass', scope),
    id: identifier('tronclass', snapshot.revision, 'homework', item.courseId, item.id), kind: 'assignment', roles: ['student'],
    title: clean(item.title, 200), detail: clean(item.courseName, 100),
    href: `/tronclass?${new URLSearchParams({ schoolId: scope.schoolId })}#tronclass-homework-${item.courseId}-${item.id}`,
    state: item.submitted === true ? 'completed' : item.submitted === false ? 'pending' : 'unknown', dueAt: instant(item.deadline),
  }));
  for (const item of snapshot.announcements) {
    const publishedAt = instant(item.publishedAt);
    if (!publishedAt) { partial = true; continue; }
    rows.push({ ...base('tronclass', scope), id: identifier('tronclass', snapshot.revision, 'announcement', item.courseId, item.id),
      kind: 'announcement', roles: ['student'], title: clean(item.title, 200), detail: clean(item.courseName, 100),
      href: `/tronclass?${new URLSearchParams({ schoolId: scope.schoolId })}`, publishedAt });
  }
  partial ||= rows.length > LIMIT;
  return { rows: rows.slice(0, LIMIT), partial, message: partial ? 'TronClass 僅取得部分資料；未知提交狀態仍待核對。' : undefined };
}

async function defaultAnnouncements(schoolId: string, signal: AbortSignal) {
  const [{ loadAnnouncementFeed }, { publicCampusFirestore }] = await Promise.all([
    import('@/app/announcements/publicAnnouncements'), import('@/lib/server/publicCampusFirestore'),
  ]);
  let partial = false;
  const check = () => signal.throwIfAborted();
  const feed = await loadAnnouncementFeed(schoolId, { db: publicCampusFirestore(), beforeRead: check, afterRead: check,
    onIncomplete: () => { partial = true; } });
  return { feed, partial };
}

async function readAnnouncements(dependencies: SourceDependencies, scope: AgentAwarenessScope, signal: AbortSignal): Promise<SourceRead> {
  const result = await (dependencies.announcements ?? defaultAnnouncements)(scope.schoolId, signal);
  const { feed } = result;
  if (feed.allUnavailable) return { rows: [], status: 'unavailable', message: '校園公告來源目前無法取得。' };
  if (!feed.sources.length && !feed.announcements.length) return { rows: [], status: 'not_connected', message: '此校園尚無可核對的公開公告來源。' };
  let partial = result.partial || feed.sources.some(source => source.status !== 'healthy');
  const rows: ObservationData[] = [];
  for (const item of feed.announcements) {
    const publishedAt = instant(item.publishedAt);
    if (item.schoolId !== scope.schoolId || !publishedAt || !clean(item.title, 200)) { partial = true; continue; }
    rows.push({ ...base('announcements', scope), id: identifier('announcements', item.id), kind: 'announcement',
      title: clean(item.title, 200), detail: clean(item.office || item.source, 200),
      href: `/announcements/${encodeURIComponent(item.id)}?${new URLSearchParams({ schoolId: scope.schoolId })}`, publishedAt });
  }
  partial ||= rows.length > LIMIT;
  return { rows: rows.slice(0, LIMIT), partial, message: partial ? '公開公告來源僅取得部分結果。' : undefined };
}

/** Worker and authenticated refresh use exactly the same server-side source readers. */
export function createAgentAwarenessSourceCollector(dependencies: SourceDependencies): AgentAwarenessSourceReader {
  const now = dependencies.now ?? Date.now;
  async function active(scope: AgentAwarenessScope, signal: AbortSignal) {
    signal.throwIfAborted();
    const rows = await dependencies.database.query("SELECT id FROM platform_accounts WHERE id=$1 AND state='active'", [scope.accountId]);
    if (rows.length !== 1) throw new NuniError(401, 'SIGN_IN_REQUIRED');
    signal.throwIfAborted();
  }
  return async (scope, preferences, signal) => {
    await active(scope, signal);
    const readers = { coursework: () => readCoursework(dependencies, scope), calendar: () => readCalendar(dependencies, scope, now()),
      tronclass: () => readTronclass(dependencies, scope, signal), announcements: () => readAnnouncements(dependencies, scope, signal) };
    const results = await Promise.all(AGENT_AWARENESS_SOURCES.map(async source => {
      const disabled: AgentSourceSnapshot = { source, status: 'disabled', coverage: 'none', checkedAt: null,
        validUntil: null, itemCount: 0, message: null };
      if (!preferences.enabled || !preferences.sources[source]) return { source: disabled, rows: [] as SourceObservation[] };
      try {
        const result = await readers[source]();
        signal.throwIfAborted();
        const checkedAt = new Date(now()).toISOString(), validUntil = new Date(now() + 10 * MINUTE).toISOString();
        const status = result.status ?? 'ready';
        if (status !== 'ready') return { source: { ...disabled, status, checkedAt, message: result.message ?? null }, rows: [] };
        const rows = result.rows.map(row => ({ ...row, version: agentObservationVersion(row), observedAt: checkedAt, validUntil }));
        return { source: { source, status, coverage: result.partial ? 'partial' : 'complete', checkedAt, validUntil,
          itemCount: rows.length, message: result.message ?? null } satisfies AgentSourceSnapshot, rows };
      } catch (error) {
        signal.throwIfAborted();
        const disconnected = error instanceof NuniError && [401, 403, 409].includes(error.status);
        return { source: { ...disabled, status: disconnected ? 'not_connected' : 'unavailable', checkedAt: new Date(now()).toISOString(),
          message: source === 'tronclass' && disconnected ? '請重新連結 TronClass，並確認已允許助理讀取課程資料。' : '這次無法核對來源，稍後會再試。' } as AgentSourceSnapshot, rows: [] };
      }
    }));
    // Account closure during a remote read cannot publish a successful observation.
    await active(scope, signal);
    return { sources: results.map(result => result.source), observations: results.flatMap(result => result.rows) };
  };
}
