'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import {
  createGroupDiscussionPost,
  createPublicationIntentId,
  loadGroupDiscussionPage,
  type DiscussionPage,
  type GroupDiscussionPost,
} from '@/app/groups/groupDiscussionService';
import {
  discussionTime,
  readCoursePublication,
  readCourseThread,
  replyToCourseThread,
  watchCourseDiscussion,
} from '@/lib/courseDiscussion';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import styles from './discussion.module.css';

type Scope = { uid: string; schoolId: string; courseId: string };
type Draft = { title: string; body: string; postId: string };
type Thread = Awaited<ReturnType<typeof readCourseThread>>;
type Access = Parameters<Parameters<typeof watchCourseDiscussion>[1]>[0];
type View = 'list' | 'edit' | 'confirm' | 'success' | 'uncertain' | 'thread';
const blank: Draft = { title: '', body: '', postId: '' };

function readDraft(key: string): Draft {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      saved &&
      typeof saved.title === 'string' &&
      typeof saved.body === 'string' &&
      typeof saved.postId === 'string' &&
      !saved.postId.includes('/') &&
      saved.postId.length <= 160
    )
      return saved;
  } catch {
    /* The tab may block storage or hold an older draft. */
  }
  return blank;
}

function storeDraft(key: string, draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function CourseDiscussion({ scope, back }: { scope: Scope; back: string }) {
  const [access, setAccess] = useState<Access>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    try {
      return watchCourseDiscussion(scope, setAccess);
    } catch {
      let current = true;
      queueMicrotask(() => {
        if (current) setAccess({ status: 'error' });
      });
      return () => {
        current = false;
      };
    }
  }, [scope, attempt]);
  return (
    <section className={styles.panel}>
      <Link href={back}>返回課程</Link>
      {access.status === 'ready' ? (
        <DiscussionContent scope={scope} name={access.name} />
      ) : access.status === 'loading' ? (
        <p role="status">正在確認課程權限…</p>
      ) : (
        <>
          <h2>{access.status === 'denied' ? '無法開啟這門課的討論' : '討論資料讀取失敗'}</h2>
          <Button
            onClick={() => {
              setAccess({ status: 'loading' });
              setAttempt((n) => n + 1);
            }}
          >
            重新讀取
          </Button>
        </>
      )}
    </section>
  );
}

function DiscussionContent({ scope, name }: { scope: Scope; name: string }) {
  const { uid, schoolId, courseId } = scope;
  const key = `nuni:course-discussion:${JSON.stringify([uid, schoolId, courseId])}`;
  const [draft, setDraft] = useState(() => readDraft(key));
  const [view, setView] = useState<View>(() => (draft.postId ? 'uncertain' : 'list'));
  const [posts, setPosts] = useState<GroupDiscussionPost[]>([]);
  const [page, setPage] = useState<Pick<DiscussionPage, 'cursor' | 'hasMore'> | null>(null);
  const [selected, setSelected] = useState<GroupDiscussionPost | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [reply, setReply] = useState('');
  const [replyIntent, setReplyIntent] = useState<{ id: string; body: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [retryPublication, setRetryPublication] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(false);
  const current = useCallback(() => mounted.current, []);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const start = useCallback(() => {
    if (!mounted.current || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    return true;
  }, []);
  const end = useCallback(() => {
    pending.current = false;
    if (mounted.current) setBusy(false);
  }, []);

  const load = useCallback(
    async (cursor: DiscussionPage['cursor'] = null) => {
      if (!start()) return;
      try {
        const { group, page: result } = await loadGroupDiscussionPage(
          uid,
          schoolId,
          courseId,
          current,
          cursor,
        );
        if (!current()) return;
        if (group.type !== 'course') throw new Error('課程已變更');
        const rows = result.posts.filter((p) => !p.schoolId || p.schoolId === schoolId);
        setPosts((previous) =>
          cursor ? [...new Map([...previous, ...rows].map((p) => [p.id, p])).values()] : rows,
        );
        setPage(result);
      } catch (failure) {
        if (current()) {
          const denied =
            typeof failure === 'object' &&
            failure !== null &&
            'code' in failure &&
            ['permission-denied', 'unauthenticated'].includes(String(failure.code));
          if (!cursor || denied) {
            setPosts([]);
            setPage(null);
          }
          setError(cursor && !denied ? '無法載入更早討論，請重試。' : '討論資料讀取失敗');
        }
      } finally {
        end();
      }
    },
    [uid, schoolId, courseId, current, start, end],
  );
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  function edit(value: Draft) {
    setDraft(value);
    setInvalid(false);
    if (!storeDraft(key, value)) setError('無法儲存草稿，請先複製內容。');
  }
  async function publish() {
    if (!start()) return;
    try {
      const intent = {
        title: draft.title.trim(),
        body: draft.body.trim(),
        postId: draft.postId || createPublicationIntentId(),
      };
      if (!storeDraft(key, intent)) {
        setError('無法儲存發布紀錄，請先複製內容後重試。');
        return;
      }
      setDraft(intent);
      const saved = await createGroupDiscussionPost(
        uid,
        schoolId,
        courseId,
        { ...intent, kind: 'question', courseDiscussion: true },
        current,
      );
      if (!current()) return;
      setSelected(saved);
      setPosts((previous) => [saved, ...previous.filter((p) => p.id !== saved.id)]);
      setDraft(blank);
      storeDraft(key, null);
      setView('success');
    } catch {
      if (current()) {
        setView('uncertain');
        setRetryPublication(false);
      }
    } finally {
      end();
    }
  }
  async function checkPublication() {
    if (!start()) return;
    setRetryPublication(false);
    try {
      const match = await readCoursePublication(scope, draft, current);
      if (!current()) return;
      if (match) {
        setSelected(match);
        setView('success');
        setDraft(blank);
        storeDraft(key, null);
      } else {
        setRetryPublication(true);
        setError('尚未找到這次討論，可重試原發布。');
      }
    } catch {
      if (current()) setError('無法核對這次發布，請重新更新討論列表。');
    } finally {
      end();
    }
  }
  async function openThread(post: GroupDiscussionPost) {
    if (!start()) return;
    setSelected(post);
    setView('thread');
    setThread(null);
    setReply('');
    setReplyIntent(null);
    try {
      const result = await readCourseThread(scope, post, current);
      if (current()) setThread(result);
    } catch {
      if (current()) setError('討論資料讀取失敗');
    } finally {
      end();
    }
  }
  async function sendReply() {
    if (!selected || !thread || thread.locked || thread.legacy || !reply.trim() || !start()) return;
    try {
      const intent = replyIntent ?? { id: createPublicationIntentId(), body: reply.trim() };
      setReplyIntent(intent);
      await replyToCourseThread(scope, selected.id, intent.id, intent.body, current);
      if (!current()) return;
      setReplyIntent(null);
      setReply('');
      try {
        const result = await readCourseThread(scope, selected, current);
        if (current()) setThread(result);
      } catch {
        if (current()) {
          setThread(null);
          setError('回覆已送出，請重新讀取討論。');
        }
      }
    } catch {
      if (current()) setError('回覆結果尚未確認，請重試原回覆或重新讀取。');
    } finally {
      end();
    }
  }
  const list = () => {
    setView('list');
    setError('');
    setSelected(null);
    setThread(null);
    void load();
  };
  const time = (value: unknown) => {
    const t = discussionTime(value);
    return t && Number.isFinite(t)
      ? formatTaipeiDateTime(new Date(t).toISOString(), { seconds: false })
      : null;
  };
  const status = error && <p role="alert">{error}</p>;
  if (view === 'list')
    return (
      <>
        <h2>
          {!busy && !page && error
            ? '討論資料讀取失敗'
            : page && !posts.length
              ? '目前沒有討論串'
              : '課程討論'}
        </h2>
        <div className={styles.actions}>
          {page && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                setView(draft.postId ? 'uncertain' : 'edit');
                setInvalid(false);
                setError('');
              }}
            >
              {draft.title || draft.body ? '繼續草稿' : '發起新討論'}
            </Button>
          )}
          <Button disabled={busy} onClick={() => void load()}>
            {error && !page ? '重新讀取' : !posts.length ? '更新列表' : '重新整理'}
          </Button>
        </div>
        {status}
        {busy && <p role="status">正在讀取討論…</p>}
        {posts.length > 0 && (
          <ul>
            {posts.map((p) => (
              <li key={p.id}>
                <Button disabled={busy} onClick={() => void openThread(p)}>
                  {p.title}
                  {p.locked ? ' · 已鎖定' : ''}
                </Button>
                {time(p.createdAt) && <small>{time(p.createdAt)}</small>}
              </li>
            ))}
          </ul>
        )}
        {page?.hasMore && page.cursor && (
          <Button disabled={busy} onClick={() => void load(page.cursor)}>
            載入更早討論
          </Button>
        )}
      </>
    );
  if (view === 'edit')
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.title.trim() || draft.title.trim().length > 60) {
            setInvalid(true);
            return;
          }
          setError('');
          setView('confirm');
        }}
      >
        <h2>{invalid ? '請填入討論標題' : '發起課程討論'}</h2>
        <Input
          label="標題"
          aria-required="true"
          value={draft.title}
          maxLength={60}
          onChange={(e) => edit({ ...draft, title: e.target.value })}
          error={invalid ? '請輸入標題，最多 60 字。' : undefined}
        />
        <Textarea
          label="補充內容"
          value={draft.body}
          maxLength={8000}
          onChange={(e) => edit({ ...draft, body: e.target.value })}
        />
        {status}
        <div className={styles.actions}>
          <Button type="submit" variant="primary">
            核對討論
          </Button>
          <Button type="button" onClick={list}>
            返回討論列表
          </Button>
        </div>
      </form>
    );
  if (view === 'confirm')
    return (
      <>
        <h2>確認發布討論</h2>
        <dl>
          <dt>課程</dt>
          <dd>{name}</dd>
          <dt>標題</dt>
          <dd>{draft.title.trim()}</dd>
          <dt>內容</dt>
          <dd>{draft.body.trim() || '未填寫'}</dd>
        </dl>
        {status}
        <div className={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void publish()}>
            發布討論
          </Button>
          <Button disabled={busy} onClick={() => setView('edit')}>
            繼續編輯
          </Button>
        </div>
      </>
    );
  if (view === 'uncertain')
    return (
      <>
        <h2>討論結果尚未確認</h2>
        <p>{draft.title}</p>
        <p role="status">請先更新討論列表，核對是否已發布。</p>
        {status}
        <div className={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void checkPublication()}>
            更新討論列表
          </Button>
          {retryPublication && (
            <Button disabled={busy} onClick={() => void publish()}>
              重試原發布
            </Button>
          )}
          <Button disabled={busy} onClick={list}>
            保留草稿
          </Button>
        </div>
      </>
    );
  if (view === 'success' && selected)
    return (
      <>
        <h2>討論已出現在課程</h2>
        <dl>
          <dt>標題</dt>
          <dd>{selected.title}</dd>
          <dt>課程</dt>
          <dd>{name}</dd>
        </dl>
        <div className={styles.actions}>
          <Button variant="primary" disabled={busy} onClick={() => void openThread(selected)}>
            查看討論
          </Button>
          <Button disabled={busy} onClick={list}>
            返回討論列表
          </Button>
        </div>
      </>
    );
  return (
    <>
      <h2>{thread?.title ?? selected?.title}</h2>
      {busy && <p role="status">正在更新討論…</p>}
      {status}
      {selected && error && (
        <Button disabled={busy} onClick={() => void openThread(selected)}>
          重新讀取
        </Button>
      )}
      {thread && (
        <>
          {thread.locked && <p>討論狀態 · 已鎖定</p>}
          {thread.body && <p className={styles.body}>{thread.body}</p>}
          <h3>討論回覆</h3>
          {thread.replies.length ? (
            <ul>
              {thread.replies.map((r) => (
                <li key={r.id}>
                  <strong>{r.author}</strong>
                  {time(r.time) && <small>{time(r.time)}</small>}
                  <p className={styles.body}>{r.body}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p>目前沒有回覆</p>
          )}
          {!thread.locked && !thread.legacy && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendReply();
              }}
            >
              <Textarea
                label="回覆內容"
                value={reply}
                disabled={busy || !!replyIntent}
                maxLength={5000}
                onChange={(e) => setReply(e.target.value)}
              />
              <Button type="submit" variant="primary" disabled={busy || !reply.trim()}>
                {replyIntent ? '重試原回覆' : '送出回覆'}
              </Button>
            </form>
          )}
        </>
      )}
      <Button disabled={busy} onClick={list}>
        返回討論列表
      </Button>
    </>
  );
}
