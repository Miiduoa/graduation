import { findSchoolById } from './schools';
import { toInternalSchoolId, toPublicSchoolId } from './schoolIds';

export type NotificationListMode = 'all' | 'unread';

export type NotificationCategory =
  | 'all'
  | 'course'
  | 'campus'
  | 'social'
  | 'services'
  | 'assistant'
  | 'other';

export const NOTIFICATION_CATEGORIES: ReadonlyArray<{
  value: NotificationCategory;
  label: string;
  types: readonly string[];
}> = [
  { value: 'all', label: '全部類型', types: [] },
  {
    value: 'course',
    label: '課業與點名',
    types: [
      'assignment',
      'assignment_due',
      'homework',
      'quiz',
      'grade',
      'feedback',
      'material',
      'unread_material',
      'course_material',
      'live_session',
      'assignment_submission',
      'class_reminder',
    ],
  },
  { value: 'campus', label: '公告與活動', types: ['announcement', 'event'] },
  {
    value: 'social',
    label: '訊息與邀請',
    types: [
      'message',
      'group_post',
      'group_invite',
      'friend_request',
      'friend_invite',
      'friend_accepted',
    ],
  },
  {
    value: 'services',
    label: '訂單與生活',
    types: ['order', 'menu_subscription', 'leave', 'library_due', 'reminder'],
  },
  { value: 'assistant', label: '助理回覆', types: ['assistant_reply', 'ai_proactive'] },
  { value: 'other', label: '其他通知', types: ['system'] },
];

export function notificationListFilter<T extends { read: boolean }>(
  rows: readonly T[],
  mode: NotificationListMode,
  unconfirmed: (row: T) => boolean = () => false,
): T[] {
  return rows.filter((row) => mode === 'all' || !row.read || unconfirmed(row));
}

const TYPE_LABELS: Record<string, string> = {
  announcement: '公告',
  event: '活動',
  group_post: '群組貼文',
  group_invite: '群組邀請',
  assignment: '作業',
  assignment_due: '作業提醒',
  assignment_submission: '待批改作業',
  homework: '作業',
  quiz: '測驗',
  grade: '成績',
  feedback: '課業回饋',
  material: '教材',
  unread_material: '未讀教材',
  course_material: '教材',
  live_session: '課堂點名',
  order: '訂單與取餐',
  menu_subscription: '菜單訂閱',
  leave: '請假',
  message: '私訊',
  system: '系統',
  ai_proactive: '助理提醒',
  friend_request: '好友邀請',
  friend_invite: '好友邀請',
  friend_accepted: '好友回覆',
  library_due: '借閱提醒',
  class_reminder: '上課提醒',
  reminder: '提醒',
  assistant_reply: '助理回覆',
};

export function notificationTypeLabel(type: string): string {
  return Object.prototype.hasOwnProperty.call(TYPE_LABELS, type) ? TYPE_LABELS[type] : '其他通知';
}

const categoryByType = new Map<string, NotificationCategory>();
for (const { value, types } of NOTIFICATION_CATEGORIES) {
  for (const type of types) categoryByType.set(type, value);
}

export function notificationCategory(type: string): NotificationCategory {
  return categoryByType.get(type) ?? 'other';
}

export function matchesNotificationFilter(
  row: { type: string; title: string; body?: string | null },
  q: string,
  category: NotificationCategory,
): boolean {
  if (category !== 'all' && category !== notificationCategory(row.type)) return false;
  const needle = q.trim().normalize('NFKC').toLowerCase();
  if (!needle) return true;
  return [row.title, row.body ?? '', notificationTypeLabel(row.type)].some((field) =>
    field.normalize('NFKC').toLowerCase().includes(needle),
  );
}

export function notificationCampusLabel(data?: Record<string, unknown>): string {
  const id = typeof data?.schoolId === 'string' ? data.schoolId.trim() : '';
  if (!id) return '未標示校園';
  const school = findSchoolById(toInternalSchoolId(id)) ?? findSchoolById(toPublicSchoolId(id));
  return school?.name ?? `校園（${id}）`;
}

/** Figma M43 segments: 課務 = course; 生活 = services + campus + social; other only under 全部. */
export type NotificationSegment = 'all' | 'course' | 'life';

export const NOTIFICATION_SEGMENTS: ReadonlyArray<{
  value: NotificationSegment;
  label: string;
  categories: readonly NotificationCategory[];
}> = [
  { value: 'all', label: '全部', categories: [] },
  { value: 'course', label: '課務', categories: ['course'] },
  { value: 'life', label: '生活', categories: ['services', 'campus', 'social'] },
];

export function matchesNotificationSegment(
  row: { type: string },
  segment: NotificationSegment,
): boolean {
  if (segment === 'all') return true;
  const spec = NOTIFICATION_SEGMENTS.find((item) => item.value === segment);
  return !!spec && spec.categories.includes(notificationCategory(row.type));
}
