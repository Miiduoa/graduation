import type { Announcement, InboxTask } from '../data/types';
import {
  AGENT_ANNOUNCEMENT_ROWS,
  AGENT_PUBLIC_OWNER,
  announcementRowsFromFeed,
  publishAgentAnnouncementReading,
  publishAgentCourseworkReading,
  publishAgentUnreadReading,
  readAgentReadings,
  resetAgentReadings,
  subscribeAgentReadings,
  type AgentAnnouncementReading,
  type AgentCourseworkReading,
  type AgentUnreadReading,
} from '../services/agentPerception/readings';

const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const MINUTE = 60_000;

function task(id: string): InboxTask {
  return {
    id,
    kind: 'assignment',
    groupId: 'g1',
    groupName: '資料結構',
    title: `作業 ${id}`,
    subtitle: '',
    priority: 1,
    dueAt: new Date(NOW + 86_400_000),
  };
}

function coursework(ownerKey: string, checkedAt = NOW, schoolId = 'pu'): AgentCourseworkReading {
  return { ownerKey, schoolId, checkedAt, complete: true, value: { tasks: [task(`${ownerKey}-${checkedAt}`)] } };
}

function unread(ownerKey: string, count: number, checkedAt = NOW): AgentUnreadReading {
  return { ownerKey, schoolId: 'pu', checkedAt, complete: true, value: { count } };
}

function feed(schoolId: string, checkedAt = NOW): AgentAnnouncementReading {
  return {
    ownerKey: AGENT_PUBLIC_OWNER,
    schoolId,
    checkedAt,
    complete: true,
    value: { rows: [{ id: `${schoolId}-1`, title: '獎學金公告', publishedAt: '2026-12-07T08:00:00+08:00' }] },
  };
}

beforeEach(() => resetAgentReadings({ listeners: true }));

describe('account readings', () => {
  it('are returned only to the identity and campus that read them', () => {
    publishAgentCourseworkReading(coursework('firebase:u1'), NOW);
    publishAgentUnreadReading(unread('firebase:u1', 3), NOW);
    expect(readAgentReadings('firebase:u1', 'pu').coursework?.value.tasks).toHaveLength(1);
    expect(readAgentReadings('firebase:u1', 'pu').unread?.value.count).toBe(3);
    expect(readAgentReadings('firebase:u2', 'pu')).toEqual({});
    expect(readAgentReadings('firebase:u1', 'nchu')).toEqual({});
    expect(readAgentReadings(null, 'pu')).toEqual({});
    expect(readAgentReadings(AGENT_PUBLIC_OWNER, 'pu')).toEqual({});
  });

  it('a newer sign-in replaces the previous one, so the old reading cannot reach the new identity or come back', () => {
    publishAgentCourseworkReading(coursework('firebase:u1'), NOW);
    publishAgentCourseworkReading(coursework('firebase:u2'), NOW);
    expect(readAgentReadings('firebase:u1', 'pu').coursework).toBeUndefined();
    expect(readAgentReadings('firebase:u2', 'pu').coursework?.ownerKey).toBe('firebase:u2');
  });

  it('a late answer of an older request does not replace a newer reading of the same identity', () => {
    publishAgentCourseworkReading(coursework('firebase:u1', NOW), NOW);
    publishAgentCourseworkReading(coursework('firebase:u1', NOW - 10 * MINUTE), NOW);
    expect(readAgentReadings('firebase:u1', 'pu').coursework?.checkedAt).toBe(NOW);
  });

  it('a held reading dated in the future (clock since put back) gives way to the next one', () => {
    publishAgentCourseworkReading(coursework('firebase:u1', NOW + 3_600_000), NOW + 3_600_000);
    publishAgentCourseworkReading(coursework('firebase:u1', NOW), NOW);
    expect(readAgentReadings('firebase:u1', 'pu').coursework?.checkedAt).toBe(NOW);
  });

  it('ignores malformed readings and a public owner on account readings', () => {
    publishAgentCourseworkReading({ ...coursework('firebase:u1'), checkedAt: Number.NaN }, NOW);
    publishAgentCourseworkReading(coursework(AGENT_PUBLIC_OWNER), NOW);
    publishAgentUnreadReading(unread('firebase:u1', -1), NOW);
    publishAgentUnreadReading({ ...unread('firebase:u1', 2), ownerKey: '' }, NOW);
    expect(readAgentReadings('firebase:u1', 'pu')).toEqual({});
  });

  it('are forgotten on reset (sign-out) while listeners stay subscribed', () => {
    const listener = jest.fn();
    subscribeAgentReadings(listener);
    publishAgentCourseworkReading(coursework('firebase:u1'), NOW);
    resetAgentReadings();
    expect(readAgentReadings('firebase:u1', 'pu')).toEqual({});
    publishAgentUnreadReading(unread('firebase:u1', 1), NOW);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('a campus that goes by two ids (pu / tw-pu)', () => {
  it('finds a reading filed under the other alias, for the same identity only', () => {
    publishAgentCourseworkReading(coursework('firebase:u1', NOW, 'tw-pu'), NOW);
    publishAgentUnreadReading({ ...unread('firebase:u1', 2), schoolId: 'tw-pu' }, NOW);
    publishAgentAnnouncementReading(feed('tw-pu'), NOW);
    const mine = readAgentReadings('firebase:u1', 'pu');
    expect(mine.coursework?.value.tasks).toHaveLength(1);
    expect(mine.unread?.value.count).toBe(2);
    expect(mine.announcements?.value.rows[0].id).toBe('tw-pu-1');
    // The reading keeps the id it was published under.
    expect(mine.coursework?.schoolId).toBe('tw-pu');
    expect(readAgentReadings('firebase:u2', 'pu').coursework).toBeUndefined();
    expect(readAgentReadings('firebase:u1', 'nchu')).toEqual({});
  });

  it('treats both aliases as one campus when deciding which reading is newer', () => {
    publishAgentCourseworkReading(coursework('firebase:u1', NOW, 'pu'), NOW);
    // A late answer of an older request, filed under the other alias, does not replace the newer one.
    publishAgentCourseworkReading(coursework('firebase:u1', NOW - 5 * MINUTE, 'tw-pu'), NOW);
    expect(readAgentReadings('firebase:u1', 'tw-pu').coursework?.checkedAt).toBe(NOW);
    publishAgentAnnouncementReading(feed('pu', NOW), NOW);
    publishAgentAnnouncementReading(feed('tw-pu', NOW - 5 * MINUTE), NOW);
    expect(readAgentReadings(null, 'tw-pu').announcements?.value.rows[0].id).toBe('pu-1');
    publishAgentAnnouncementReading(feed('tw-pu', NOW + MINUTE), NOW + MINUTE);
    expect(readAgentReadings(null, 'pu').announcements?.value.rows[0].id).toBe('tw-pu-1');
  });
});

describe('announcement readings', () => {
  it('are public: any identity of the campus gets them, another campus does not', () => {
    publishAgentAnnouncementReading(feed('pu'), NOW);
    expect(readAgentReadings('firebase:u1', 'pu').announcements?.value.rows[0].id).toBe('pu-1');
    expect(readAgentReadings(null, 'pu').announcements?.value.rows[0].id).toBe('pu-1');
    expect(readAgentReadings(null, 'nchu').announcements).toBeUndefined();
  });

  it('must be published as public', () => {
    publishAgentAnnouncementReading({ ...feed('pu'), ownerKey: 'firebase:u1' }, NOW);
    expect(readAgentReadings('firebase:u1', 'pu').announcements).toBeUndefined();
  });

  it('keep one reading per campus for the last four campuses, so a late answer for a left campus does not evict the current one', () => {
    for (const school of ['a', 'b', 'c', 'd']) publishAgentAnnouncementReading(feed(school), NOW);
    publishAgentAnnouncementReading(feed('e'), NOW);
    expect(readAgentReadings(null, 'a').announcements).toBeUndefined();
    expect(readAgentReadings(null, 'e').announcements).toBeDefined();
    expect(readAgentReadings(null, 'b').announcements).toBeDefined();
  });

  it('keep only the watchable public fields, at most 120 rows', () => {
    const items = Array.from({ length: 130 }, (_, i): Announcement => ({
      id: `n${i}`,
      title: `公告 ${i}`,
      body: '內文不帶給引擎',
      publishedAt: '2026-12-07T08:00:00+08:00',
      office: '學務處',
      originalUrl: 'https://example.edu/x',
    }));
    const rows = announcementRowsFromFeed(items);
    expect(rows).toHaveLength(AGENT_ANNOUNCEMENT_ROWS);
    expect(rows[0]).toEqual({ id: 'n0', title: '公告 0', publishedAt: '2026-12-07T08:00:00+08:00', summary: null, office: '學務處', source: null, category: null });
  });
});

describe('subscribeAgentReadings', () => {
  it('tells listeners about each publish until unsubscribed, and one failing listener does not stop the others', () => {
    const bad = jest.fn(() => {
      throw new Error('boom');
    });
    const good = jest.fn();
    subscribeAgentReadings(bad);
    const stop = subscribeAgentReadings(good);
    publishAgentAnnouncementReading(feed('pu'), NOW);
    expect(good).toHaveBeenCalledTimes(1);
    stop();
    publishAgentAnnouncementReading(feed('pu', NOW + MINUTE), NOW + MINUTE);
    expect(good).toHaveBeenCalledTimes(1);
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it('does not wake listeners for an unread count that did not change', () => {
    const listener = jest.fn();
    subscribeAgentReadings(listener);
    publishAgentUnreadReading(unread('firebase:u1', 2), NOW);
    publishAgentUnreadReading(unread('firebase:u1', 2), NOW);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
