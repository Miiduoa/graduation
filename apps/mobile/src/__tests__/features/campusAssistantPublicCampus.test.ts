import { askCampusAssistant } from '../../features/campusAssistant';
import { assistantPublicCampusRequest } from '../../services/assistantPublicCampusRead';
import { loadCampusAnnouncementFeed, loadCampusEventPage } from '../../services/publicCampusContent';

const mockCallable = jest.fn();
jest.mock('firebase/functions', () => ({ httpsCallable: jest.fn(() => mockCallable) }));
jest.mock('../../firebase', () => ({ getAuthInstance: () => ({ currentUser: null }), isFirebaseMockMode: () => false }));
jest.mock('../../services/release', () => ({ ...jest.requireActual('../../services/release'), getRawAppEnv: () => 'production' }));
jest.mock('../../services/publicCampusContent', () => ({ loadCampusAnnouncementFeed: jest.fn(), loadCampusEventPage: jest.fn() }));
const feed = jest.mocked(loadCampusAnnouncementFeed), events = jest.mocked(loadCampusEventPage);
const source = 'school-club-events' as const;
const event = (id: string, days: number, changes = {}) => ({ id, schoolId: 'pu', source,
  title: `活動 ${id}`, description: '公開活動內容', startsAt: new Date(Date.now() + days * 86400000).toISOString(),
  location: '演講廳', ...changes });
const request = jest.fn(), bffRequest = jest.fn();
const ask = (question: string, extra = {}) => askCampusAssistant({ scope: { uid: '', schoolId: 'pu' },
  platformTimetable: { accountId: 'platform-a', isCurrent: () => true },
  courseworkRequests: { request, bffRequest }, isCurrent: () => true,
  messages: [{ role: 'user', content: question }], ...extra });
beforeEach(() => {
  jest.clearAllMocks();
  feed.mockReset().mockResolvedValue({ announcements: [{ id: 'notice-1', schoolId: 'pu', title: '選課公告', body: '公告內容',
    publishedAt: '2026-12-01T01:00:00.000Z' }], sources: [{ sourceId: 'office', office: '教務處', status: 'healthy', message: '' }], allUnavailable: false });
  events.mockReset().mockResolvedValue({ items: [event('upcoming', 2)], source, nextCursor: null });
});

test.each(['student', 'teacher', 'merchant', 'club', 'school', 'platform'] as const)(
  '%s can read announcements and events in one request without model or private APIs', async taskProfile => {
    const reply = await ask('先查校園公告，再查看近期活動', { taskProfile });
    expect(reply).toMatchObject({ source: 'device', tool: 'public-campus', hasActions: false,
      publicCampusRead: { schoolId: 'pu', unhandled: [], sections: [
        { kind: 'announcements', status: 'ready', items: [{ id: 'notice-1', schoolId: 'pu', source: 'school-announcement' }] },
        { kind: 'events', status: 'ready', items: [{ id: 'upcoming', schoolId: 'pu', source }] },
      ] } });
    expect(feed).toHaveBeenCalledWith('pu'); expect(events).toHaveBeenCalledWith('pu', null);
    expect(request).not.toHaveBeenCalled(); expect(bffRequest).not.toHaveBeenCalled();
    expect(mockCallable).not.toHaveBeenCalled();
  },
);

test.each(['今天的公告', '查看資管系公告', '不要查公告', '查清大的校園公告', '查明天的活動', '幫我報名活動'])(
  'specific, negated and writing requirements do not widen into a generic feed: %s', question => {
    expect(assistantPublicCampusRequest(question)).toBeNull();
  },
);

test('a mixed task returns the supported source and identifies the unfinished clause', async () => {
  const reply = await ask('查校園公告，並且幫我報名活動');
  expect(reply.publicCampusRead?.sections).toHaveLength(1);
  expect(reply.publicCampusRead?.unhandled).toEqual(['幫我報名活動']);
  expect(reply.content).toContain('尚未處理：幫我報名活動');
  expect(events).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
});

test('unavailable sources are not empty success and a second requested source still runs', async () => {
  feed.mockRejectedValue(new Error('offline'));
  const reply = await ask('查公告，查活動');
  expect(reply.publicCampusRead?.sections).toMatchObject([
    { kind: 'announcements', status: 'unavailable', items: [] },
    { kind: 'events', status: 'ready', items: [{ id: 'upcoming' }] },
  ]);
});

test('a missing announcement source is unavailable; valid source rows can be shown with partial coverage', async () => {
  feed.mockResolvedValueOnce({ announcements: [], sources: [], allUnavailable: false });
  expect((await ask('查公告')).publicCampusRead?.sections[0].status).toBe('unavailable');
  feed.mockResolvedValueOnce({ announcements: [{ id: 'notice-1', schoolId: 'pu', title: '公告', body: '', publishedAt: new Date().toISOString() }],
    sources: [{ sourceId: 'x', office: 'x', status: 'unavailable', message: '' }], allUnavailable: true });
  expect((await ask('查公告')).publicCampusRead?.sections[0]).toMatchObject({ status: 'ready', partial: true, items: [{ id: 'notice-1' }] });
});

test('events retain ongoing items, exclude past and invalid times, sort across pages and show incomplete coverage', async () => {
  const cursor = { schoolId: 'pu', source, document: {} } as never;
  events.mockResolvedValueOnce({ items: [event('late', 3), event('past', -2),
    event('ongoing', -1, { endsAt: new Date(Date.now() + 3600000).toISOString() })], source, nextCursor: cursor });
  events.mockResolvedValueOnce({ items: [event('first', 1), event('invalid', 0, { startsAt: '' })], source, nextCursor: null });
  const reply = await ask('查近期活動');
  expect(reply.publicCampusRead?.sections[0]).toMatchObject({ status: 'ready', partial: true });
  expect(reply.publicCampusRead?.sections[0].items.map(item => item.id)).toEqual(['ongoing', 'first', 'late']);
  expect(events).toHaveBeenNthCalledWith(2, 'pu', cursor);
});

test('the page budget cannot turn an unfinished event feed into a complete result', async () => {
  const cursor = { schoolId: 'pu', source, document: {} } as never;
  events.mockResolvedValue({ items: [event('next', 1)], source, nextCursor: cursor });
  const reply = await ask('查活動');
  expect(events).toHaveBeenCalledTimes(3);
  expect(reply.publicCampusRead?.sections[0].partial).toBe(true);
  expect(reply.publicCampusRead?.sections[0].items).toHaveLength(1);
});

test.each(['first', 'later'] as const)('a %s foreign event page never becomes a result in the current school', async when => {
  if (when === 'later') events.mockResolvedValueOnce({ items: [event('local', 1)], source,
    nextCursor: { schoolId: 'pu', source, document: {} } as never });
  events.mockResolvedValueOnce({ items: [event('foreign', 1, { schoolId: 'nthu' })], source, nextCursor: null });
  const reply = await ask('查活動');
  expect(reply.publicCampusRead?.sections[0]).toMatchObject({ status: 'unavailable', items: [] });
  expect(reply.content).not.toContain('foreign');
});

test.each(['cancel', 'account', 'school'] as const)('%s during a read discards it and prevents the next source read', async reason => {
  let finish!: (value: Awaited<ReturnType<typeof loadCampusAnnouncementFeed>>) => void;
  feed.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const controller = new AbortController();
  let current = true, platformCurrent = true;
  const result = ask('查公告，查活動', { signal: controller.signal, isCurrent: () => current,
    platformTimetable: { accountId: 'platform-a', isCurrent: () => platformCurrent } });
  if (reason === 'cancel') controller.abort();
  else if (reason === 'account') platformCurrent = false;
  else current = false;
  finish({ announcements: [], sources: [], allUnavailable: false });
  await expect(result).rejects.toMatchObject({ code: reason === 'cancel' ? 'cancelled' : 'session-changed' });
  expect(events).not.toHaveBeenCalled();
});
