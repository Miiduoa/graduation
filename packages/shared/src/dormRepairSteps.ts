import { DORM_TICKET_LABELS, type DormTicketStatus } from './dormWorkflow';

/**
 * Figma R463–R480 (dorm.repairs, staff side). Each status change is confirmed
 * first, and its receipt is shown only after the server accepted the write.
 */
export type DormRepairStep = {
  /** The button that opens the confirmation. */
  action: string;
  /** Confirmation title. */
  confirmTitle: string;
  /** Confirm button label. */
  confirmLabel: string;
  /** Receipt title after the server accepted the change. */
  doneTitle: string;
  /** Title when the write was rejected or could not be confirmed. */
  failedTitle: string;
  next: DormTicketStatus;
  /** 「舊狀態 → 新狀態」 row. */
  change: string;
};

const STEP_COPY: Partial<Record<DormTicketStatus, Omit<DormRepairStep, 'change'>>> = {
  sent: {
    action: '受理報修工單',
    confirmTitle: '受理報修工單',
    confirmLabel: '確認受理',
    doneTitle: '報修工單已受理',
    failedTitle: '受理報修工單未完成',
    next: 'received',
  },
  received: {
    action: '標記已安排維修',
    confirmTitle: '標記已安排維修',
    confirmLabel: '確認標記',
    doneTitle: '工單已標記安排維修',
    failedTitle: '標記已安排維修未完成',
    next: 'scheduled',
  },
  scheduled: {
    action: '通知住戶驗收',
    confirmTitle: '確認通知住戶驗收',
    confirmLabel: '確認通知',
    doneTitle: '已通知住戶確認',
    failedTitle: '通知住戶驗收未完成',
    next: 'fixed',
  },
};

const SHORT_LABELS: Record<DormTicketStatus, string> = {
  sent: '已送出',
  received: '輔導員已收到',
  scheduled: '已安排維修',
  fixed: '已修好，請住戶確認',
  closed: '已結案',
};

/** The next staff step for a ticket, or null when it waits on the resident or is closed. */
export function dormRepairStep(status: DormTicketStatus): DormRepairStep | null {
  const copy = STEP_COPY[status];
  if (!copy) return null;
  return { ...copy, change: `${SHORT_LABELS[status]} → ${SHORT_LABELS[copy.next]}` };
}

export const DORM_REPAIR_DETAILS_COPY = {
  action: '儲存維修安排',
  doneTitle: '維修安排已儲存',
  failedTitle: '儲存維修安排未完成',
} as const;

/** Kept on every unconfirmed write so staff know the form was not lost. */
export const DORM_REPAIR_UNSAVED = '資料未確認儲存，已保留本次填寫內容。';

/**
 * R477 / R478: a fixed ticket waits for the resident; a ticket the resident
 * reopened after it was marked fixed reads 住戶回報仍未修好.
 */
export function dormRepairResidentState(ticket: {
  dormStatus: DormTicketStatus;
  history: readonly { status: DormTicketStatus }[];
}): 'awaiting' | 'reopened' | null {
  if (ticket.dormStatus === 'fixed') return 'awaiting';
  if (ticket.dormStatus !== 'sent') return null;
  const statuses = ticket.history.map((entry) => entry.status);
  const last = statuses.lastIndexOf('sent');
  return last > 0 && statuses.slice(0, last).some((status) => status === 'fixed' || status === 'closed')
    ? 'reopened'
    : null;
}

export const DORM_REPAIR_RESIDENT_COPY = {
  awaiting: '等待住戶驗收',
  reopened: '住戶回報仍未修好',
} as const;

export { DORM_TICKET_LABELS };
