/**
 * 任務紀錄（Figma M19）的共用模型：把助理建立行程的紀錄（單筆行程、多筆安排）
 * 整理成同一種任務列，讓 App 與網頁用一樣的狀態文字與分組。
 *
 * 只整理呼叫端讀到的本機或帳號紀錄，不會補出任何資料；`done` 只代表已讀回
 * 伺服器或行事曆的結果（已核對），未讀回的一律是待核對。
 */
import type { AssistantCalendarEvent } from './assistantExecution';
import type { StatusPillStatus } from './statusPill';

export type AssistantTaskLogStatus =
  /** 部分行程已核對，其餘尚未完成。 */
  | 'partial'
  /** 已送出，但尚未讀回結果。 */
  | 'needsCheck'
  /** 已預覽，等使用者確認。 */
  | 'pending'
  /** 正在送出或核對。 */
  | 'checking'
  /** 沒有建立（衝突、權限或來源變更）。 */
  | 'blocked'
  | 'done'
  | 'cancelled';

export type AssistantTaskLogItem = {
  /** 單筆行程為 mutation id，多筆安排為 plan id。 */
  id: string;
  kind: 'event' | 'batch';
  title: string;
  status: AssistantTaskLogStatus;
  /** 一行狀態，例如 「3 段已加入・1 段待處理」 或 「12/11 19:00–20:00」。 */
  statusLine: string;
  /** ISO 時間，用於排序與分組。 */
  updatedAt: string;
};

/** 處理中的任務用的狀態膠囊；已完成或已取消的任務不顯示膠囊。 */
export const ASSISTANT_TASK_LOG_PILL: Readonly<
  Record<AssistantTaskLogStatus, { status: StatusPillStatus; label: string } | null>
> = {
  partial: { status: 'unknown', label: '部分完成' },
  needsCheck: { status: 'unknown', label: '待核對' },
  pending: { status: 'pending', label: '待確認' },
  checking: { status: 'verifying', label: '核對中' },
  blocked: { status: 'error', label: '未建立' },
  done: null,
  cancelled: null,
};

export function isAssistantTaskLogFinished(status: AssistantTaskLogStatus): boolean {
  return status === 'done' || status === 'cancelled';
}

/** 新到舊排序後分成「處理中」與「已完成」。 */
export function splitAssistantTaskLog(items: readonly AssistantTaskLogItem[]): {
  active: AssistantTaskLogItem[];
  finished: AssistantTaskLogItem[];
} {
  const ordered = [...items].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return {
    active: ordered.filter((item) => !isAssistantTaskLogFinished(item.status)),
    finished: ordered.filter((item) => isAssistantTaskLogFinished(item.status)),
  };
}

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

function taipeiDay(at: number): string {
  return new Date(at + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

function monthDay(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)}/${Number(day)}`;
}

/** 依台灣日期分組：「今天」「昨天」，其餘為 `M/D`。時間無法解析的放在最後的「較早」。 */
export function assistantTaskLogSections(
  items: readonly AssistantTaskLogItem[],
  now: number = Date.now(),
): Array<{ title: string; items: AssistantTaskLogItem[] }> {
  const today = taipeiDay(now);
  const yesterday = taipeiDay(now - 24 * 60 * 60 * 1000);
  const sections: Array<{ title: string; items: AssistantTaskLogItem[] }> = [];
  for (const item of items) {
    const at = Date.parse(item.updatedAt);
    const day = Number.isFinite(at) ? taipeiDay(at) : '';
    const title = !day ? '較早' : day === today ? '今天' : day === yesterday ? '昨天' : monthDay(day);
    const section = sections.find((entry) => entry.title === title);
    if (section) section.items.push(item);
    else sections.push({ title, items: [item] });
  }
  return sections;
}

/** 行程時間的一行文字：`M/D HH:mm–HH:mm`，全天為 `M/D 全天`。 */
export function assistantEventTimeLabel(event: AssistantCalendarEvent): string {
  const day = monthDay(event.date);
  if (event.allDay) return `${day} 全天`;
  return event.startTime && event.endTime
    ? `${day} ${event.startTime}–${event.endTime}`
    : day;
}

/** 多筆安排的一行進度：「2 段已加入・1 段待處理」。 */
export function assistantBatchProgressLine(verified: number, total: number): string {
  const remaining = Math.max(0, total - verified);
  if (!verified) return `${total} 段待處理`;
  return remaining ? `${verified} 段已加入・${remaining} 段待處理` : `${verified} 段已加入`;
}
