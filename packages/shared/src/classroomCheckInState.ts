/**
 * Student view of one nuni classroom session (LA551–LA564). Derived only from
 * what the server returned; a check-in or makeup request is never shown as done
 * until a follow-up read confirms it.
 */
export type ClassroomCheckInSession = {
  state: 'open' | 'closed' | string;
  checkedInByMe?: boolean;
  makeupRequestState?: string;
};

export type ClassroomStudentState =
  | 'check-in' // LA552 簽到這堂課
  | 'checked-in' // LA554 你已簽到
  | 'closed-absent' // LA555 課堂已結束
  | 'makeup-pending' // LA557 等待老師處理
  | 'makeup-rejected' // LA558 這次沒有補簽
  | 'makeup-accepted' // LA559 補簽已通過
  | 'read-only'; // LA560 封存課程：只能查看

export function classroomStudentState(
  session: ClassroomCheckInSession,
  courseActive: boolean,
): ClassroomStudentState {
  if (session.makeupRequestState === 'accepted') return 'makeup-accepted';
  if (session.checkedInByMe) return 'checked-in';
  if (!courseActive) return 'read-only';
  if (session.state === 'open') return 'check-in';
  if (session.makeupRequestState === 'pending') return 'makeup-pending';
  if (session.makeupRequestState === 'rejected') return 'makeup-rejected';
  return 'closed-absent';
}

export const CLASSROOM_STATE_TITLES: Record<ClassroomStudentState, string> = {
  'check-in': '簽到這堂課',
  'checked-in': '你已簽到',
  'closed-absent': '課堂已結束',
  'makeup-pending': '等待老師處理',
  'makeup-rejected': '這次沒有補簽',
  'makeup-accepted': '補簽已通過',
  'read-only': '封存課程簽到紀錄',
};

/** Pill for a session row in the list (LA551 / LA560). */
export function classroomSessionPill(
  session: ClassroomCheckInSession,
  courseActive: boolean,
): { label: string; tone: 'brand' | 'neutral' | 'success' | 'warning' | 'danger' } {
  if (!courseActive) {
    return session.checkedInByMe || session.makeupRequestState === 'accepted'
      ? { label: '已簽到', tone: 'success' }
      : { label: '未簽到', tone: 'neutral' };
  }
  if (session.state === 'open') return { label: '進行中', tone: 'brand' };
  return { label: '已結束', tone: 'neutral' };
}

/** 記錄範圍 row: what this check-in writes to (not the school's official attendance). */
export const CLASSROOM_RECORD_SCOPE = 'nuni 課堂簽到';
