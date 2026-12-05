import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';

/** Whole-question reads only; a stop request or a second task keeps its own route. */
export function isAssistantFollowthroughQuestion(question: string): boolean {
  if (question.length > 120 || /[\p{Cc}\p{Cf}]/u.test(question)) return false;
  const text = question.normalize('NFKC').trim()
    .replace(/[\s，,。.!！?？]+$/u, '')
    .replace(/^(?:請|麻煩)?(?:幫我|替我)?(?:查看|查詢|看看|看一下|查一下|整理|列出)?/u, '');
  return /^(?:追蹤進度|(?:你)?(?:正在|在)?(?:幫我)?(?:追蹤|留意)(?:些|了)?什麼|(?:我)?(?:之前|先前|上次|剛才|剛剛)(?:安排|規劃)(?:的)?(?:事情|任務|作業|測驗|讀書時段)?(?:現在|目前)?(?:進度(?:如何|呢)?|怎麼樣(?:了)?|怎麼了|完成了嗎|還有哪些沒完成|還有什麼要處理|有什麼變化))(?:呢)?$/u.test(text);
}

export function assistantFollowthroughNeedsAttention(item: AssistantCourseworkFollowup): boolean {
  return ['elapsed', 'source_changed', 'closed', 'conflict', 'event_changed', 'event_missing', 'unavailable'].includes(item.status);
}

export function assistantFollowthroughStatus(item: AssistantCourseworkFollowup): string {
  switch (item.status) {
    case 'scheduled': return '已安排準備時間，尚未繳交';
    case 'in_progress': return '正在原本安排的時段，尚未繳交';
    case 'elapsed': return '準備時段已過，仍未繳交';
    case 'source_changed': return '原作業內容或截止時間有變動';
    case 'submitted': return item.task?.kind === 'quiz' ? '已確認作答' : '已確認繳交';
    case 'closed': return '已停止收件，尚未繳交';
    case 'conflict': return '原準備時段與其他安排衝突';
    case 'event_changed': return '原準備行程已變動，需核對';
    case 'event_missing': return '找不到原準備行程，需核對';
    case 'unavailable': return '這次無法確認最新狀態';
    case 'not_coursework': return '不屬於課務安排';
  }
}

const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 180);

/** A read summary, never a model instruction, proof of completion, or permission to write. */
export function assistantFollowthroughAnswer(result: {
  items: AssistantCourseworkFollowup[];
  error: string;
  checkedAt: string | null;
}, now = Date.now()): string {
  if (!result.checkedAt || !Number.isFinite(Date.parse(result.checkedAt)) ||
      Date.parse(result.checkedAt) > now + 5000 || now - Date.parse(result.checkedAt) > 5 * 60_000) {
    return result.error || '目前還沒有最新的追蹤結果。請在「持續留意」重新核對原安排；未查到不代表已完成。';
  }
  const items = result.items.filter(item => item.status !== 'not_coursework');
  const lines = ['這裡追蹤的是這個帳號、這個校園曾由助理確認的課務安排。'];
  if (result.error) lines.push('部分安排這次未能核對，未查到的項目仍待確認。');
  if (!items.length) lines.push(result.error
    ? '目前無法列出已核對的安排。'
    : '這部裝置目前沒有保存這類追蹤紀錄；這不代表你沒有其他待辦。');
  const ordered = [...items].sort((a, b) => Number(assistantFollowthroughNeedsAttention(b)) - Number(assistantFollowthroughNeedsAttention(a)));
  for (const item of ordered.slice(0, 8)) {
    const current = Number.isFinite(Date.parse(item.checkedAt)) && Date.parse(item.checkedAt) <= now + 5000 && now - Date.parse(item.checkedAt) <= 5 * 60_000;
    const title = clean(item.source?.title || item.event.title);
    const status = current ? assistantFollowthroughStatus(item) : '上次核對已過期，最新狀態待確認';
    const due = current && item.source?.dueAt && item.status !== 'submitted'
      ? `；目前截止時間 ${formatTaipeiDateTime(item.source.dueAt, { seconds: false })}` : '';
    lines.push(`• ${title}：${status}${due}。`);
  }
  if (items.length > 8) lines.push(`另有 ${items.length - 8} 筆，可在首頁的安排追蹤查看。`);
  lines.push(`核對時間：${formatTaipeiDateTime(result.checkedAt, { seconds: false })}。`);
  return lines.join('\n');
}
