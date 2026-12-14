import { privateFilesEnabled, uploadPrivateFile } from '@/lib/privateFiles';
import { Suspense } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import GroupDiscussionPage from './[groupId]/page';
import {
  createGroupDiscussionPost,
  loadGroupDiscussionPage,
  type GroupDiscussionPost,
} from './groupDiscussionService';

vi.mock('@/lib/privateFiles', async () => ({
  ...await vi.importActual<typeof import('@/lib/privateFiles')>('@/lib/privateFiles'),
  privateFilesEnabled: vi.fn(() => false),
  uploadPrivateFile: vi.fn(),
  claimPrivateFile: vi.fn(async () => {}),
}));

const account = vi.hoisted(() => ({
  user: { uid: 'alice', displayName: 'Alice' } as {
    uid: string;
    displayName?: string | null;
  } | null,
  loading: false,
}));

vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: { getIdToken: async () => 'test-token' } }),
}));

vi.mock('@/components/AuthGuard', () => ({ useAuth: () => account }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('./groupDiscussionService', async () => {
  const actual = await vi.importActual<typeof import('./groupDiscussionService')>(
    './groupDiscussionService',
  );
  return {
    ...actual,
    loadGroupDiscussionPage: vi.fn(),
    createGroupDiscussionPost: vi.fn(),
    updateGroupDiscussionPost: vi.fn(),
    deleteGroupDiscussionPost: vi.fn(),
  };
});

const group = {
  id: 'g1',
  schoolId: 'pu',
  name: '攝影社',
  description: '',
  type: 'club' as const,
  role: 'member',
  memberCount: 4,
};

const post: GroupDiscussionPost = {
  id: 'p1',
  groupId: 'g1',
  kind: 'post',
  title: '週三外拍',
  body: '中午校門口集合',
  authorId: 'alice',
  authorName: 'Alice',
  schoolId: 'pu',
  createdAt: null,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function renderPage() {
  const params = Promise.resolve({ groupId: 'g1' });
  const searchParams = Promise.resolve({ schoolId: 'pu' });
  return render(
    <Suspense>
      <GroupDiscussionPage params={params} searchParams={searchParams} />
    </Suspense>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(privateFilesEnabled).mockImplementation(() => process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND === 'supabase');
  account.user = { uid: 'alice', displayName: 'Alice' };
  account.loading = false;
  sessionStorage.clear();
  vi.mocked(loadGroupDiscussionPage).mockResolvedValue({
    group,
    page: { posts: [post], cursor: null, hasMore: false },
  });
  vi.mocked(createGroupDiscussionPost).mockResolvedValue({
    ...post,
    id: 'p-new',
    title: '新貼文',
    body: '內容',
  });
});

it('keeps 我的群組 and 我的社團 as plain related links instead of a tab pair', async () => {
  await act(async () => {
    renderPage();
  });
  const related = await screen.findByRole('navigation', { name: '相關頁面' });
  expect(
    within(related)
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]),
  ).toEqual([
    ['我的群組', '/groups?schoolId=pu'],
    ['我的社團', '/clubs?schoolId=pu'],
  ]);
  expect(screen.queryByRole('navigation', { name: '校園群組' })).toBeNull();
});

it('requires school Firebase account and does not invent posts while loading', async () => {
  account.user = null;
  await act(async () => {
    renderPage();
  });
  expect(screen.getByRole('link', { name: '登入 TronClass' })).toBeTruthy();
  expect(loadGroupDiscussionPage).not.toHaveBeenCalled();
});

it('lists authorized posts and recovers draft after a failed publish', async () => {
  const failed = deferred<GroupDiscussionPost>();
  vi.mocked(createGroupDiscussionPost).mockReturnValueOnce(failed.promise);
  await act(async () => {
    renderPage();
  });
  await screen.findByText('週三外拍');
  fireEvent.change(screen.getByLabelText('標題'), { target: { value: '草稿標題' } });
  fireEvent.change(screen.getByLabelText('內容'), { target: { value: '草稿內容' } });
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await act(async () => failed.reject(new Error('offline')));
  expect(screen.getByRole('alert').textContent).toMatch(/尚未確認|原稿已保留/);
  expect((screen.getByLabelText('標題') as HTMLInputElement).value).toBe('草稿標題');
  expect((screen.getByLabelText('內容') as HTMLTextAreaElement).value).toBe('草稿內容');
  expect(screen.getByRole('button', { name: '重試確認' })).toBeTruthy();
  expect(createGroupDiscussionPost).toHaveBeenCalledWith(
    'alice',
    'pu',
    'g1',
    expect.objectContaining({
      title: '草稿標題',
      body: '草稿內容',
      postId: expect.any(String),
    }),
    expect.any(Function),
    'Alice',
  );
});

it('leave during publish keeps the same intent so remount retry confirms one post', async () => {
  const first = deferred<GroupDiscussionPost>();
  vi.mocked(createGroupDiscussionPost).mockReturnValueOnce(first.promise);
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = renderPage();
  });
  await screen.findByText('週三外拍');
  fireEvent.change(screen.getByLabelText('標題'), { target: { value: '外拍集合' } });
  fireEvent.change(screen.getByLabelText('內容'), { target: { value: '週三中午' } });
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  const firstCall = vi.mocked(createGroupDiscussionPost).mock.calls[0]!;
  const intentId = (firstCall[3] as { postId: string }).postId;
  const firstScope = firstCall[4];
  account.user = null;
  await act(async () => {
    view.rerender(
      <Suspense>
        <GroupDiscussionPage
          params={Promise.resolve({ groupId: 'g1' })}
          searchParams={Promise.resolve({ schoolId: 'pu' })}
        />
      </Suspense>,
    );
  });
  expect(screen.getByRole('link', { name: '登入 TronClass' })).toBeTruthy();
  expect(firstScope()).toBe(false);
  await act(async () =>
    first.resolve({
      ...post,
      id: intentId,
      title: '外拍集合',
      body: '週三中午',
    }),
  );
  expect(screen.queryByText('外拍集合')).toBeNull();

  account.user = { uid: 'alice', displayName: 'Alice' };
  vi.mocked(loadGroupDiscussionPage).mockResolvedValueOnce({
    group,
    page: {
      posts: [{ ...post, id: intentId, title: '外拍集合', body: '週三中午' }],
      cursor: null,
      hasMore: false,
    },
  });
  vi.mocked(createGroupDiscussionPost).mockResolvedValueOnce({
    ...post,
    id: intentId,
    title: '外拍集合',
    body: '週三中午',
  });
  await act(async () => {
    view.rerender(
      <Suspense>
        <GroupDiscussionPage
          params={Promise.resolve({ groupId: 'g1' })}
          searchParams={Promise.resolve({ schoolId: 'pu' })}
        />
      </Suspense>,
    );
  });
  await screen.findByText('外拍集合');
  // 鎖定意圖自 sessionStorage 恢復；重試必須使用同一 postId，不可自動換新。
  fireEvent.click(screen.getByRole('button', { name: '重試確認' }));
  await waitFor(() =>
    expect(createGroupDiscussionPost).toHaveBeenLastCalledWith(
      'alice',
      'pu',
      'g1',
      expect.objectContaining({ title: '外拍集合', body: '週三中午', postId: intentId }),
      expect.any(Function),
      'Alice',
    ),
  );
  expect(
    vi
      .mocked(createGroupDiscussionPost)
      .mock.calls.filter((call) => (call[3] as { postId: string }).postId === intentId),
  ).toHaveLength(2);
});

it('conflict never auto-mints a new id; uncertain edits cannot overwrite locked intent', async () => {
  const intentId = 'locked-intent';
  sessionStorage.setItem(
    'campus-one:group-draft:pu:g1:alice',
    JSON.stringify({
      intent: { postId: intentId, title: '原稿標題', body: '原稿內容', kind: 'post' },
      phase: 'conflict',
    }),
  );
  vi.mocked(createGroupDiscussionPost).mockRejectedValueOnce(new Error('Post intent conflict'));
  await act(async () => {
    renderPage();
  });
  await screen.findByText('週三外拍');
  expect(screen.getByDisplayValue('原稿標題')).toBeTruthy();
  expect((screen.getByLabelText('標題') as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重試確認' }));
  await screen.findByText(/請先查看討論列表/);
  expect(createGroupDiscussionPost).toHaveBeenCalledTimes(1);
  expect(createGroupDiscussionPost).toHaveBeenCalledWith(
    'alice',
    'pu',
    'g1',
    expect.objectContaining({ postId: intentId, title: '原稿標題', body: '原稿內容' }),
    expect.any(Function),
    'Alice',
  );
  // 明確開始新貼文後才換意圖
  fireEvent.click(screen.getByRole('button', { name: '開始新貼文' }));
  fireEvent.change(screen.getByLabelText('標題'), { target: { value: '新意圖標題' } });
  fireEvent.change(screen.getByLabelText('內容'), { target: { value: '新意圖內容' } });
  vi.mocked(createGroupDiscussionPost).mockResolvedValueOnce({
    ...post,
    id: 'brand-new',
    title: '新意圖標題',
    body: '新意圖內容',
  });
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await waitFor(() =>
    expect(createGroupDiscussionPost).toHaveBeenLastCalledWith(
      'alice',
      'pu',
      'g1',
      expect.objectContaining({
        title: '新意圖標題',
        body: '新意圖內容',
        postId: expect.not.stringMatching(intentId),
      }),
      expect.any(Function),
      'Alice',
    ),
  );
});

it('ignores stale discussion results after account switch', async () => {
  const slow = deferred<Awaited<ReturnType<typeof loadGroupDiscussionPage>>>();
  vi.mocked(loadGroupDiscussionPage).mockReturnValueOnce(slow.promise);
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = renderPage();
  });
  account.user = { uid: 'bob', displayName: 'Bob' };
  vi.mocked(loadGroupDiscussionPage).mockResolvedValueOnce({
    group: { ...group, name: 'Bob 的群組' },
    page: { posts: [], cursor: null, hasMore: false },
  });
  await act(async () => {
    view.rerender(
      <Suspense>
        <GroupDiscussionPage
          params={Promise.resolve({ groupId: 'g1' })}
          searchParams={Promise.resolve({ schoolId: 'pu' })}
        />
      </Suspense>,
    );
  });
  await screen.findByText('尚無貼文');
  await act(async () =>
    slow.resolve({
      group: { ...group, name: '舊帳號群組' },
      page: {
        posts: [{ ...post, title: '不該出現的貼文' }],
        cursor: null,
        hasMore: false,
      },
    }),
  );
  expect(screen.queryByText('不該出現的貼文')).toBeNull();
});

it('paginates discussion history without dropping the first page', async () => {
  vi.mocked(loadGroupDiscussionPage)
    .mockResolvedValueOnce({
      group,
      page: {
        posts: [post],
        cursor: { id: 'cursor' } as never,
        hasMore: true,
      },
    })
    .mockResolvedValueOnce({
      group,
      page: {
        posts: [{ ...post, id: 'p2', title: '更早的貼文' }],
        cursor: null,
        hasMore: false,
      },
    });
  await act(async () => {
    renderPage();
  });
  await screen.findByText('週三外拍');
  fireEvent.click(screen.getByRole('button', { name: '載入更早的貼文' }));
  await screen.findByText('更早的貼文');
  expect(screen.getByText('週三外拍')).toBeTruthy();
  expect(loadGroupDiscussionPage).toHaveBeenCalledTimes(2);
});

it('keeps the visible draft and does not dispatch when the publication record cannot be saved', async () => {
  await act(async () => { renderPage(); });
  await screen.findByText('週三外拍');
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('quota exceeded', 'QuotaExceededError');
  });
  try {
    fireEvent.change(screen.getByLabelText('標題'), { target: { value: '需保留標題' } });
    fireEvent.change(screen.getByLabelText('內容'), { target: { value: '需保留內容' } });
    fireEvent.click(screen.getByRole('button', { name: '發布' }));
    expect(createGroupDiscussionPost).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('尚未送出貼文');
    expect((screen.getByLabelText('內容') as HTMLTextAreaElement).value).toBe('需保留內容');
    expect((screen.getByLabelText('內容') as HTMLTextAreaElement).disabled).toBe(false);
  } finally {
    storage.mockRestore();
  }
});

it('shows attachment input only when Supabase is enabled and stores uploaded paths', async () => {
  const privateFiles = await import('@/lib/privateFiles');
  const upload = vi.spyOn(privateFiles, 'uploadPrivateFile').mockResolvedValue({ path: 'ignored' });
  const view = await act(async () => renderPage());
  await screen.findByText('週三外拍');
  expect(screen.queryByLabelText('附加圖片或文件')).toBeNull();
  view.unmount();
  process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND = 'supabase';
  try {
    await act(async () => {
      renderPage();
    });
    await screen.findByText('週三外拍');
    fireEvent.change(screen.getByLabelText('標題'), { target: { value: '新貼文' } });
    fireEvent.change(screen.getByLabelText('內容'), { target: { value: '內容' } });
    fireEvent.change(screen.getByLabelText('附加圖片或文件'), {
      target: { files: [new File(['pdf'], 'note.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: '發布' }));
    await waitFor(() => expect(createGroupDiscussionPost).toHaveBeenCalled());
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({
        path: expect.stringMatching(/^groups\/g1\/posts\/[^/]+\/0-[a-z0-9]+-[a-z0-9]+\.pdf$/),
        originalFilename: 'note.pdf',
      }),
    );
    expect(vi.mocked(createGroupDiscussionPost).mock.calls[0]?.[3].attachments).toEqual([
      expect.stringMatching(/^groups\/g1\/posts\//),
    ]);
  } finally {
    delete process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND;
    upload.mockRestore();
  }
});

it('limits attachments and resumes a throttled draft without uploading completed files again', async () => {
  vi.mocked(privateFilesEnabled).mockReturnValue(true);
  vi.mocked(uploadPrivateFile)
    .mockResolvedValueOnce({ path: 'ignored' })
    .mockRejectedValueOnce(Object.assign(new Error('limited'), { statusCode: 429 }))
    .mockResolvedValue({ path: 'ignored' });
  await act(async () => { renderPage(); });
  await screen.findByText('週三外拍');
  fireEvent.change(screen.getByLabelText('標題'), { target: { value: '附件貼文' } });
  fireEvent.change(screen.getByLabelText('內容'), { target: { value: '附件內容' } });
  const files = Array.from({ length: 7 }, (_, i) => new File(['x'], `${i}.txt`, { type: 'text/plain' }));
  const picker = screen.getByLabelText('附加圖片或文件');
  fireEvent.change(picker, { target: { files } });
  expect(screen.getByRole('alert').textContent).toContain('最多選取 6');
  fireEvent.change(picker, { target: { files: files.slice(0, 3) } });
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await screen.findByText('上傳太頻繁，請稍後再試');
  expect(uploadPrivateFile).toHaveBeenCalledTimes(2);
  expect(createGroupDiscussionPost).not.toHaveBeenCalled();
  const firstPath = vi.mocked(uploadPrivateFile).mock.calls[0][0].path;
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await screen.findByText('已發布貼文。');
  expect(uploadPrivateFile).toHaveBeenCalledTimes(4);
  expect(vi.mocked(uploadPrivateFile).mock.calls[2][0].path).not.toBe(vi.mocked(uploadPrivateFile).mock.calls[1][0].path);
  expect(vi.mocked(createGroupDiscussionPost).mock.calls[0][3].attachments?.[0]).toBe(firstPath);
  expect((picker as HTMLInputElement).disabled).toBe(false);
});

it('discards upload progress when starting a new draft', async () => {
  vi.mocked(privateFilesEnabled).mockReturnValue(true);
  vi.mocked(uploadPrivateFile).mockRejectedValue(Object.assign(new Error('limited'), { statusCode: 429 }));
  await act(async () => { renderPage(); });
  await screen.findByText('週三外拍');
  const fill = () => {
    fireEvent.change(screen.getByLabelText('標題'), { target: { value: '附件貼文' } });
    fireEvent.change(screen.getByLabelText('內容'), { target: { value: '附件內容' } });
    fireEvent.change(screen.getByLabelText('附加圖片或文件'), { target: { files: [new File(['x'], 'a.txt')] } });
  };
  fill();
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await screen.findByText('上傳太頻繁，請稍後再試');
  const path = vi.mocked(uploadPrivateFile).mock.calls[0][0].path;
  fireEvent.click(screen.getByRole('button', { name: '開始新貼文' }));
  fill();
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await waitFor(() => expect(uploadPrivateFile).toHaveBeenCalledTimes(2));
  expect(vi.mocked(uploadPrivateFile).mock.calls[1][0].path).not.toBe(path);
});

it.each(['upload response', 'finalization'])('retries failed %s with a new path and retains confirmed attachments', async (failure) => {
  const actual = await vi.importActual<typeof import('@/lib/privateFiles')>('@/lib/privateFiles');
  vi.mocked(uploadPrivateFile).mockImplementation(actual.uploadPrivateFile);
  process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND = 'supabase';
  const stored = new Set<string>();
  const puts: string[] = [];
  const network = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const { path, action } = JSON.parse(String(init.body));
      if (action === 'finalize') {
        if (failure === 'finalization' && puts.length === 2) {
          return { ok: false, status: 413, json: async () => ({ error: 'File is too large' }) } as Response;
        }
        return { ok: true, status: 200, json: async () => ({ path, finalized: true }) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({ path, url: path, method: 'PUT', headers: { 'If-None-Match': '*' }, expiresAt: 'later', maxBytes: 1000, requiresFinalize: true }) } as Response;
    }
    const path = String(url);
    puts.push(path);
    expect(init?.headers).toEqual({ 'If-None-Match': '*' });
    if (stored.has(path)) return { ok: false, status: 412 } as Response;
    stored.add(path);
    if (failure === 'upload response' && puts.length === 2) throw new TypeError('Response lost');
    return { ok: true, status: 200 } as Response;
  });
  vi.stubGlobal('fetch', network);
  const view = await act(async () => renderPage());
  try {
    await screen.findByText('週三外拍');
    fireEvent.change(screen.getByLabelText('標題'), { target: { value: '附件貼文' } });
    fireEvent.change(screen.getByLabelText('內容'), { target: { value: '附件內容' } });
    fireEvent.change(screen.getByLabelText('附加圖片或文件'), { target: { files: [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
      new File(['b'], 'b.txt', { type: 'text/plain' }),
    ] } });
    fireEvent.click(screen.getByRole('button', { name: '發布' }));
    await screen.findByText('附件上傳失敗，請確認檔案格式與連線後重試。');
    expect(createGroupDiscussionPost).not.toHaveBeenCalled();
    expect(puts).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '發布' }));
    await screen.findByText('已發布貼文。');
    expect(puts).toHaveLength(3);
    expect(puts[2]).not.toBe(puts[1]);
    expect(puts[2].split('/').slice(0, 4)).toEqual(puts[1].split('/').slice(0, 4));
    const { parsePrivateFilePath } = await import('@campus/shared/src/privateFileAccess');
    puts.forEach((path) => expect(parsePrivateFilePath(path)?.kind).toBe('group-post'));
    expect(vi.mocked(createGroupDiscussionPost).mock.calls[0][3].attachments).toEqual([puts[0], puts[2]]);
  } finally {
    view.unmount();
    delete process.env.NEXT_PUBLIC_FILE_STORAGE_BACKEND;
    vi.unstubAllGlobals();
  }
});

it('reuploads only a cached attachment whose claim returns 410', async () => {
  const { claimPrivateFile } = await import('@/lib/privateFiles');
  vi.mocked(privateFilesEnabled).mockReturnValue(true);
  vi.mocked(uploadPrivateFile)
    .mockResolvedValueOnce({ path: 'ignored' })
    .mockRejectedValueOnce(Object.assign(new Error('limited'), { statusCode: 429 }))
    .mockResolvedValue({ path: 'ignored' });
  vi.mocked(claimPrivateFile).mockResolvedValue(undefined);
  await act(async () => { renderPage(); });
  await screen.findByText('週三外拍');
  fireEvent.change(screen.getByLabelText('標題'), { target: { value: '附件貼文' } });
  fireEvent.change(screen.getByLabelText('內容'), { target: { value: '附件內容' } });
  fireEvent.change(screen.getByLabelText('附加圖片或文件'), {
    target: { files: [new File(['a'], 'one.txt', { type: 'text/plain' }), new File(['b'], 'two.txt', { type: 'text/plain' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await screen.findByText('上傳太頻繁，請稍後再試');
  const expired = vi.mocked(uploadPrivateFile).mock.calls[0][0].path;
  vi.mocked(claimPrivateFile).mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }));
  fireEvent.click(screen.getByRole('button', { name: '發布' }));
  await screen.findByText('已發布貼文。');
  expect(uploadPrivateFile).toHaveBeenCalledTimes(4);
  expect(vi.mocked(createGroupDiscussionPost).mock.calls[0][3].attachments).not.toContain(expired);
});
