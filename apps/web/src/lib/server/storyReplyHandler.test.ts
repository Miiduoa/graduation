// @vitest-environment node
import { beforeEach, expect, test } from 'vitest';
import { createReplyToCampusStory } from './storyReplyHandler';
import { createMemoryGroupStore } from './memoryGroupStore';

const request = {
  viewerUid: 'alice',
  authorUid: 'bob',
  schoolId: 'pu',
  storyId: 'story-1',
  replyId: 'test-reply-0000000001',
  content: '  明天還有嗎？  ',
};
const story = {
  authorUid: 'bob',
  schoolId: 'pu',
  allowReplies: true,
  mediaUrl: 'private-media',
  text: '校園市集',
};
const thread = 'conversations/dm_pu_alice_bob';
let store: ReturnType<typeof createMemoryGroupStore>;
const send = (overrides: Record<string, any> = {}, uid: string | null = 'alice') =>
  createReplyToCampusStory({ db: store.db })({ auth: { uid }, data: { ...request, ...overrides } });
beforeEach(() => {
  store = createMemoryGroupStore([
    ['users/alice', { schoolId: 'pu' }],
    ['users/bob', { schoolId: 'pu' }],
    ['schools/pu/members/alice', { status: 'active' }],
    ['schools/pu/members/bob', { status: 'active' }],
    ['campusStories/story-1', { ...story, expiresAt: Date.now() + 60000 }],
  ]);
});

test('creates one private text message, retaining only the story identifiers', async () => {
  const receipt = await send();
  expect(receipt.conversationId).toBe('dm_pu_alice_bob');
  const message = store.docs.get(`${thread}/messages/${receipt.messageId}`);
  expect(message).toMatchObject({
    senderId: 'alice',
    content: '明天還有嗎？',
    readBy: ['alice'],
    storyReplyTo: { storyId: 'story-1', authorUid: 'bob' },
  });
  expect(JSON.stringify(message)).not.toMatch(/private-media|校園市集/);
  expect(store.docs.get(thread)).toMatchObject({
    memberIds: ['alice', 'bob'],
    type: 'dm',
    schoolId: 'pu',
    lastMessage: { id: receipt.messageId },
    lastMessageSenderId: 'alice',
  });
  expect([...store.docs.keys()].filter((key) => key.startsWith('campusStories/'))).toEqual([
    'campusStories/story-1',
  ]);
});

test.each([undefined, null, 'true', 0])('allows legacy stories with allowReplies=%s', async (allowReplies) => {
  const legacy: Record<string, any> = { ...story, expiresAt: Date.now() + 60000 };
  if (allowReplies === undefined) delete legacy.allowReplies;
  else legacy.allowReplies = allowReplies;
  store.docs.set('campusStories/story-1', legacy);
  const receipt = await send();
  expect(store.docs.get(`${thread}/messages/${receipt.messageId}`)?.content).toBe('明天還有嗎？');
});

test('reuses the DM without resetting read state and never bumps the preview on replay', async () => {
  store.docs.set(thread, {
    type: 'dm',
    schoolId: 'pu',
    memberIds: ['bob', 'alice'],
    lastReadBy: { bob: 10 },
  });
  const first = await send();
  const latest = await send({ replyId: 'test-reply-0000000002', content: '謝謝' });
  store.docs.delete('campusStories/story-1');
  expect(await send()).toEqual(first);
  expect(store.docs.get(thread)).toMatchObject({
    lastReadBy: { bob: 10 },
    lastMessage: { id: latest.messageId },
  });
  expect([...store.docs.keys()].filter((key) => key.includes('/messages/'))).toHaveLength(2);
  await expect(send({ content: 'changed' })).rejects.toMatchObject({ code: 'already-exists' });
});

test.each([
  ['users/alice', { schoolId: 'pu', status: 'deleted' }],
  ['users/alice', { schoolId: 'pu', status: 'disabled' }],
  ['users/alice', { schoolId: 'pu', status: 'inactive' }],
  ['campusStories/story-1', { ...story, allowReplies: false, expiresAt: 9e12 }],
  ['campusStories/story-1', { ...story, expiresAt: 0 }],
  ['campusStories/story-1', { ...story, expiresAt: 'tomorrow' }],
  ['campusStories/story-1', { ...story, expiresAt: Infinity }],
  ['campusStories/story-1', { ...story, schoolId: 'other', expiresAt: 9e12 }],
  ['campusStories/story-1', { ...story, authorUid: 'charlie', expiresAt: 9e12 }],
  [thread, { type: 'group', schoolId: 'pu', memberIds: ['alice', 'bob'] }],
  [thread, { type: 'dm', schoolId: 'other', memberIds: ['alice', 'bob'] }],
  [thread, { type: 'dm', schoolId: 'pu', memberIds: ['alice', 'charlie'] }],
  [thread, { type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob', 'charlie'] }],
])('rejects stale access or a mismatched recipient at %s', async (path, record) => {
  store.docs.set(path, record);
  await expect(send()).rejects.toMatchObject({ code: 'permission-denied' });
  expect([...store.docs.keys()].some((key) => key.includes('/messages/'))).toBe(false);
});

test.each([
  { status: 'suspended' },
  { accountDeletionInProgress: true },
  { status: 'deleted' },
])('story replies do not require the author profile to stay available %j', async (profile) => {
  store.docs.set('users/bob', { schoolId: 'pu', ...profile });
  const receipt = await send();
  expect(receipt.conversationId).toBe('dm_pu_alice_bob');
  expect(store.docs.get(`${thread}/messages/${receipt.messageId}`)?.content).toBe('明天還有嗎？');
});

test.each([
  [{ primarySchoolId: 'pu' }, { schoolId: 'pu' }],
  [{ schoolId: 'other', primarySchoolId: 'pu' }, { schoolId: 'pu' }],
  [{ schoolId: 'pu' }, { primarySchoolId: 'pu' }],
  [{ schoolId: 'pu' }, { schoolId: 'other' }],
  [{ schoolId: 'pu', primarySchoolId: 'other' }, {}],
])('readers who can still see the story can reply %j / author %j', async (alice, bob) => {
  store.docs.set('users/alice', alice);
  store.docs.set('users/bob', bob);
  store.docs.delete('schools/pu/members/bob');
  const receipt = await send();
  expect(receipt.conversationId).toBe('dm_pu_alice_bob');
  expect(store.docs.get(`${thread}/messages/${receipt.messageId}`)?.content).toBe('明天還有嗎？');
});

test.each([
  ['users/alice', { schoolId: 'other' }],
  ['users/alice', {}],
  ['users/alice', { primarySchoolId: 'other' }],
  ['schools/pu/members/alice', { status: 'inactive' }],
  ['schools/pu/members/alice', null],
])('refuses a new reply when the viewer cannot read the story at %s', async (path, record) => {
  if (record == null) store.docs.delete(path);
  else store.docs.set(path, record);
  await expect(send()).rejects.toMatchObject({ code: 'permission-denied' });
  expect(store.docs.has(thread)).toBe(false);
});

test('another school with no membership cannot start a story reply', async () => {
  store.docs.set('users/charlie', { schoolId: 'other' });
  store.docs.set('schools/other/members/charlie', { status: 'active' });
  await expect(send({ viewerUid: 'charlie' }, 'charlie')).rejects.toMatchObject({
    code: 'permission-denied',
  });
  expect(store.docs.has(thread)).toBe(false);
  expect(store.docs.has('conversations/dm_pu_bob_charlie')).toBe(false);
  expect([...store.docs.keys()].some((key) => key.includes('/messages/'))).toBe(false);
});

test('still sends and replays a receipt after the author transfers schools', async () => {
  const original = await send();
  store.docs.set('users/bob', { schoolId: 'other' });
  store.docs.delete('schools/pu/members/bob');
  const next = await send({ replyId: 'test-reply-0000000002' });
  expect(next.conversationId).toBe(original.conversationId);
  expect(await send()).toEqual(original);
  expect((store.docs.get(thread)!.lastMessage as { id: string }).id).toBe(next.messageId);
  expect([...store.docs.keys()].filter((key) => key.includes('/messages/'))).toHaveLength(2);
});

test('replays an existing reply after the viewer loses story read access', async () => {
  const original = await send();
  store.docs.set('users/alice', { schoolId: 'other' });
  store.docs.delete('schools/pu/members/alice');
  expect(await send()).toEqual(original);
  await expect(send({ replyId: 'test-reply-0000000002' })).rejects.toMatchObject({
    code: 'permission-denied',
  });
  expect([...store.docs.keys()].filter((key) => key.includes('/messages/'))).toHaveLength(1);
});

test.each([
  // The older per-user list is not what the block button writes.
  ['users/alice/blockedUsers/bob', { blockedUid: 'bob' }],
  ['users/bob/blockedUsers/alice', { blockedUid: 'alice' }],
  // The replier blocking the author does not stop the replier.
  ['friendBlocks/alice_bob', { schoolId: 'pu', blockerUid: 'alice', blockedUid: 'bob' }],
  // A record at the author's ID whose fields do not say "Bob blocked Alice" is not that block.
  ['friendBlocks/bob_alice', {}],
  ['friendBlocks/bob_alice', { schoolId: 'pu', blockerUid: 'bob', blockedUid: 'other' }],
  ['friendBlocks/bob_alice', { schoolId: 'pu', blockerUid: 'other', blockedUid: 'alice' }],
])('a first story reply still sends with %s %j if the viewer can read the story', async (path, value) => {
  store.docs.set('users/alice', { primarySchoolId: 'pu' });
  store.docs.set('users/bob', { schoolId: 'other' });
  store.docs.set(path, value);
  const receipt = await send();
  expect(receipt.conversationId).toBe('dm_pu_alice_bob');
  expect(store.docs.get(`${thread}/messages/${receipt.messageId}`)?.content).toBe('明天還有嗎？');
});

test('a person the author has blocked cannot open a new DM with a story reply, and nothing is created', async () => {
  store.docs.set('friendBlocks/bob_alice', { schoolId: 'pu', blockerUid: 'bob', blockedUid: 'alice' });
  const before = [...store.docs];
  await expect(send()).rejects.toMatchObject({
    code: 'permission-denied',
    message: '目前無法回覆這則限時動態。',
  });
  expect([...store.docs]).toEqual(before);
  store.docs.delete('friendBlocks/bob_alice');
  expect((await send()).conversationId).toBe('dm_pu_alice_bob');
});

test('story replies in a DM that already exists still send after the author blocks the replier', async () => {
  const first = await send();
  store.docs.set('friendBlocks/bob_alice', { schoolId: 'pu', blockerUid: 'bob', blockedUid: 'alice' });
  expect(await send()).toEqual(first);
  const next = await send({ replyId: 'test-reply-0000000002', content: '還在嗎' });
  expect(next.conversationId).toBe('dm_pu_alice_bob');
  expect(store.docs.get(`${thread}/messages/${next.messageId}`)?.content).toBe('還在嗎');
  expect([...store.docs.keys()].filter((key) => key.includes('/messages/'))).toHaveLength(2);
});

test('rejects an expired or deleted story, a self reply, and an account switch', async () => {
  store.docs.delete('campusStories/story-1');
  await expect(send()).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(send({ authorUid: 'alice' })).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(send({}, 'charlie')).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(send({}, null)).rejects.toMatchObject({ code: 'unauthenticated' });
  expect(store.docs.has(thread)).toBe(false);
});

test.each([
  { content: '   ' },
  { content: 'a'.repeat(501) },
  { content: 123 },
  { replyId: null },
  { replyId: 'wrong' },
  { storyId: '../bad' },
  { authorUid: 'bob/charlie' },
])('rejects malformed input %j', async (overrides) => {
  await expect(send(overrides)).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(store.docs.has(thread)).toBe(false);
});

test('a failed first commit leaves neither a message nor an empty conversation', async () => {
  store.failNextCommit();
  await expect(send()).rejects.toThrow('commit unavailable');
  expect(store.docs.has(thread)).toBe(false);
  await send();
  expect([...store.docs.keys()].filter((key) => key.includes('/messages/'))).toHaveLength(1);
});