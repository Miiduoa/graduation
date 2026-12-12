import { isAnnouncementSchoolVisibleToPublic } from '@campus/shared/src/campusAnnouncements';
import { parsePublicCampusRead } from '@campus/shared/src/assistantPublicReadIntent';
import { connectedServiceClauses } from '@campus/shared/src/assistantRoleReadIntent';
import { abortableCampusRead } from './abortableCampusRead';
import { getRawAppEnv } from './release';
import {
  loadCampusAnnouncementFeed, loadCampusEventPage,
  type CampusEvent, type CampusEventCursor, type CampusEventSource,
} from './publicCampusContent';

type Kind = 'announcements' | 'events';
export type AssistantPublicCampusItem = {
  id: string; schoolId: string; title: string; at: string;
  location?: string; source: 'school-announcement' | CampusEventSource;
};
export type AssistantPublicCampusSection = {
  kind: Kind; status: 'ready' | 'unavailable'; items: AssistantPublicCampusItem[];
  partial: boolean; message?: string;
};
export type AssistantPublicCampusRead = {
  schoolId: string; checkedAt: string; sections: AssistantPublicCampusSection[];
  unhandled: string[];
};
type Request = { kinds: Kind[]; unhandled: string[] };
const LIMIT = 5;
const MAX_EVENT_PAGES = 3;

/** Whole clauses only: a date, subject or write is never dropped to widen a read. */
export function assistantPublicCampusRequest(question: string): Request | null {
  const clauses = connectedServiceClauses(question);
  if (!clauses.length) return null;
  const kinds: Kind[] = [], unhandled: string[] = [];
  for (const clause of clauses) {
    const intent = parsePublicCampusRead(clause.replace(/^(?:先|再|並)(?=查|看|幫我|列出|顯示)/u, ''));
    if (intent) {
      if (!kinds.includes(intent.kind)) kinds.push(intent.kind);
    } else unhandled.push(clause);
  }
  return kinds.length ? { kinds, unhandled } : null;
}

const plain = (value: unknown, max: number) => typeof value === 'string'
  ? value.replace(/<[^<>]*>/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max) : '';
const time = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : undefined;
function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 &&
    !/[/\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) &&
    !['.', '..', '__proto__', 'prototype', 'constructor'].includes(value);
}
function unavailable(kind: Kind): AssistantPublicCampusSection {
  return { kind, status: 'unavailable', items: [], partial: true,
    message: kind === 'announcements' ? '目前無法核對公告來源，請稍後重試。' : '目前無法核對活動來源，請稍後重試。' };
}

/** The same public sources as the native pages; no model, platform credential,
 * private timetable or submitted coursework is passed to these readers. */
export async function readAssistantPublicCampus(input: {
  request: Request; schoolId: string; isCurrent: () => boolean; signal?: AbortSignal; now?: number;
}): Promise<AssistantPublicCampusRead> {
  const { request, schoolId, signal } = input;
  const current = () => !signal?.aborted && input.isCurrent();
  const check = () => { if (!current()) throw new Error('Public assistant scope changed'); };
  check();
  const now = input.now ?? Date.now();
  const result: AssistantPublicCampusRead = {
    schoolId, checkedAt: new Date(now).toISOString(), sections: [], unhandled: request.unhandled,
  };
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(schoolId) || schoolId === 'personal' ||
      !isAnnouncementSchoolVisibleToPublic({ schoolId }, getRawAppEnv())) {
    result.sections = request.kinds.map(unavailable);
    return result;
  }
  for (const kind of request.kinds) {
    check();
    try {
      if (kind === 'announcements') {
        const feed = await abortableCampusRead(() => loadCampusAnnouncementFeed(schoolId), signal);
        check();
        const items: AssistantPublicCampusItem[] = [];
        let partial = !feed.sources.length || feed.sources.some(source => source.status === 'unavailable');
        const ids = new Set<string>();
        for (const row of feed.announcements) {
          if (row.schoolId !== schoolId) throw new Error('Foreign announcement');
          const at = time(row.publishedAt), title = plain(row.title, 160);
          if (!validId(row.id) || !at || !title || ids.has(row.id)) { partial = true; continue; }
          ids.add(row.id);
          items.push({ id: row.id, schoolId, title, at, source: 'school-announcement' });
        }
        items.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
        result.sections.push(!items.length && (partial || feed.allUnavailable) ? unavailable(kind) : {
          kind, status: 'ready', items: items.slice(0, LIMIT), partial: partial || items.length > LIMIT,
        });
        continue;
      }
      let cursor: CampusEventCursor | null = null, source: CampusEventSource | undefined;
      let partial = false;
      const events: CampusEvent[] = [];
      for (let page = 0; page < MAX_EVENT_PAGES; page++) {
        check();
        try {
          const next = await abortableCampusRead(() => loadCampusEventPage(schoolId, cursor), signal);
          check();
          if (source && next.source !== source) throw new Error('Event source changed');
          source = next.source;
          if (!['school-club-events', 'school-events', 'legacy-events'].includes(source) ||
              next.items.some(row => row.schoolId !== schoolId || row.source !== source))
            throw new Error('Foreign event');
          events.push(...next.items);
          cursor = next.nextCursor;
          if (!cursor) break;
        } catch (error) {
          check();
          // A page failure is not a complete empty feed. Do not mix provenance.
          if (!page || /Foreign event|Event source changed/.test(String(error))) throw error;
          partial = true;
          break;
        }
      }
      const items: AssistantPublicCampusItem[] = [], ids = new Set<string>();
      for (const row of events) {
        const at = time(row.startsAt), endsAt = time(row.endsAt), title = plain(row.title, 160);
        if (!validId(row.id) || !at || !title || ids.has(row.id) || (endsAt && endsAt < at) ||
            (row.endsAt && !endsAt)) { partial = true; continue; }
        ids.add(row.id);
        if (Date.parse(at) < now && (!endsAt || Date.parse(endsAt) <= now)) continue;
        const location = plain(row.location, 120);
        items.push({ id: row.id, schoolId, title, at, source: row.source, ...(location ? { location } : {}) });
      }
      items.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
      result.sections.push({ kind, status: 'ready', items: items.slice(0, LIMIT),
        partial: partial || Boolean(cursor) || items.length > LIMIT });
    } catch {
      check();
      result.sections.push(unavailable(kind));
    }
  }
  check();
  return result;
}

export function assistantPublicCampusSummary(read: AssistantPublicCampusRead): string {
  return [...read.sections.map(section => section.status === 'unavailable' ? section.message!
    : section.kind === 'announcements' ? '已讀取目前校園的公告。' : '已讀取目前校園的近期活動。'),
    ...(read.unhandled.length ? [`尚未處理：${read.unhandled.join('；')}`] : [])].join('\n');
}
