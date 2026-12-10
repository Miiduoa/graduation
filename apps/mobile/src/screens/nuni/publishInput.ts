import { taipeiParts, taipeiWallTimeToIso } from '@campus/shared/src/taipeiTime';

export const REFERENCE_DUE_FORMAT = 'YYYY-MM-DD HH:mm';
export const REFERENCE_DUE_ERROR =
  '參考期限格式不正確。請依 YYYY-MM-DD HH:mm（台北時間）填寫，例如 2026-12-20 23:59；不需要期限請留空。';

/**
 * App 沒有日期時間選擇元件，參考期限用文字輸入：YYYY-MM-DD HH:mm，一律視為台北時間。
 * 空白代表不設定；格式錯誤或日期不存在（例如 2 月 30 日）時回傳 invalid，不自動進位。
 */
export function parseReferenceDue(
  value: string,
): { kind: 'none' } | { kind: 'valid'; dueAt: string } | { kind: 'invalid' } {
  const trimmed = value.trim();
  if (!trimmed) return { kind: 'none' };
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) return { kind: 'invalid' };
  const [, year, month, day, hour, minute] = match;
  const dueAt = taipeiWallTimeToIso(`${year}-${month}-${day}T${hour}:${minute}`);
  const parts = dueAt ? taipeiParts(dueAt) : null;
  if (
    !dueAt ||
    !parts ||
    parts.year !== Number(year) ||
    parts.month !== Number(month) ||
    parts.day !== Number(day) ||
    parts.hour24 !== Number(hour) ||
    parts.minute !== Number(minute)
  )
    return { kind: 'invalid' };
  return { kind: 'valid', dueAt };
}
