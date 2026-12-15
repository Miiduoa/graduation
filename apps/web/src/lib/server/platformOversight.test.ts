import { expect, it } from 'vitest';
import { createMemoryGroupStore } from './memoryGroupStore';
import { catalogSchoolDataSources, createPlatformOversight } from './platformOversight';

const actor = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' };
const now = () => '2026-12-15T02:00:00.000Z';

function service(seed: Array<[string, Record<string, unknown>]> = []) {
  const store = createMemoryGroupStore([
    ['schools/pu', { displayName: '靜宜大學' }],
    ...seed,
  ]);
  return { store, ops: createPlatformOversight({ db: store.db as never, now }) };
}

it('lists pending lost-and-found, clubs and events across schools and hides them from later pending lists', async () => {
  const { store, ops } = service([
    ['schools/pu/lostFound/umbrella', { title: '雨傘', schoolId: 'pu', visible: true }],
    ['schools/ncku/lostFound/card', { title: '學生證', schoolId: 'ncku', visible: true }],
    ['groups/club-1', { type: 'club', schoolId: 'pu', name: '攝影社' }],
    ['schools/pu/clubEvents/fair', { title: '迎新', schoolId: 'pu' }],
  ]);
  const pendingLost = await ops.list('lost-found', { state: 'pending' });
  expect(pendingLost.items.map((item) => item.title).sort()).toEqual(['學生證', '雨傘']);
  const pendingClubs = await ops.list('clubs', { state: 'pending' });
  expect(pendingClubs.items).toEqual([
    expect.objectContaining({ id: 'club-1', title: '攝影社', state: 'pending', schoolName: '靜宜大學' }),
  ]);
  await ops.decide('lost-found', {
    schoolId: 'pu',
    id: 'umbrella',
    decision: 'hide',
    reason: '重複刊登請改走校方專頁',
    expectedVersion: 1,
    idempotencyKey: 'hide-umbrella-1',
    actor,
  });
  await ops.decide('clubs', {
    schoolId: 'pu',
    id: 'club-1',
    decision: 'approve',
    reason: '已核對社團登記資料無誤',
    expectedVersion: 1,
    idempotencyKey: 'approve-club-1',
    actor,
  });
  await ops.decide('events', {
    schoolId: 'pu',
    id: 'fair',
    decision: 'reject',
    reason: '活動時間與場地尚未確認',
    expectedVersion: 1,
    idempotencyKey: 'reject-fair-1',
    source: 'clubEvents',
    actor,
  });
  expect((await ops.list('lost-found', { state: 'pending' })).items.map((item) => item.id)).toEqual([
    'card',
  ]);
  expect((await ops.list('clubs', { state: 'approved' })).items[0]).toMatchObject({
    id: 'club-1',
    state: 'approved',
  });
  expect(store.docs.get('schools/pu/lostFound/umbrella')?.visible).toBe(false);
  expect(store.docs.get('schools/pu/clubs/club-1')?.status).toBe('approved');
  expect(store.docs.get('schools/pu/clubEvents/fair')?.visible).toBe(false);
  const audits = [...store.docs.entries()].filter(([path]) => path.includes('adminLogs'));
  expect(audits.length).toBe(3);
  expect([...store.docs.keys()].some((path) => path.startsWith('platformOperatorAudit/'))).toBe(
    true,
  );
});

it('replays an identical operator decision without writing twice', async () => {
  const { store, ops } = service([
    ['schools/pu/lostFound/umbrella', { title: '雨傘', schoolId: 'pu' }],
  ]);
  const input = {
    schoolId: 'pu',
    id: 'umbrella',
    decision: 'hide' as const,
    reason: '重複刊登請改走校方專頁',
    expectedVersion: 1,
    idempotencyKey: 'same-key-123',
    actor,
  };
  const first = await ops.decide('lost-found', input);
  const second = await ops.decide('lost-found', { ...input, reason: '另一段理由至少五個字' });
  expect(second).toEqual(first);
  expect(store.docs.get('schools/pu/lostFound/umbrella')?.moderationReason).toBe(
    '重複刊登請改走校方專頁',
  );
});

it('stores school data-source overrides with an audit entry', async () => {
  const { ops } = service();
  const listed = await ops.listDataSources('pu');
  expect(listed.rows.some((row) => row.kind === 'lost-found')).toBe(true);
  const catalog = catalogSchoolDataSources('pu');
  const saved = await ops.saveDataSources({
    schoolId: 'pu',
    rows: catalog.map((row) =>
      row.id === 'lost-found' ? { ...row, url: 'https://osa.pu.edu.tw/lost' } : row,
    ),
    expectedVersion: listed.version,
    idempotencyKey: 'save-sources-1',
    actor,
  });
  expect(saved.rows.find((row) => row.id === 'lost-found')?.url).toBe(
    'https://osa.pu.edu.tw/lost',
  );
  const again = await ops.listDataSources('pu');
  expect(again.rows.find((row) => row.id === 'lost-found')?.url).toBe(
    'https://osa.pu.edu.tw/lost',
  );
});

it('writes adminOverrides when an operator edits title or body of a crawler-synced announcement', async () => {
  const { store, ops } = service([
    [
      'schools/pu/announcements/pub_1',
      {
        title: '選課公告',
        body: '選課公告內文',
        source: '教務處',
        origin: 'public_scrape',
        schoolId: 'pu',
        pinned: false,
      },
    ],
  ]);
  await ops.upsertAnnouncement({
    schoolId: 'pu',
    announcementId: 'pub_1',
    title: '【重要】選課公告',
    body: '選課公告內文',
    source: '教務處',
    pinned: true,
    idempotencyKey: 'edit-synced-title-1',
    actor,
  });
  expect(store.docs.get('schools/pu/announcements/pub_1')).toMatchObject({
    title: '【重要】選課公告',
    body: '選課公告內文',
    source: '教務處',
    pinned: true,
    adminOverrides: ['title'],
  });
  await ops.upsertAnnouncement({
    schoolId: 'pu',
    announcementId: 'pub_1',
    title: '【重要】選課公告',
    body: '作業帳號補充的說明',
    source: '教務處',
    pinned: true,
    idempotencyKey: 'edit-synced-body-1',
    actor,
  });
  expect(store.docs.get('schools/pu/announcements/pub_1')?.adminOverrides).toEqual(['title', 'body']);
});

it('does not freeze source fields when an operator only pins a crawler-synced announcement', async () => {
  const { store, ops } = service([
    [
      'schools/pu/announcements/pub_2',
      {
        title: '獎學金公告',
        body: '獎學金公告內文',
        source: '教務處',
        origin: 'public_scrape',
        schoolId: 'pu',
        pinned: false,
      },
    ],
  ]);
  await ops.upsertAnnouncement({
    schoolId: 'pu',
    announcementId: 'pub_2',
    title: '獎學金公告',
    body: '獎學金公告內文',
    source: '教務處',
    pinned: true,
    idempotencyKey: 'pin-synced-1',
    actor,
  });
  expect(store.docs.get('schools/pu/announcements/pub_2')).toMatchObject({
    title: '獎學金公告',
    pinned: true,
  });
  expect(store.docs.get('schools/pu/announcements/pub_2')).not.toHaveProperty('adminOverrides');
});

it('lets a platform operator list and hide campus announcements', async () => {
  const { store, ops } = service([
    [
      'schools/pu/announcements/a1',
      { title: '停課', body: '明日停課', schoolId: 'pu', publishedAt: '2026-12-01T00:00:00.000Z' },
    ],
  ]);
  expect((await ops.listAnnouncements('pu')).items[0].title).toBe('停課');
  await ops.deleteAnnouncement({
    schoolId: 'pu',
    announcementId: 'a1',
    idempotencyKey: 'hide-ann-1',
    actor,
  });
  expect(store.docs.get('schools/pu/announcements/a1')?.visible).toBe(false);
});

it('lets a platform operator certify a course that still has only its owner', async () => {
  const { ops } = service([
    [
      'groups/course-1',
      {
        type: 'course',
        schoolId: 'pu',
        name: '資料結構',
        createdBy: 'teacher-1',
        memberCount: 1,
        verification: { status: 'unverified' },
      },
    ],
    ['groups/course-1/members/teacher-1', { status: 'active', role: 'owner' }],
    ['schools/pu/members/teacher-1', { status: 'active', schoolId: 'pu', role: 'teacher' }],
    ['users/teacher-1', { status: 'active' }],
  ]);
  const listed = await ops.listCourseVerifications('pu');
  expect(listed.courses[0]).toMatchObject({ id: 'course-1', name: '資料結構' });
  const decided = await ops.decideCourseVerification({
    schoolId: 'pu',
    groupId: 'course-1',
    decision: 'approve',
    expectedStatus: 'unverified',
    note: '已核對開課資料',
    idempotencyKey: 'verify-course-1',
    actor,
  });
  expect(decided).toMatchObject({ success: true, alreadyDecided: false, status: 'verified_teacher' });
});

it('refuses a course approval when the operator is linked to the course creator', async () => {
  const { ops } = service([
    [
      'groups/course-1',
      {
        type: 'course',
        schoolId: 'pu',
        name: '資料結構',
        createdBy: 'teacher-1',
        memberCount: 1,
        verification: { status: 'unverified' },
      },
    ],
    ['groups/course-1/members/teacher-1', { status: 'active', role: 'owner' }],
    ['schools/pu/members/teacher-1', { status: 'active', schoolId: 'pu', role: 'teacher' }],
    ['users/teacher-1', { status: 'active' }],
    [
      `_tronClassSchoolGrants/grant-1`,
      { ownerKey: `platform:${actor.platformAccountId}`, uid: 'teacher-1', state: 'active' },
    ],
  ]);
  await expect(
    ops.decideCourseVerification({
      schoolId: 'pu',
      groupId: 'course-1',
      decision: 'approve',
      expectedStatus: 'unverified',
      note: '不能自審',
      idempotencyKey: 'self-review-1',
      actor,
    }),
  ).rejects.toMatchObject({ status: 403, code: 'COURSE_SELF_REVIEW_FORBIDDEN' });
});

it('lists a pending lost-and-found item that sits after 200 already-hidden documents', async () => {
  const hidden = Array.from({ length: 200 }, (_, index) => {
    const id = `a${String(index).padStart(3, '0')}`;
    return [
      `schools/pu/lostFound/${id}`,
      { title: `已隱藏 ${id}`, schoolId: 'pu', visible: false, moderationDecision: 'hide' },
    ] as [string, Record<string, unknown>];
  });
  const { ops } = service([
    ...hidden,
    ['schools/pu/lostFound/z-pending', { title: '待審雨傘', schoolId: 'pu' }],
  ]);
  expect((await ops.list('lost-found', { state: 'pending' })).items).toEqual([
    expect.objectContaining({ id: 'z-pending', title: '待審雨傘', state: 'pending' }),
  ]);
});
