/**
 * Copy and state mapping for the student check-in flow (Figma M13 / M14 and the
 * LA181–LA187, LA551–LA566, R790–R795 state frames). Kept apart from the screens so
 * both the check-in and the result screen read the same words.
 */
import type { AttendanceReceipt } from '@campus/shared/src/attendanceReliability';
import type { StatusPillTone } from '@campus/shared/src/statusPill';

export type ReceiptStatus = AttendanceReceipt['status'];

/** Status value shown in the 出席狀態 summary row. */
export const RECEIPT_STATUS_LABEL: Record<ReceiptStatus, string> = {
  present: '已出席',
  late: '已記錄遲到',
  absent: '已登記缺席',
  excused: '已登記請假',
};

export const RECEIPT_STATUS_TONE: Record<ReceiptStatus, StatusPillTone> = {
  present: 'success',
  late: 'warning',
  absent: 'danger',
  excused: 'neutral',
};

/** Heading of the receipt card. A teacher correction keeps its own value line. */
export function receiptHeading(receipt: AttendanceReceipt): string {
  if (receipt.status === 'excused') return '教師已核定請假';
  if (receipt.status === 'absent') return '教師已登記缺席';
  if (receipt.source === 'manual') return '教師已補登出席';
  return '簽到完成';
}

/** Check-in failure kinds, one per Figma state frame. */
export type CheckInIssueKind = 'expired' | 'rejected' | 'unauthenticated' | 'pending';

export const CHECK_IN_ISSUE_COPY: Record<CheckInIssueKind, { title: string; message: string }> = {
  expired: { title: '簽到碼已到期', message: '請使用教師重新提供的簽到碼' },
  rejected: { title: '簽到沒有成功', message: '請重新核對課堂與簽到碼。' },
  unauthenticated: { title: '登入已失效', message: '請重新登入後再簽到' },
  pending: { title: '課堂簽到待確認', message: '尚未收到簽到收據' },
};

/** Classify a callable error. A lost response stays `pending` and is never success. */
export function checkInIssueKind(error: unknown): CheckInIssueKind {
  const code = String((error as { code?: unknown })?.code ?? '')
    .replace('functions/', '')
    .toLowerCase();
  if (code === 'deadline-exceeded') return 'expired';
  if (code === 'unauthenticated') return 'unauthenticated';
  if (
    code === 'permission-denied' ||
    code === 'failed-precondition' ||
    code === 'not-found' ||
    code === 'invalid-argument'
  )
    return 'rejected';
  // A QR that belongs to another class is rejected locally with a plain Error.
  if (!code && error instanceof Error && /簽到碼|QR Code/.test(error.message)) return 'rejected';
  return 'pending';
}

function taipeiParts(millis: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(millis));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

/** 「12/11」 in Taipei time. */
export function formatMonthDay(millis: number | null): string | null {
  if (millis == null || !Number.isFinite(millis)) return null;
  const p = taipeiParts(millis);
  return `${p.month}/${p.day}`;
}

/** 「14:05」 in Taipei time. */
export function formatClock(millis: number | null): string | null {
  if (millis == null || !Number.isFinite(millis)) return null;
  const p = taipeiParts(millis);
  return `${p.hour}:${p.minute}`;
}

export function isoMillis(value: string | null | undefined): number | null {
  if (!value) return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : null;
}
