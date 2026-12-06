import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_ANNOUNCEMENT_ROWS,
  agentAnnouncementRows,
  agentTodayOwnerKey,
  publishAgentAnnouncements,
  publishAgentTodayReading,
  readAgentAnnouncements,
  readAgentTodayReading,
  resetAgentReadings,
  subscribeAgentReadings,
  type AgentTodayReading,
} from './readings';

const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const alice = agentTodayOwnerKey({ context: 'ctx-a', accountId: 'acct-a', uid: 'uid-a' }) as string;
const bob = agentTodayOwnerKey({ context: 'ctx-b', accountId: 'acct-b', uid: 'uid-b' }) as string;

function todayReading(ownerKey: string, unreadCount = 2): AgentTodayReading {
  return { ownerKey, snapshot: { tasks: [], recentFeedback: [], unreadCount, sources: [] } };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetAgentReadings();
});

afterEach(() => {
  resetAgentReadings();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('agentTodayOwnerKey', () => {
  it('ties a reading to the account session when there is one, else to the school login, else to nobody', () => {
    expect(agentTodayOwnerKey({ context: 'ctx', accountId: 'acct', uid: 'uid' })).toBe('nuni:ctx:acct:school:uid');
    expect(agentTodayOwnerKey({ context: 'ctx', accountId: 'acct', uid: null })).toBe('nuni:ctx:acct:school:');
    expect(agentTodayOwnerKey({ context: null, accountId: null, uid: 'uid' })).toBe('school:uid');
    expect(agentTodayOwnerKey({ context: 'ctx', accountId: null, uid: 'uid' })).toBe('school:uid');
    expect(agentTodayOwnerKey({ context: null, accountId: null, uid: null })).toBeNull();
  });

  it('gives different accounts, and the same account on different school logins, different keys', () => {
    expect(alice).not.toBe(bob);
    expect(agentTodayOwnerKey({ context: 'ctx-a', accountId: 'acct-a', uid: 'uid-x' })).not.toBe(alice);
  });
});

describe('today reading', () => {
  it('is only returned to the identity that published it', () => {
    const reading = todayReading(alice);
    publishAgentTodayReading(reading);
    expect(readAgentTodayReading(alice)).toBe(reading);
    expect(readAgentTodayReading(bob)).toBeNull();
    expect(readAgentTodayReading(null)).toBeNull();
    expect(readAgentTodayReading('')).toBeNull();
  });

  it('is replaced by the next identity and never leaks back to the previous one', () => {
    publishAgentTodayReading(todayReading(alice));
    publishAgentTodayReading(todayReading(bob, 5));
    expect(readAgentTodayReading(alice)).toBeNull();
    expect(readAgentTodayReading(bob)?.snapshot.unreadCount).toBe(5);
  });

  it('is withdrawn by publishing null', () => {
    publishAgentTodayReading(todayReading(alice));
    publishAgentTodayReading(null);
    expect(readAgentTodayReading(alice)).toBeNull();
  });

  it('notifies once when the same reading object is published twice', () => {
    const listener = vi.fn();
    subscribeAgentReadings(listener);
    const reading = todayReading(alice);
    publishAgentTodayReading(reading);
    publishAgentTodayReading(reading);
    expect(listener).toHaveBeenCalledTimes(1);
    publishAgentTodayReading(null);
    publishAgentTodayReading(null);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('notifies again for a new reading object even when it looks the same', () => {
    const listener = vi.fn();
    subscribeAgentReadings(listener);
    publishAgentTodayReading(todayReading(alice));
    publishAgentTodayReading(todayReading(alice));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('announcement reading', () => {
  it('is only returned for the campus that published it', () => {
    const reading = { schoolId: 'pu', at: NOW, rows: agentAnnouncementRows([{ id: 'a1', title: '獎學金申請開始' }]) };
    publishAgentAnnouncements(reading);
    expect(readAgentAnnouncements('pu')).toBe(reading);
    expect(readAgentAnnouncements('nthu')).toBeNull();
  });

  it('is replaced by a newer reading', () => {
    publishAgentAnnouncements({ schoolId: 'pu', at: NOW - 60_000, rows: [] });
    const newer = { schoolId: 'pu', at: NOW, rows: agentAnnouncementRows([{ id: 'a2', title: '停課公告' }]) };
    publishAgentAnnouncements(newer);
    expect(readAgentAnnouncements('pu')).toBe(newer);
  });
});

describe('agentAnnouncementRows', () => {
  it('keeps only the seven public fields a watch can match on', () => {
    const rows = agentAnnouncementRows([
      {
        id: 'a1',
        title: '獎學金申請開始',
        publishedAt: '2026-12-07T08:00:00+08:00',
        summary: '即日起受理',
        office: '學務處',
        source: 'official',
        category: 'scholarship',
        // Fields a page has but the assistant must not keep.
        body: '<p>完整內文</p>',
        url: 'https://example.edu/a1',
        attachments: ['a.pdf'],
        authorEmail: 'office@example.edu',
      } as Parameters<typeof agentAnnouncementRows>[0][number],
    ]);
    expect(rows).toEqual([
      {
        id: 'a1',
        title: '獎學金申請開始',
        publishedAt: '2026-12-07T08:00:00+08:00',
        summary: '即日起受理',
        office: '學務處',
        source: 'official',
        category: 'scholarship',
      },
    ]);
    expect(Object.keys(rows[0])).toHaveLength(7);
  });

  it('fills missing optional fields with null', () => {
    expect(agentAnnouncementRows([{ id: 'a1', title: '停課公告' }])).toEqual([
      { id: 'a1', title: '停課公告', publishedAt: null, summary: null, office: null, source: null, category: null },
    ]);
  });

  it(`keeps at most ${AGENT_ANNOUNCEMENT_ROWS} rows, the first ones given`, () => {
    const many = Array.from({ length: AGENT_ANNOUNCEMENT_ROWS + 30 }, (_, i) => ({ id: `a${i}`, title: `公告 ${i}` }));
    const rows = agentAnnouncementRows(many);
    expect(rows).toHaveLength(AGENT_ANNOUNCEMENT_ROWS);
    expect(rows[0].id).toBe('a0');
    expect(rows.at(-1)?.id).toBe(`a${AGENT_ANNOUNCEMENT_ROWS - 1}`);
  });
});

describe('subscribeAgentReadings', () => {
  it('tells every listener even when one of them throws', () => {
    const first = vi.fn(() => {
      throw new Error('listener broke');
    });
    const second = vi.fn();
    subscribeAgentReadings(first);
    subscribeAgentReadings(second);
    expect(() => publishAgentAnnouncements({ schoolId: 'pu', at: NOW, rows: [] })).not.toThrow();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('stops telling a listener after it unsubscribes, without affecting the others', () => {
    const gone = vi.fn();
    const kept = vi.fn();
    const stop = subscribeAgentReadings(gone);
    subscribeAgentReadings(kept);
    stop();
    publishAgentTodayReading(todayReading(alice));
    expect(gone).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledTimes(1);
  });

  it('lets a listener unsubscribe itself while being notified without skipping the next one', () => {
    const second = vi.fn();
    const stop = subscribeAgentReadings(() => stop());
    subscribeAgentReadings(second);
    publishAgentTodayReading(todayReading(alice));
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('resetAgentReadings', () => {
  it('forgets both readings and every listener', () => {
    const listener = vi.fn();
    subscribeAgentReadings(listener);
    publishAgentTodayReading(todayReading(alice));
    publishAgentAnnouncements({ schoolId: 'pu', at: NOW, rows: [] });
    listener.mockClear();

    resetAgentReadings();

    expect(readAgentTodayReading(alice)).toBeNull();
    expect(readAgentAnnouncements('pu')).toBeNull();
    publishAgentTodayReading(todayReading(bob));
    publishAgentAnnouncements({ schoolId: 'pu', at: NOW, rows: [] });
    expect(listener).not.toHaveBeenCalled();
  });
});
