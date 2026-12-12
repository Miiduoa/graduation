import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CourseDiscussion } from './CourseDiscussion';
import {
  createGroupDiscussionPost,
  loadGroupDiscussionPage,
  type GroupDiscussionPost,
} from '@/app/groups/groupDiscussionService';
import {
  readCoursePublication,
  readCourseThread,
  replyToCourseThread,
  watchCourseDiscussion,
} from '@/lib/courseDiscussion';
import { UnconnectedCourseDiscussion } from '@/features/nuni/UnconnectedCourseDiscussion';

vi.mock('@/app/groups/groupDiscussionService', () => ({
  createGroupDiscussionPost: vi.fn(),
  createPublicationIntentId: () => 'intent-1',
  loadGroupDiscussionPage: vi.fn(),
}));
vi.mock('@/lib/courseDiscussion', () => ({
  watchCourseDiscussion: vi.fn(),
  readCoursePublication: vi.fn(),
  readCourseThread: vi.fn(),
  replyToCourseThread: vi.fn(),
  discussionTime: () => undefined,
}));
const scope = { uid: 'student', courseId: 'database', schoolId: 'pu' };
const group = {
  id: scope.courseId,
  schoolId: 'pu',
  name: '資料庫',
  description: '',
  type: 'course' as const,
  role: 'member',
  memberCount: null,
};
const post: GroupDiscussionPost = {
  id: 'intent-1',
  groupId: scope.courseId,
  schoolId: 'pu',
  title: '第三正規化',
  body: '',
  authorId: 'student',
  authorName: null,
  kind: 'question',
  createdAt: null,
};
const listing = (posts: GroupDiscussionPost[]) => ({
  group,
  page: { posts, hasMore: false, cursor: null },
});
let access: Parameters<typeof watchCourseDiscussion>[1];
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  vi.mocked(watchCourseDiscussion).mockImplementation((_scope, next) => {
    access = next;
    next({ status: 'ready', name: '資料庫' });
    return vi.fn();
  });
  vi.mocked(loadGroupDiscussionPage).mockResolvedValue(listing([]));
  vi.mocked(createGroupDiscussionPost).mockResolvedValue(post);
  vi.mocked(readCourseThread).mockResolvedValue({
    title: post.title,
    body: '',
    legacy: false,
    locked: false,
    replies: [],
  });
});
function mount() {
  return render(<CourseDiscussion scope={scope} back="/course/database" />);
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
async function compose() {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '發起新討論' }));
  click('核對討論');
  expect(screen.getByRole('heading', { name: '請填入討論標題' })).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '標題' }), {
    target: { value: post.title },
  });
  click('核對討論');
  expect(screen.getByRole('heading', { name: '確認發布討論' })).toBeTruthy();
  expect(createGroupDiscussionPost).not.toHaveBeenCalled();
}
it('confirms a title-only discussion in the active course, then reads the published thread and posts a reply', async () => {
  await compose();
  click('發布討論');
  await screen.findByText('討論已出現在課程');
  expect(createGroupDiscussionPost).toHaveBeenCalledExactlyOnceWith(
    'student',
    'pu',
    'database',
    {
      title: post.title,
      body: '',
      postId: post.id,
      courseDiscussion: true,
      kind: 'question',
    },
    expect.any(Function),
  );
  click('查看討論');
  await screen.findByText('目前沒有回覆');
  fireEvent.change(screen.getByRole('textbox', { name: '回覆內容' }), {
    target: { value: '候選鍵' },
  });
  vi.mocked(readCourseThread).mockResolvedValue({
    title: post.title,
    body: '',
    legacy: false,
    locked: false,
    replies: [{ id: 'r', author: '老師', body: '候選鍵', time: undefined }],
  });
  click('送出回覆');
  await screen.findByText('老師');
  expect(replyToCourseThread).toHaveBeenCalledExactlyOnceWith(
    scope,
    post.id,
    'intent-1',
    '候選鍵',
    expect.any(Function),
  );
});
it('recognizes a published discussion by its exact intent even when it is absent from the first page', async () => {
  vi.mocked(createGroupDiscussionPost).mockRejectedValue(new Error('offline'));
  await compose();
  click('發布討論');
  await screen.findByText('討論結果尚未確認');
  click('保留草稿');
  await screen.findByRole('button', { name: '繼續草稿' });
  click('繼續草稿');
  vi.mocked(loadGroupDiscussionPage).mockResolvedValue(listing([]));
  vi.mocked(readCoursePublication).mockResolvedValue(post);
  click('更新討論列表');
  await screen.findByText('討論已出現在課程');
  expect(readCoursePublication).toHaveBeenCalledWith(
    scope,
    { postId: post.id, title: post.title, body: '' },
    expect.any(Function),
  );
  expect(createGroupDiscussionPost).toHaveBeenCalledTimes(1);
});
it('only offers to replay the identical frozen publication after an authoritative missing receipt', async () => {
  vi.mocked(createGroupDiscussionPost)
    .mockRejectedValueOnce(new Error('lost response'))
    .mockResolvedValueOnce(post);
  vi.mocked(readCoursePublication)
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce(null);
  await compose();
  click('發布討論');
  await screen.findByText('討論結果尚未確認');
  click('更新討論列表');
  await screen.findByText('無法核對這次發布，請重新更新討論列表。');
  expect(screen.queryByRole('button', { name: '重試原發布' })).toBeNull();
  click('更新討論列表');
  fireEvent.click(await screen.findByRole('button', { name: '重試原發布' }));
  await screen.findByText('討論已出現在課程');
  const calls = vi.mocked(createGroupDiscussionPost).mock.calls;
  expect(calls[1][3]).toEqual(calls[0][3]);
  expect(calls[1][3].postId).toBe('intent-1');
});
it('keeps loaded discussions and the same cursor after a failed next page, then merges the retry', async () => {
  const cursor = { id: 'end', createdAt: { seconds: 1234, nanoseconds: 0 } };
  vi.mocked(loadGroupDiscussionPage)
    .mockResolvedValueOnce({ group, page: { posts: [post], hasMore: true, cursor } })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(listing([{ ...post, id: 'older', title: '較早討論' }]));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '載入更早討論' }));
  expect((await screen.findByRole('alert')).textContent).toContain('無法載入更早討論');
  expect(screen.getByRole('button', { name: post.title })).toBeTruthy();
  click('載入更早討論');
  await screen.findByText('較早討論');
  expect(screen.getByRole('button', { name: post.title })).toBeTruthy();
  expect(
    vi
      .mocked(loadGroupDiscussionPage)
      .mock.calls.slice(1)
      .map((call) => call[4]),
  ).toEqual([cursor, cursor]);
});

it('drops previous pages if reading the next page reports access revocation', async () => {
  vi.mocked(loadGroupDiscussionPage)
    .mockResolvedValueOnce({
      group,
      page: {
        posts: [post],
        hasMore: true,
        cursor: { id: 'p', createdAt: { seconds: 1, nanoseconds: 0 } },
      },
    })
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '載入更早討論' }));
  await screen.findByRole('button', { name: '重新讀取' });
  expect(screen.queryByText(post.title)).toBeNull();
});

it('separates a failed read from an empty course and removes content immediately on access revocation', async () => {
  vi.mocked(loadGroupDiscussionPage)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(listing([{ ...post, locked: true }]));
  mount();
  await screen.findByRole('button', { name: '重新讀取' });
  expect(screen.queryByText('目前沒有討論串')).toBeNull();
  click('重新讀取');
  fireEvent.click(await screen.findByRole('button', { name: post.title + ' · 已鎖定' }));
  vi.mocked(readCourseThread).mockResolvedValue({
    title: post.title,
    body: '',
    legacy: false,
    locked: true,
    replies: [],
  });
  await screen.findByRole('heading', { name: post.title });
  act(() => access({ status: 'denied' }));
  expect(screen.queryByText(post.title)).toBeNull();
  expect(screen.queryByText('送出回覆')).toBeNull();
});
it('shows replies for a locked discussion while keeping its composer closed', async () => {
  vi.mocked(loadGroupDiscussionPage).mockResolvedValue(listing([post]));
  vi.mocked(readCourseThread).mockResolvedValue({
    title: post.title,
    body: '',
    legacy: false,
    locked: true,
    replies: [{ id: 'c', author: '老師', body: '既有回覆', time: undefined }],
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: post.title }));
  await screen.findByText('既有回覆');
  expect(screen.getByText('討論狀態 · 已鎖定')).toBeTruthy();
  expect(screen.queryByLabelText('回覆內容')).toBeNull();
});
it('isolates an unconnected platform draft by account and course and offers the current course source', () => {
  const open = vi.fn();
  const v = render(<UnconnectedCourseDiscussion account="one" workspace="db" onSource={open} />);
  fireEvent.change(screen.getByLabelText('標題'), { target: { value: '週三上課' } });
  click('保留討論草稿');
  expect(screen.getByRole('status').textContent).toContain('已保留');
  click('查看課程來源');
  expect(open).toHaveBeenCalledOnce();
  v.unmount();
  const second = render(
    <UnconnectedCourseDiscussion account="two" workspace="db" onSource={open} />,
  );
  expect(screen.getByLabelText('標題')).toHaveProperty('value', '');
  second.unmount();
  render(<UnconnectedCourseDiscussion account="one" workspace="db" onSource={open} />);
  expect(screen.getByLabelText('標題')).toHaveProperty('value', '週三上課');
  expect(screen.queryByRole('button', { name: '發布討論' })).toBeNull();
});
