'use client';
import { claimPrivateFile } from '@/lib/privateFiles';
import { safePrivateFileName } from '@campus/shared/src/privateFileAccess';

import { use, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { PRIVATE_FILE_UPLOADS_PER_MINUTE, PRIVATE_FILE_UPLOAD_RATE_MESSAGE } from '@campus/shared/src/privateFileUploads';
import { GroupCover } from '@/components/GroupCover';
import { privateFilesEnabled, privateGroupPostPath, uploadPrivateFile } from '@/lib/privateFiles';
import { PrivateAttachment } from '@/components/PrivateAttachment';
import { SiteShell } from '@/components/SiteShell';
import { useAuth } from '@/components/AuthGuard';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import {
  canEditPost,
  createGroupDiscussionPost,
  createPublicationIntentId,
  deleteGroupDiscussionPost,
  loadGroupDiscussionPage,
  updateGroupDiscussionPost,
  type GroupDiscussionPost,
} from './groupDiscussionService';
import type { MemberGroup } from './groupService';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import styles from './groups.module.css';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      group: MemberGroup;
      posts: GroupDiscussionPost[];
      hasMore: boolean;
    };

/** 送出前凍結的發布意圖；未確認成功前不可被草稿編輯覆寫。 */
type PublicationIntent = {
  postId: string;
  attachments?: string[];
  title: string;
  body: string;
  kind: 'post' | 'question';
};

type StoredCompose = {
  /** 可自由編輯的草稿（僅在無鎖定意圖時寫回）。 */
  draft?: { title: string; body: string; kind: 'post' | 'question' };
  /** 已送出或衝突中的不可變意圖。 */
  intent?: PublicationIntent;
  phase?: 'idle' | 'uncertain' | 'conflict';
};

const kindLabels = { post: '討論', question: '提問', announcement: '公告' };

function readStoredCompose(key: string): StoredCompose | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredCompose & {
      title?: string;
      body?: string;
      kind?: string;
      postId?: string;
    };
    // 相容舊草稿格式。
    if (!parsed.intent && !parsed.draft && (parsed.title || parsed.body || parsed.postId)) {
      const postId =
        typeof parsed.postId === 'string' && parsed.postId && !parsed.postId.includes('/')
          ? parsed.postId
          : createPublicationIntentId();
      const draft = {
        title: typeof parsed.title === 'string' ? parsed.title : '',
        body: typeof parsed.body === 'string' ? parsed.body : '',
        kind: (parsed.kind === 'question' ? 'question' : 'post') as 'post' | 'question',
      };
      return {
        draft,
        intent: parsed.phase === 'uncertain' || parsed.phase === 'conflict'
          ? { ...draft, postId }
          : undefined,
        phase: parsed.phase === 'conflict' || parsed.phase === 'uncertain' ? parsed.phase : 'idle',
      };
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredCompose(key: string, value: StoredCompose | null) {
  try {
    if (!value || (!value.draft && !value.intent)) {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, JSON.stringify(value));
    }
    return true;
  } catch {
    return false;
  }
}

function DiscussionBoard({
  uid,
  schoolId,
  groupId,
  displayName,
}: {
  uid: string;
  schoolId: string;
  groupId: string;
  displayName?: string | null;
}) {
  const draftKey = `campus-one:group-draft:${schoolId}:${groupId}:${uid}`;
  const initial = readStoredCompose(draftKey);
  const initialForm = initial?.intent ?? initial?.draft;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [attachmentsLocked, setAttachmentsLocked] = useState(false);
  const uploadDraft = useRef<{ postId: string; completed: Map<File, string> } | null>(null);
  const [title, setTitle] = useState(initialForm?.title ?? '');
  const [body, setBody] = useState(initialForm?.body ?? '');
  const [kind, setKind] = useState<'post' | 'question'>(initialForm?.kind ?? 'post');
  /** 鎖定中的發布意圖；有值時表單編輯不得覆寫其內容。 */
  const [lockedIntent, setLockedIntent] = useState<PublicationIntent | null>(
    initial?.intent ?? null,
  );
  const [phase, setPhase] = useState<'idle' | 'uncertain' | 'conflict'>(
    initial?.phase === 'conflict' || initial?.phase === 'uncertain' ? initial.phase : 'idle',
  );
  const [pending, setPending] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const intentLocked = phase === 'uncertain' || phase === 'conflict';
  const draftSaved = Boolean(title.trim() || body.trim() || lockedIntent);
  const mounted = useRef(false);
  const generation = useRef(0);
  const cursorRef =
    useRef<Awaited<ReturnType<typeof loadGroupDiscussionPage>>['page']['cursor']>(null);

  const load = useCallback(
    (mode: 'replace' | 'append' = 'replace') => {
      const request = ++generation.current;
      const current = () => mounted.current && request === generation.current;
      if (mode === 'replace') {
        cursorRef.current = null;
        setState({ status: 'loading' });
      } else {
        setLoadingMore(true);
      }
      return loadGroupDiscussionPage(
        uid,
        schoolId,
        groupId,
        current,
        mode === 'append' ? cursorRef.current : null,
      ).then(
        ({ group, page }) => {
          if (!current()) return;
          cursorRef.current = page.cursor;
          setState((previous) => {
            if (mode === 'append' && previous.status === 'ready') {
              const seen = new Set(previous.posts.map((row) => row.id));
              return {
                status: 'ready',
                group,
                posts: [...previous.posts, ...page.posts.filter((row) => !seen.has(row.id))],
                hasMore: page.hasMore,
              };
            }
            return {
              status: 'ready',
              group,
              posts: page.posts,
              hasMore: page.hasMore,
            };
          });
          setLoadingMore(false);
          setNotice(null);
        },
        (failure: unknown) => {
          if (!current()) return;
          setLoadingMore(false);
          setState({
            status: 'error',
            message:
              failure instanceof Error && failure.message
                ? failure.message
                : '暫時無法讀取討論。請確認 TronClass 帳號與成員資格後再試。',
          });
        },
      );
    },
    [uid, schoolId, groupId],
  );

  useEffect(() => {
    mounted.current = true;
    void load('replace');
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (lockedIntent) {
      // 不確定／衝突期間：只持久化不可變意圖，表單暫改不得覆寫 intent 內容。
      writeStoredCompose(draftKey, {
        intent: lockedIntent,
        phase: phase === 'conflict' ? 'conflict' : 'uncertain',
      });
      return;
    }
    if (!title.trim() && !body.trim()) {
      writeStoredCompose(draftKey, null);
      return;
    }
    const saved = writeStoredCompose(draftKey, {
      draft: { title, body, kind },
      phase: 'idle',
    });
    if (!saved) setNotice({ text: '無法在這台裝置保留草稿，請先複製內容備份，再重試。', error: true });
  }, [title, body, kind, draftKey, phase, lockedIntent]);

  function beginNewPublication() {
    uploadDraft.current = null;
    setAttachmentsLocked(false);
    if (fileInput.current) fileInput.current.value = '';
    setLockedIntent(null);
    setPhase('idle');
    setFiles([]);
    setTitle('');
    setBody('');
    setKind('post');
    setNotice(null);
    writeStoredCompose(draftKey, null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || state.status !== 'ready') return;
    const request = generation.current;
    const current = () => mounted.current && request === generation.current;

    // 已有鎖定意圖：只能用該意圖重試，絕不可因衝突自動換 ID。
    let intent: PublicationIntent = lockedIntent ?? {
      postId: uploadDraft.current?.postId ?? createPublicationIntentId(),
      title: title.trim(),
      body: body.trim(),
      kind,
    };
    if (!intent.title || !intent.body) return;

    if (!lockedIntent && files.length && privateFilesEnabled()) {
      setPending(true);
      try {
        const progress = uploadDraft.current ?? { postId: intent.postId, completed: new Map<File, string>() };
        uploadDraft.current = progress;
        setAttachmentsLocked(true);
        const attachments: string[] = [];
        for (const [index, file] of files.entries()) {
          let completed = progress.completed.get(file);
          if (completed) {
            try { await claimPrivateFile(completed, `groups/${groupId}/posts/${intent.postId}`); }
            catch (error) {
              if ((error as { statusCode?: number }).statusCode !== 410) throw error;
              progress.completed.delete(file);
              completed = undefined;
            }
          }
          if (completed) {
            attachments.push(completed);
            continue;
          }
          const path = privateGroupPostPath(
            groupId,
            intent.postId,
            safePrivateFileName(`${index}-${Date.now().toString(36)}-${crypto.randomUUID().replace(/-/g, '')}`, file.name),
          );
          if (!path) throw new Error('附件路徑無效');
          await uploadPrivateFile({
            path,
            body: file,
            originalFilename: file.name,
            contentType: file.type || 'application/octet-stream',
          });
          progress.completed.set(file, path);
          try { await claimPrivateFile(path, `groups/${groupId}/posts/${intent.postId}`); }
          catch (error) { if ((error as { statusCode?: number }).statusCode === 410) progress.completed.delete(file); throw error; }
          attachments.push(path);
        }
        intent = { ...intent, attachments };
      } catch (failure) {
        if (!current()) return;
        const limited = (failure as { statusCode?: number })?.statusCode === 429;
        setNotice({ text: limited ? PRIVATE_FILE_UPLOAD_RATE_MESSAGE : '附件上傳失敗，請確認檔案格式與連線後重試。', error: true });
        setPending(false);
        return;
      }
      if (!current()) return;
      setPending(false);
    }
    if (!writeStoredCompose(draftKey, { intent, phase: 'uncertain' })) {
      setNotice({ text: '無法保留這次的發布記錄，尚未送出貼文。請先複製內容備份，再重試。', error: true, });
      return;
    }

    setLockedIntent(intent);
    setPhase('uncertain');
    setTitle(intent.title);
    setBody(intent.body);
    setKind(intent.kind);
    setPending(true);
    setNotice(null);

    try {
      for (const path of intent.attachments ?? []) {
        try { await claimPrivateFile(path, `groups/${groupId}/posts/${intent.postId}`); }
        catch (error) {
          if ((error as { statusCode?: number }).statusCode === 410) {
            for (const [file, completed] of uploadDraft.current?.completed ?? [])
              if (completed === path) uploadDraft.current?.completed.delete(file);
            setLockedIntent(null);
            setPhase('idle');
            setAttachmentsLocked(false);
            writeStoredCompose(draftKey, null);
            setNotice({ text: '附件已失效，請重新選擇或重試上傳。', error: true });
            return;
          }
          throw error;
        }
      }
      const created = await createGroupDiscussionPost(
        uid,
        schoolId,
        groupId,
        {
          title: intent.title,
          body: intent.body,
          kind: intent.kind,
          postId: intent.postId,
          ...(intent.attachments?.length ? { attachments: intent.attachments } : {}),
        },
        current,
        displayName,
      );
      // 離開後即使伺服器已成功，也不更新舊畫面；意圖保留供 remount 重試確認。
      if (!current()) return;
      setState((previous) =>
        previous.status === 'ready'
          ? { ...previous, posts: [created, ...previous.posts.filter((row) => row.id !== created.id)], }
          : previous,
      );
      setLockedIntent(null);
      setPhase('idle');
      uploadDraft.current = null;
      setAttachmentsLocked(false);
      if (fileInput.current) fileInput.current.value = '';
      setFiles([]);
      setTitle('');
      setBody('');
      setKind('post');
      writeStoredCompose(draftKey, null);
      setNotice({ text: '已發布貼文。', error: false });
    } catch (failure) {
      if (!current()) return;
      // 不論衝突或連線不確定，都保留「同一」嘗試過的意圖。
      setLockedIntent(intent);
      setTitle(intent.title);
      setBody(intent.body);
      setKind(intent.kind);
      if (failure instanceof Error && failure.message === 'Post intent conflict') {
        setPhase('conflict');
        writeStoredCompose(draftKey, { intent, phase: 'conflict' });
        setNotice({
          text: '先前送出的貼文已有不同內容。請先查看討論列表，再重試確認或開始新貼文。',
          error: true,
        });
      } else {
        setPhase('uncertain');
        writeStoredCompose(draftKey, { intent, phase: 'uncertain' });
        setNotice({
          text: '發布結果尚未確認，原稿已保留。重試會先確認是否發布成功，避免重複貼文。',
          error: true,
        });
      }
    } finally {
      if (current()) setPending(false);
    }
  }

  async function saveEdit(post: GroupDiscussionPost) {
    if (pending || state.status !== 'ready') return;
    setPending(true);
    setNotice(null);
    const request = generation.current;
    const current = () => mounted.current && request === generation.current;
    try {
      await updateGroupDiscussionPost(
        uid,
        schoolId,
        groupId,
        post.id,
        { title: editTitle, body: editBody },
        current,
        post,
      );
      if (!current()) return;
      setState((previous) =>
        previous.status === 'ready'
          ? {
              ...previous,
              posts: previous.posts.map((row) =>
                row.id === post.id
                  ? { ...row, title: editTitle.trim(), body: editBody.trim() }
                  : row,
              ),
            }
          : previous,
      );
      setEditingId(null);
      setNotice({ text: '已更新貼文。', error: false });
    } catch {
      if (current()) {
        setNotice({ text: '更新未能確認，內容仍保留在編輯欄。', error: true });
      }
    } finally {
      if (current()) setPending(false);
    }
  }

  async function removePost(post: GroupDiscussionPost) {
    if (pending || state.status !== 'ready') return;
    setPending(true);
    setNotice(null);
    const request = generation.current;
    const current = () => mounted.current && request === generation.current;
    try {
      await deleteGroupDiscussionPost(uid, schoolId, groupId, post.id, current, post);
      if (!current()) return;
      setState((previous) =>
        previous.status === 'ready'
          ? { ...previous, posts: previous.posts.filter((row) => row.id !== post.id) }
          : previous,
      );
      setConfirmDelete(null);
      setNotice({ text: '已刪除貼文。', error: false });
    } catch {
      if (current()) {
        setNotice({ text: '刪除未能確認，請更新列表後再決定是否重試。', error: true });
      }
    } finally {
      if (current()) setPending(false);
    }
  }

  if (state.status === 'loading') {
    return (
      <p className={styles.status} role="status">
        正在確認成員資格並載入討論…
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <section className={styles.status} role="alert">
        <h2>無法開啟討論</h2>
        <p>{state.message}</p>
        <button className="btn primary" onClick={() => void load('replace')}>
          重新讀取
        </button>
      </section>
    );
  }

  const { group, posts, hasMore } = state;
  return (
    <div className={styles.page}>
      <GroupCover key={group.id} groupId={group.id} coverUrl={group.coverUrl} role={group.role} />
      <div className={styles.source}>
        <div>
          <p>
            {group.name} · {group.role === 'owner' ? '擁有者' : '成員'}
          </p>
          <p className={styles.availability}>此討論僅供已取得學校資格的群組成員使用。</p>
        </div>
        <button className="btn" disabled={pending || loadingMore} onClick={() => void load('replace')}
        >
          更新討論
        </button>
      </div>

      <form className={styles.compose} onSubmit={submit}>
        <div>
          <h2>發布討論</h2>
          <p>
            {phase === 'conflict'
              ? '先前送出的貼文已有不同內容，請先查看列表。'
              : phase === 'uncertain'
                ? '這篇貼文的發布結果尚未確認。可以重試確認；開始新貼文前，請先查看列表是否已發布。'
                : draftSaved
                  ? '標題與內容會寫入目前群組；已在此裝置保留草稿。'
                  : '標題與內容會寫入目前群組。'}
          </p>
        </div>
        <label className={styles.field}>
          類型
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as 'post' | 'question')}
            disabled={pending || intentLocked}
          >
            <option value="post">討論</option>
            <option value="question">提問</option>
          </select>
        </label>
        <label className={styles.field}>
          標題
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            disabled={pending || intentLocked}
            required
          />
        </label>
        <label className={styles.field}>
          內容
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={8000}
            rows={5}
            disabled={pending || intentLocked}
            required
          />
        </label>
        {privateFilesEnabled() && (
          <label>
            附加圖片或文件
            <input
              ref={fileInput}
              type="file"
              multiple
              disabled={pending || intentLocked || attachmentsLocked}
              accept="image/*,.pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
              onChange={(event) => {
                const selected = Array.from(event.target.files ?? []);
                if (selected.length > PRIVATE_FILE_UPLOADS_PER_MINUTE) {
                  event.target.value = '';
                  setNotice({ text: `單次最多選取 ${PRIVATE_FILE_UPLOADS_PER_MINUTE} 個附件`, error: true });
                  return;
                }
                setFiles(selected);
              }}
            />
          </label>
        )}
        <div className={styles.actions}>
          <button
            className="btn primary"
            type="submit"
            disabled={pending || !title.trim() || !body.trim()}
          >
            {pending ? '正在確認…' : intentLocked ? '重試確認' : '發布'}
          </button>
          {draftSaved || files.length ? (
            <button className="btn" type="button" disabled={pending} onClick={beginNewPublication}>
              開始新貼文
            </button>
          ) : null}
        </div>
      </form>

      {notice && (
        <p role={notice.error ? 'alert' : 'status'} className={styles.notice}>
          {notice.text}
        </p>
      )}

      {posts.length === 0 ? (
        <section className={styles.status}>
          <h2>尚無貼文</h2>
          <p>成為第一位在此群組發起討論的人。</p>
        </section>
      ) : (
        <div className={styles.list}>
          {posts.map((post) => (
            <article key={post.id} className={styles.group}>
              <div className={styles.meta}>
                <span>{kindLabels[post.kind]}</span>
                <span>{post.authorName || post.authorId}</span>
              </div>
              {editingId === post.id ? (
                <div className={styles.compose}>
                  <label className={styles.field}>
                    標題
                    <input
                      value={editTitle}
                      onChange={(event) => setEditTitle(event.target.value)}
                      maxLength={120}
                      disabled={pending}
                    />
                  </label>
                  <label className={styles.field}>
                    內容
                    <textarea
                      value={editBody}
                      onChange={(event) => setEditBody(event.target.value)}
                      maxLength={8000}
                      rows={4}
                      disabled={pending}
                    />
                  </label>
                  <div className={styles.actions}>
                    <button
                      className="btn primary"
                      type="button"
                      disabled={pending}
                      onClick={() => void saveEdit(post)}
                    >
                      儲存
                    </button>
                    <button className="btn" type="button" disabled={pending} onClick={() => setEditingId(null)}
                    >
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <h2>{post.title}</h2>
                  <p className={styles.description}>{post.body}</p>
                  {post.attachments?.map((path, index) => (
                    <PrivateAttachment key={path} path={path} ordinal={index + 1} />
                  ))}
                  {canEditPost(group.role, post.authorId, uid) && (
                    <div className={styles.actions}>
                      <button
                        className="btn"
                        type="button"
                        disabled={pending}
                        onClick={() => {
                          setEditingId(post.id);
                          setEditTitle(post.title);
                          setEditBody(post.body);
                          setConfirmDelete(null);
                        }}
                      >
                        編輯
                      </button>
                      {confirmDelete === post.id ? (
                        <div className={styles.confirm}>
                          <p>確定刪除「{post.title}」？</p>
                          <button
                            className="btn"
                            type="button"
                            disabled={pending}
                            onClick={() => void removePost(post)}
                          >
                            確認刪除
                          </button>
                          <button
                            className="btn"
                            type="button"
                            disabled={pending}
                            onClick={() => setConfirmDelete(null)}
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          className="btn"
                          type="button"
                          disabled={pending}
                          onClick={() => setConfirmDelete(post.id)}
                        >
                          刪除
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </article>
          ))}
        </div>
      )}

      {hasMore && (
        <div className={styles.actions}>
          <button
            className="btn"
            type="button"
            disabled={pending || loadingMore}
            onClick={() => void load('append')}
          >
            {loadingMore ? '載入中…' : '載入更早的貼文'}
          </button>
        </div>
      )}

      {group.role === 'owner' && (
        <p className={styles.availability}>擁有者需先完成交接，才能退出群組。</p>
      )}
    </div>
  );
}

export function GroupDiscussion({
  groupId,
  searchParams,
}: {
  groupId: string;
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string }>;
}) {
  const params = searchParams ? use(searchParams) : undefined;
  const { school, ready } = useBrowsingSchoolPageContext(params);
  const { user, loading } = useAuth();
  if (!ready) {
    return (
      <SiteShell title="群組討論">
        <SchoolScopePlaceholder />
      </SiteShell>
    );
  }
  return (
    <SiteShell
      schoolName={school.name}
      schoolCode={school.code}
      title="群組討論"
      subtitle="僅限目前 TronClass 帳號下、仍有效的群組成員讀寫。"
    >
      <nav className={styles.related} aria-label="相關頁面">
        <Link href={`/groups?schoolId=${encodeURIComponent(school.id)}`}>我的群組</Link>
        <Link href={`/clubs?schoolId=${encodeURIComponent(school.id)}`}>我的社團</Link>
      </nav>
      {loading ? (
        <p className={styles.status} role="status">
          正在確認帳號…
        </p>
      ) : !user ? (
        <SignInPrompt>
          <section className={styles.status}>
            <h2>登入 TronClass 後開啟討論</h2>
            <p>請先登入已開通的 TronClass 帳號。{ACCOUNT_TERMS.platformAccount}仍需另外取得學校與群組資格。</p>
            <Link
              className="btn primary"
              href={`/login?returnUrl=${encodeURIComponent(`/groups/${encodeURIComponent(groupId)}?schoolId=${school.id}`)}`}
            >
              登入 TronClass
            </Link>
          </section>
        </SignInPrompt>
      ) : (
        <DiscussionBoard
          key={JSON.stringify([user.uid, school.id, groupId])}
          uid={user.uid}
          schoolId={school.id}
          groupId={groupId}
          displayName={user.displayName}
        />
      )}
    </SiteShell>
  );
}
