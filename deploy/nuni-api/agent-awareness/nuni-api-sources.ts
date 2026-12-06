import { createHash } from 'node:crypto';
import {
  AGENT_AWARENESS_SOURCES,
  defaultAgentAwarenessPreferences,
  type AgentAwarenessPreferences,
  type AgentAwarenessSource,
  type AgentSourceSnapshot,
  type SourceObservation,
} from './delivery-policy';
import { classDate, currentTermClassCalendarMeetings } from './nuni-api-calendar';
import type {
  PackagedAwarenessDatabase,
  PackagedAwarenessScope,
  PackagedAwarenessSourceReader,
  PackagedAwarenessSourceResult,
} from './production-host';

const LIMIT = 250;
const MINUTE = 60_000;
const DAY = 86_400_000;
type ObservationData = Omit<SourceObservation, 'observedAt' | 'validUntil' | 'version'>;
type SourceRead = { rows: ObservationData[]; partial?: boolean; message?: string;
  status?: 'ready' | 'not_connected' | 'unavailable' };

/** Same administrator-reviewed membership/term/version gate used by the Web source reader. */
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
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
function observationVersion(row: ObservationData): string {
  return createHash('sha256').update(JSON.stringify([
    row.id, row.source, row.schoolId, row.kind, [...row.roles].sort(),
    row.title, row.detail, row.href, row.state, row.startsAt, row.endsAt, row.dueAt, row.publishedAt, row.allDay === true,
  ])).digest('hex');
}
function asPreferences(value: unknown): AgentAwarenessPreferences {
  if (!value || typeof value !== 'object') return defaultAgentAwarenessPreferences();
  const row = value as Record<string, unknown>;
  const sources = row.sources && typeof row.sources === 'object' ? row.sources as Record<string, unknown> : {};
  return {
    ...defaultAgentAwarenessPreferences(),
    enabled: row.enabled === true,
    sources: {
      coursework: sources.coursework !== false,
      calendar: sources.calendar !== false,
      announcements: sources.announcements === true,
      tronclass: sources.tronclass === true,
    },
  };
}
function base(source: AgentAwarenessSource, scope: PackagedAwarenessScope): Omit<ObservationData, 'id' | 'kind' | 'title' | 'detail' | 'href'> {
  return { source, schoolId: scope.schoolId, roles: ['personal'], state: 'pending', startsAt: null,
    endsAt: null, dueAt: null, publishedAt: null };
}

async function readCoursework(database: PackagedAwarenessDatabase, scope: PackagedAwarenessScope): Promise<SourceRead> {
  const [result] = await database.query(AGENT_REVIEWED_COURSES_SQL, [scope.accountId, scope.schoolId, LIMIT + 1]);
  if (!result || !Array.isArray(result.items)) throw new Error('Invalid coursework source');
  if (Number(result.workspace_count) === 0) return { rows: [], status: 'not_connected', message: '尚未連結已核可的正式課程。' };
  let partial = result.items.length > LIMIT;
  const rows: ObservationData[] = [];
  for (const raw of result.items.slice(0, LIMIT)) {
    if (!raw || typeof raw !== 'object') { partial = true; continue; }
    const row = raw as Record<string, unknown>;
    const title = clean(row.title, 200), course = clean(row.course_title, 100);
    if (!title || typeof row.id !== 'string' || typeof row.workspace_id !== 'string'
      || !['student', 'owner-teacher'].includes(String(row.role)) || !['assignment', 'quiz'].includes(String(row.kind))
      || !['open', 'closed'].includes(String(row.state))) { partial = true; continue; }
    const teacher = row.role === 'owner-teacher';
    const count = Number(row.pending_reviews);
    if (!Number.isSafeInteger(count) || count < 0 || typeof row.submitted !== 'boolean') { partial = true; continue; }
    const dueAt = instant(row.due_at);
    if (row.due_at != null && !dueAt) partial = true;
    rows.push({ ...base('coursework', scope), id: identifier('coursework', row.kind, row.workspace_id, row.id, row.role),
      kind: teacher ? 'review_queue' : String(row.kind), roles: [teacher ? 'teacher' : 'student'],
      title, detail: teacher ? `${course}：${count} 份待批閱。` : `${course}：${row.submitted ? '已提交' : row.state === 'closed' ? '已關閉' : '尚未提交'}。`,
      href: `/classroom/course/${encodeURIComponent(row.workspace_id)}?${new URLSearchParams({ schoolId: scope.schoolId,
        [row.kind === 'quiz' ? 'quizId' : 'assignmentId']: String(row.id),
        ...(teacher && row.kind === 'assignment' ? { submissions: '1' } : {}) })}#${row.kind}-${encodeURIComponent(String(row.id))}`,
      state: teacher ? count > 0 ? 'pending' : 'completed' : row.submitted ? 'completed' : row.state === 'closed' ? 'closed' : 'pending',
      dueAt: teacher ? null : dueAt,
    });
  }
  return { rows, partial, message: partial ? '課務資料只取得部分結果；未出現的作業不代表已完成。' : undefined };
}

async function readCalendar(database: PackagedAwarenessDatabase, scope: PackagedAwarenessScope, now: number): Promise<SourceRead> {
  const [ledger] = await database.query(`SELECT revision,records,updated_at FROM personal_import_ledgers
    WHERE platform_account_id=$1 AND school_id=$2`, [scope.accountId, scope.schoolId]);
  if (!ledger) return { rows: [], status: 'not_connected', message: '尚未同步個人課表與行程。' };
  const records = Array.isArray(ledger.records) ? ledger.records as Record<string, unknown>[] : [];
  const rows: ObservationData[] = [];
  let partial = false;
  const dayStart = Date.parse(`${classDate(new Date(now))}T00:00:00+08:00`);
  const horizon = dayStart + 7 * DAY;
  for (let day = dayStart; day < horizon; day += DAY) {
    const meetings = currentTermClassCalendarMeetings(records, scope.schoolId, new Date(day + 12 * 60 * MINUTE));
    if (meetings.unplacedCount) partial = true;
    for (const meeting of meetings.classes) {
      if (meeting.endAt <= now) continue;
      const title = clean(meeting.title, 200);
      if (!title) { partial = true; continue; }
      rows.push({ ...base('calendar', scope), id: identifier('calendar', 'class', meeting.id, classDate(new Date(day))),
        kind: 'event', title, detail: '已同步的本學期課表；時間依校園節次與調課紀錄。',
        href: `/timetable?${new URLSearchParams({ schoolId: scope.schoolId, date: classDate(new Date(day)) })}`,
        startsAt: new Date(meeting.startAt).toISOString(), endsAt: new Date(meeting.endAt).toISOString() });
    }
  }
  for (const event of records) {
    if (event.kind === 'timetable') continue;
    if (event.kind !== 'events') continue;
    const start = event.allDay === true
      ? Date.parse(`${event.date}T00:00:00+08:00`)
      : Date.parse(`${event.date}T${event.startTime}:00+08:00`);
    const end = event.allDay === true
      ? event.endDate ? Date.parse(`${event.endDate}T00:00:00+08:00`) : start + DAY
      : Date.parse(`${event.endDate || event.date}T${event.endTime}:00+08:00`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { partial = true; continue; }
    if (end <= now || start >= horizon) continue;
    const title = clean(event.title, 200);
    if (!title || typeof event.id !== 'string') { partial = true; continue; }
    rows.push({ ...base('calendar', scope), id: identifier('calendar', 'event', event.id), kind: 'event',
      title, detail: event.allDay === true ? `${event.date} 全天事項。` : '已同步的個人行程。',
      href: `/calendar?${new URLSearchParams({ schoolId: scope.schoolId, eventId: event.id })}`,
      startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
      ...(event.allDay === true ? { allDay: true as const } : {}) });
  }
  rows.sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '') || a.id.localeCompare(b.id));
  partial ||= rows.length > LIMIT;
  return { rows: rows.slice(0, LIMIT), partial,
    message: partial ? '未排定時間或超過此次範圍的行程未納入比對。' : '核對未來七天已同步的課表與行程。' };
}

function unavailable(source: AgentAwarenessSource, message: string): SourceRead {
  return { rows: [], status: 'unavailable', message };
}

export function createNuniApiAwarenessSourceReader(
  database: PackagedAwarenessDatabase,
  options: { now?: () => number } = {},
): PackagedAwarenessSourceReader<PackagedAwarenessSourceResult> {
  const clock = options.now ?? Date.now;
  return async (scope, rawPreferences, signal) => {
    signal.throwIfAborted();
    const active = await database.query("SELECT id FROM platform_accounts WHERE id=$1 AND state='active'", [scope.accountId]);
    if (active.length !== 1) throw new Error('SIGN_IN_REQUIRED');
    signal.throwIfAborted();
    const preferences = asPreferences(rawPreferences);
    const readers: Record<AgentAwarenessSource, () => Promise<SourceRead>> = {
      coursework: () => readCoursework(database, scope),
      calendar: () => readCalendar(database, scope, clock()),
      announcements: () => unavailable('announcements', '此投遞行程無法重讀公開公告來源。'),
      tronclass: () => unavailable('tronclass', '此投遞行程無法重讀 TronClass 來源。'),
    };
    const results = await Promise.all(AGENT_AWARENESS_SOURCES.map(async source => {
      const disabled: AgentSourceSnapshot = { source, status: 'disabled', coverage: 'none', checkedAt: null,
        validUntil: null, itemCount: 0, message: null };
      if (!preferences.enabled || !preferences.sources[source]) return { source: disabled, rows: [] as SourceObservation[] };
      try {
        const result = await readers[source]();
        signal.throwIfAborted();
        const checkedAt = new Date(clock()).toISOString(), validUntil = new Date(clock() + 10 * MINUTE).toISOString();
        const status = result.status ?? 'ready';
        if (status !== 'ready') return { source: { ...disabled, status, checkedAt, message: result.message ?? null }, rows: [] };
        const rows = result.rows.map(row => ({ ...row, version: observationVersion(row), observedAt: checkedAt, validUntil }));
        return { source: { source, status, coverage: result.partial ? 'partial' : 'complete', checkedAt, validUntil,
          itemCount: rows.length, message: result.message ?? null } satisfies AgentSourceSnapshot, rows };
      } catch {
        signal.throwIfAborted();
        return { source: { ...disabled, status: 'unavailable', checkedAt: new Date(clock()).toISOString(),
          message: '這次無法核對來源，稍後會再試。' } as AgentSourceSnapshot, rows: [] as SourceObservation[] };
      }
    }));
    signal.throwIfAborted();
    const stillActive = await database.query("SELECT id FROM platform_accounts WHERE id=$1 AND state='active'", [scope.accountId]);
    if (stillActive.length !== 1) throw new Error('SIGN_IN_REQUIRED');
    return { sources: results.map(result => result.source), observations: results.flatMap(result => result.rows) };
  };
}
