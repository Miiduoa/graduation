import { toPublicSchoolId } from './schoolIds';

export const MAX_ANNOUNCEMENT_TOPICS = 5;
export const MAX_ANNOUNCEMENT_TOPIC_LENGTH = 32;

export function announcementTopicsDocId(schoolId: unknown): string | null {
  if (typeof schoolId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(schoolId) ||
      ['all', 'personal', 'guest'].includes(schoolId)) return null;
  return 'announcementTopics_' + toPublicSchoolId(schoolId);
}

export function normalizeAnnouncementTopic(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 128 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return null;
  const topic = value.normalize('NFKC').trim();
  return topic.length >= 2 && topic.length <= MAX_ANNOUNCEMENT_TOPIC_LENGTH ? topic : null;
}

export function readAnnouncementTopics(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_ANNOUNCEMENT_TOPICS) return [];
  const topics = new Map<string, string>();
  for (const item of value) {
    const topic = normalizeAnnouncementTopic(item);
    if (topic && !topics.has(topic.toLowerCase())) topics.set(topic.toLowerCase(), topic);
  }
  return [...topics.values()];
}

/** Apply one user's add/remove to the latest document inside a transaction. */
export function editAnnouncementTopics(current: unknown, value: string, mode: 'add' | 'remove'): string[] {
  const topic = normalizeAnnouncementTopic(value);
  if (!topic) throw new Error('請輸入 2 至 32 字的公告關鍵字。');
  if (current !== undefined && (!Array.isArray(current) || current.length > MAX_ANNOUNCEMENT_TOPICS ||
      current.some(item => !normalizeAnnouncementTopic(item)))) {
    throw new Error('現有公告追蹤資料格式異常，這次未變更。');
  }
  const topics = readAnnouncementTopics(current);
  const key = topic.toLowerCase();
  if (mode === 'remove') return topics.filter(item => item.toLowerCase() !== key);
  if (topics.some(item => item.toLowerCase() === key)) return topics;
  if (topics.length >= MAX_ANNOUNCEMENT_TOPICS) throw new Error('最多可關注 5 個關鍵字，請先移除一個。');
  return [...topics, topic];
}

export function matchesAnnouncementTopics(value: unknown, title: string, body: string): boolean {
  const topics = readAnnouncementTopics(value);
  if (!topics.length) return false;
  const fields = [title, body].map(field => field.slice(0, 64_000).normalize('NFKC').toLowerCase());
  return topics.some(topic => fields.some(field => field.includes(topic.toLowerCase())));
}

/** A user names a topic to watch. Saving it is a separate account-scoped action. */
export function parseAnnouncementWatchRequest(question: string): string | null {
  if (question.length > 160 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question)) return null;
  const text = question.normalize('NFKC').trim().replace(/[。!?]+$/u, '');
  const match = /^(?:(?:請|麻煩)你?)?(?:幫我|替我)?(?:持續)?(?:留意|關注|追蹤|注意)\s*(.+?)(?:相關的?|的)?(?:校園|學校|校內)?公告$/u.exec(text)
    ?? /^(?:有|如果有)(.+?)(?:相關的?|的)?(?:校園|學校|校內)?公告(?:時|的話)?(?:請)?提醒我$/u.exec(text);
  if (!match) return null;
  const raw = match[1].trim();
  const quoted = /^(?:「([^「」]+)」|『([^『』]+)』|"([^"]+)")$/u.exec(raw);
  if (quoted) return normalizeAnnouncementTopic(quoted[1] ?? quoted[2] ?? quoted[3]);
  if (!/^[\p{L}\p{N}\p{M} +#_-]+$/u.test(raw) || /然後|順便|並且|幫我|替我|取消|刪除|追蹤/u.test(raw)) return null;
  return normalizeAnnouncementTopic(raw);
}
