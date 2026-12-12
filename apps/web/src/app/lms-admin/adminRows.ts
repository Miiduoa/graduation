import { gradebookCsvCell } from '@/lib/teacherGradebookExport';
import { getSupabaseClient } from '@/lib/supabaseClient';

const courses = {
  title: '課程列表',
  source: 'courses',
  select: 'id,title,created_at,is_archived,profiles!courses_owner_id_fkey(display_name),academic_terms(display_name)',
  columns: ['課程', '授課教師', '學期', '狀態', '建立時間'],
};
export const tables = {
  courses,
  term: { ...courses, title: '本學期課程', select: courses.select.replace('academic_terms(display_name)', 'academic_terms!inner(display_name,is_current)') },
  members: { title: '課程成員', source: 'course_members',
    select: 'course_id,user_id,role,joined_at,profiles(display_name),courses(title)',
    columns: ['課程', '成員', '使用者編號', '角色', '加入時間'] },
  audit: { title: '最近操作', source: 'audit_logs',
    select: 'id,created_at,actor_id,action,entity_type,entity_id,profiles(display_name)',
    columns: ['時間', '操作者', '操作', '對象', '對象編號'] },
  exports: { title: '匯出工作', source: 'report_export_jobs',
    select: 'id,created_at,report_kind,scope_course_id,format,status,row_count,updated_at,courses(title)',
    columns: ['建立時間', '報表', '範圍', '格式', '狀態', '筆數', '更新時間'] },
  notifications: { title: '通知紀錄', source: 'notification_push_logs',
    select: 'id,created_at,notification_id,status,http_status',
    columns: ['時間', '通知編號', '狀態', 'HTTP'] },
};

export type AdminList = keyof typeof tables;
export type AdminRow = { id: string; cells: string[] };
type Entry = Record<string, unknown>;
const labels = new Map(Object.entries({
  INSERT: '新增', UPDATE: '更新', DELETE: '刪除', forum_posts: '討論區貼文', grade_scores: '成績',
  teacher: '教師', assistant: '助教', student: '學生', queued: '排隊中', running: '處理中', ready: '已完成',
  failed: '失敗', attempted: '已嘗試', success: '成功', grade_item_scores: '評分明細', grade_rollups: '成績統計',
  quiz_overview: '測驗概況', live_attendance: '直播出席', course_engagement: '課程參與度',
}));
const dateFormat = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const value = (field: unknown) => typeof field === 'string' && field.trim() ? field.trim() : typeof field === 'number' ? String(field) : '—';
const label = (field: unknown) => labels.get(value(field)) ?? value(field);
const time = (field: unknown) => typeof field === 'string' && Number.isFinite(Date.parse(field)) ? dateFormat.format(new Date(field)) : '—';
function nested(field: unknown, name = 'display_name') {
  return field && typeof field === 'object' ? (field as Entry)[name] : null;
}
export function adminRow(kind: AdminList, entry: Entry): AdminRow {
  const person = nested(entry.profiles);
  const title = nested(entry.courses, 'title');
  const id = value(entry.id);
  const created = time(entry.created_at);
  switch (kind) {
    case 'term':
    case 'courses':
      return { id, cells: [value(entry.title), value(person), value(nested(entry.academic_terms)),
        entry.is_archived === true ? '已封存' : entry.is_archived === false ? '未封存' : '—', created] };
    case 'members':
      return { id: JSON.stringify([entry.course_id, entry.user_id]), cells: [value(title ?? entry.course_id),
        value(person), value(entry.user_id), label(entry.role), time(entry.joined_at)] };
    case 'audit':
      return { id, cells: [created, value(person ?? entry.actor_id), label(entry.action), label(entry.entity_type), value(entry.entity_id)] };
    case 'notifications':
      return { id, cells: [created, value(entry.notification_id), label(entry.status), value(entry.http_status)] };
    case 'exports':
      return { id, cells: [created, label(entry.report_kind), value(title ?? entry.scope_course_id), value(entry.format).toUpperCase(),
        label(entry.status), value(entry.row_count), time(entry.updated_at)] };
  }
}

export const isUuid = (text: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(text);

export async function readAdminRows(kind: AdminList, courseId: string, notification: string) {
  const client = getSupabaseClient();
  if (!client || (courseId && !isUuid(courseId)) || (notification && !isUuid(notification))) throw Error();
  const spec = tables[kind];
  let query = client.from(spec.source).select(spec.select);
  if (kind === 'term') query = query.eq('academic_terms.is_current', true);
  if (kind === 'members' && courseId) query = query.eq('course_id', courseId);
  if (kind === 'notifications' && notification) query = query.eq('notification_id', notification);
  const maximum = kind === 'members' ? 300 : kind === 'notifications' ? 120 : 200;
  const { data, error } = await query.order(kind === 'members' ? 'joined_at' : 'created_at', { ascending: false }).limit(maximum + 1);
  if (error || !Array.isArray(data)) throw Error();
  return { rows: data.slice(0, maximum).map((entry: Entry) => adminRow(kind, entry)), partial: data.length > maximum };
}

export function tableCsv(kind: AdminList, rows: AdminRow[]) {
  return '\uFEFF' + [tables[kind].columns, ...rows.map(row => row.cells)]
    .map(row => row.map(gradebookCsvCell).join(',')).join('\r\n') + '\r\n';
}
