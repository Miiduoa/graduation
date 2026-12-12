import { clubEventInput } from './clubForms';

/** Field keys of the 建立社團活動 form (R555 / R559). */
export type ClubEventDraftKey =
  | 'title'
  | 'location'
  | 'startsAt'
  | 'endsAt'
  | 'capacity'
  | 'registrationDeadline'
  | 'cancellationDeadline';

export type ClubEventDraft = Record<ClubEventDraftKey, string> & {
  visibility: 'members' | 'public';
};

export const emptyClubEventDraft = (): ClubEventDraft => ({
  title: '',
  location: '',
  startsAt: '',
  endsAt: '',
  capacity: '',
  registrationDeadline: '',
  cancellationDeadline: '',
  visibility: 'members',
});

const TIME_KEYS = ['startsAt', 'endsAt', 'registrationDeadline', 'cancellationDeadline'] as const;

/** Accepts 2026-12-18T14:00, 2026-12-18 14:00 and 2026/12/18 14:00. */
export function normalizeClubEventTime(value: string): string {
  return value
    .trim()
    .replace(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/, (_, y, m, d) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`)
    .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/, '$1T$2');
}

function toTime(value: string): number | null {
  try {
    const parsed = clubEventInput({ startsAt: normalizeClubEventTime(value) }).startsAt;
    return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Mirrors the server's createEvent checks so the form can point at the field
 * (R559 請修正活動時間). The server still decides; this only avoids a sure rejection.
 */
export function clubEventDraftErrors(
  draft: ClubEventDraft,
  now = Date.now(),
): Partial<Record<ClubEventDraftKey, string>> {
  const errors: Partial<Record<ClubEventDraftKey, string>> = {};
  if (!draft.title.trim()) errors.title = '請填寫活動名稱';
  else if (draft.title.trim().length > 120) errors.title = '活動名稱最多 120 字';
  if (!draft.location.trim()) errors.location = '請填寫地點';
  else if (draft.location.trim().length > 200) errors.location = '地點最多 200 字';
  const times: Partial<Record<(typeof TIME_KEYS)[number], number>> = {};
  for (const key of TIME_KEYS) {
    if (!draft[key].trim()) errors[key] = '請填寫日期時間';
    else {
      const value = toTime(draft[key].trim());
      if (value === null) errors[key] = '日期時間格式無效';
      else times[key] = value;
    }
  }
  const { startsAt, endsAt, registrationDeadline, cancellationDeadline } = times;
  if (startsAt !== undefined && startsAt <= now) errors.startsAt = '開始時間需晚於現在';
  if (startsAt !== undefined && endsAt !== undefined && endsAt <= startsAt)
    errors.endsAt = '結束須晚於開始';
  if (registrationDeadline !== undefined) {
    if (registrationDeadline <= now) errors.registrationDeadline = '報名截止需晚於現在';
    else if (startsAt !== undefined && registrationDeadline > startsAt)
      errors.registrationDeadline = '報名截止不可晚於開始';
  }
  if (cancellationDeadline !== undefined) {
    if (cancellationDeadline <= now) errors.cancellationDeadline = '取消截止需晚於現在';
    else if (startsAt !== undefined && cancellationDeadline > startsAt)
      errors.cancellationDeadline = '取消截止不可晚於開始';
  }
  const capacity = Number(draft.capacity);
  if (!draft.capacity.trim()) errors.capacity = '請填寫名額';
  else if (!Number.isSafeInteger(capacity) || capacity < 1) errors.capacity = '名額需大於 0';
  else if (capacity > 1000) errors.capacity = '名額最多 1000';
  return errors;
}

/** Payload for the existing createEvent action (operationId added by the caller). */
export function clubEventPayload(draft: ClubEventDraft): Record<string, unknown> {
  const { visibility, ...fields } = draft;
  const trimmed = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      (TIME_KEYS as readonly string[]).includes(key) ? normalizeClubEventTime(value) : value.trim(),
    ]),
  ) as Record<string, string>;
  return { ...clubEventInput(trimmed), visibility };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 「12/18 14:00」 in Taiwan time, for the confirm and receipt rows. */
export function clubEventTimeLabel(value: string): string {
  const time = toTime(value.trim());
  if (time === null) return '—';
  const d = new Date(time + 8 * 3600000);
  return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** 「12/18 14:00–16:00」; keeps the end date when the event runs past midnight. */
export function clubEventTimeRangeLabel(startsAt: string, endsAt: string): string {
  const start = clubEventTimeLabel(startsAt);
  const end = clubEventTimeLabel(endsAt);
  return start.slice(0, 5) === end.slice(0, 5) ? `${start}–${end.slice(6)}` : `${start}–${end}`;
}

export function clubEventVisibilityLabel(visibility: ClubEventDraft['visibility']): string {
  return visibility === 'public' ? '公開給本校學生' : '只限社員';
}
