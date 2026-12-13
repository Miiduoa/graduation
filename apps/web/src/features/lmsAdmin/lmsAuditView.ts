/** Read-only views for 教學稽核紀錄 (audit_logs) and 教師工作量 (admin_teacher_workload). */

export type AuditRow = {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  payload: Record<string, unknown> | null;
  created_at: string;
};

const ACTION_LABELS: Record<string, string> = {
  INSERT: '新增',
  UPDATE: '修改',
  DELETE: '刪除',
  'forum.moderate': '管理論壇',
  'grades.export': '匯出成績',
  'grades.matrix_write': '修改成績',
  'grades.structure': '調整成績結構',
  'members.bulk_import': '匯入課程成員',
};

const ENTITY_LABELS: Record<string, string> = {
  forum_posts: '論壇貼文',
  grade_scores: '成績',
  grade_items: '成績項目',
  course_members: '課程成員',
  course_role_capabilities: '課程角色權限',
  courses: '課程',
};

const FIELD_LABELS: Record<string, string> = {
  score: '分數',
  allowed: '允許',
  topic_id: '討論主題',
  body_snippet: '內容摘要',
  edited: '已編輯',
  grade_item_id: '成績項目',
  student_id: '學生',
  role: '角色',
  capability: '權限項目',
};

export function auditActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function auditEntityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType] ?? entityType;
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (value === true) return '是';
  if (value === false) return '否';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

/** Turns a payload into label/value rows; `x_old` + `x_new` pairs read 「old → new」. */
export function auditPayloadRows(
  payload: Record<string, unknown> | null,
): Array<{ label: string; value: string }> {
  if (!payload || typeof payload !== 'object') return [];
  const rows: Array<{ label: string; value: string }> = [];
  const used = new Set<string>();
  for (const key of Object.keys(payload)) {
    if (used.has(key)) continue;
    const pair = /^(.*)_(old|new)$/.exec(key);
    if (pair) {
      const base = pair[1];
      const oldKey = `${base}_old`;
      const newKey = `${base}_new`;
      used.add(oldKey);
      used.add(newKey);
      const label = FIELD_LABELS[base] ?? base;
      const from = oldKey in payload ? formatValue(payload[oldKey]) : '—';
      const to = newKey in payload ? formatValue(payload[newKey]) : '—';
      rows.push({ label, value: `${from} → ${to}` });
      continue;
    }
    used.add(key);
    rows.push({ label: FIELD_LABELS[key] ?? key, value: formatValue(payload[key]) });
  }
  return rows;
}

export function formatAuditTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export type WorkloadRow = {
  teacher_id: string;
  course_id: string;
  announcements_authored: number;
  forum_posts_authored: number;
  submissions_graded: number;
  essay_manual_scored: number;
  live_sessions_hosted: number;
};

export type TeacherWorkload = {
  teacherId: string;
  name: string;
  announcements: number;
  forumPosts: number;
  graded: number;
  essayReviews: number;
  liveSessions: number;
};

/** Sums each teacher's counts across courses. A missing name reads 「教師」 plus a short id. */
export function summarizeWorkload(
  rows: readonly WorkloadRow[],
  names: ReadonlyMap<string, string>,
): TeacherWorkload[] {
  const byTeacher = new Map<string, TeacherWorkload>();
  for (const row of rows) {
    const current =
      byTeacher.get(row.teacher_id) ??
      ({
        teacherId: row.teacher_id,
        name: names.get(row.teacher_id)?.trim() || `教師 ${row.teacher_id.slice(0, 6)}`,
        announcements: 0,
        forumPosts: 0,
        graded: 0,
        essayReviews: 0,
        liveSessions: 0,
      } satisfies TeacherWorkload);
    current.announcements += Number(row.announcements_authored) || 0;
    current.forumPosts += Number(row.forum_posts_authored) || 0;
    current.graded += Number(row.submissions_graded) || 0;
    current.essayReviews += Number(row.essay_manual_scored) || 0;
    current.liveSessions += Number(row.live_sessions_hosted) || 0;
    byTeacher.set(row.teacher_id, current);
  }
  return [...byTeacher.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}

export function filterWorkload(rows: readonly TeacherWorkload[], query: string): TeacherWorkload[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter(
    (row) => row.name.toLowerCase().includes(q) || row.teacherId.toLowerCase().includes(q),
  );
}
