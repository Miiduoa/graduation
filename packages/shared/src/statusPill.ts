/**
 * One mapping from a work item's state to the words and tone of its status pill,
 * shared by the app (`apps/mobile/src/ui/kit/StatusPill`) and the web
 * (`apps/web/src/components/ui/StatusPill`). Colour is never the only signal:
 * every pill shows its text and an icon.
 */

export type StatusPillTone = 'brand' | 'neutral' | 'success' | 'warning' | 'danger';

/** Generic lifecycle of a request, submission or order. */
export type StatusPillStatus =
  | 'pending'
  | 'processing'
  | 'verifying'
  | 'done'
  | 'unknown'
  | 'cancelled'
  | 'error';

export type StatusPillSpec = { label: string; tone: StatusPillTone };

export const STATUS_PILL_SPEC: Readonly<Record<StatusPillStatus, StatusPillSpec>> = {
  pending: { label: '待處理', tone: 'warning' },
  processing: { label: '處理中', tone: 'brand' },
  verifying: { label: '核對中', tone: 'neutral' },
  done: { label: '已完成', tone: 'success' },
  // The server has not confirmed the result: never shown as success.
  unknown: { label: '待確認', tone: 'warning' },
  cancelled: { label: '已取消', tone: 'neutral' },
  error: { label: '未完成', tone: 'danger' },
};

export function statusPillSpec(status: StatusPillStatus, label?: string): StatusPillSpec {
  const spec = STATUS_PILL_SPEC[status];
  return label ? { label, tone: spec.tone } : spec;
}
