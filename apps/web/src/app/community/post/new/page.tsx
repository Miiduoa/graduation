'use client';

/**
 * 校園社群 — 發文（Web）
 *
 * 對應 mobile/PostComposeScreen：標題、內文、看板、匿名 toggle、圖片附件、標籤。
 * 圖片走 lib/community/media.ts 上傳到 Firebase Storage 後寫入 mediaUrls。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CommunityLoadError, useCommunityLoad } from '../../_components/useCommunityLoad';
import { CommunityAccess } from '../../_components/CommunityAccess';
import { useBoardCreationAccess } from '../../_components/useBoardCreationAccess';
import { BoardCreationStatus } from '../../_components/BoardCreationStatus';
import { PostImagePreview } from '../../_components/PostImagePreview';
import { SiteShell } from '@/components/SiteShell';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import {
  createCampusPost,
  listBoards,
  getBoardById,
  getOrCreateBoardAlias,
  fetchSchoolDirectoryProfiles,
  CAMPUS_BOARD_TYPE_LABEL,
  type CampusBoard,
  type CampusBoardType,
} from '@/lib/community/firestore';
import { Modal } from '@/components/ui/Modal';
import { keepPostDraft, postDraftScope, readPostDraft, removePostDraft, type CampusPostDraft } from '@campus/shared/src/campusPostDraft';
import { uploadCampusMedia } from '@/lib/community/media';

const MAX_MEDIA = 4;
const MAX_TITLE = 60;
const MAX_BODY = 1500;
const MAX_TAGS = 5;

export default function PostComposePage() {
  const { schoolId, schoolName, ready } = useBrowsingSchoolPageContext();
  const { user } = useAuth();
  const search = useSearchParams();
  const editorKey = JSON.stringify([user?.uid, schoolId, search?.get('boardId'), search?.get('source')]);
  return (
    <SiteShell title="發文" schoolName={ready ? schoolName : undefined}>
      {ready ? (
        <CommunityAccess>
          <PostComposeInner key={editorKey} schoolId={schoolId} />
        </CommunityAccess>
      ) : (
        <SchoolScopePlaceholder />
      )}
    </SiteShell>
  );
}

function PostComposeInner({ schoolId }: { schoolId: string }) {
  const router = useRouter();
  const boardAccess = useBoardCreationAccess(schoolId);
  const communityHref = `/community?schoolId=${encodeURIComponent(schoolId)}`;
  const boardsHref = `${communityHref}&tab=boards`;
  const { user, loading: authLoading } = useAuth();
  const searchParams = useSearchParams();
  const routeBoardId = searchParams?.get('boardId') ?? '';
  const fromCreatorProfile = searchParams?.get('source') === 'profile';

  const [boards, setBoards] = useState<CampusBoard[]>([]);
  const [boardsLoaded, setBoardsLoaded] = useState(false);
  const [boardId, setBoardId] = useState(routeBoardId);
  const selectedBoard = useMemo(() => boards.find((b) => b.id === boardId), [boards, boardId]);
  const signedOnly = selectedBoard?.requiresSignedPosts === true;
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [byline, setByline] = useState({ boardId: routeBoardId, anonymous: !fromCreatorProfile, explicit: false });
  const anonymous = byline.explicit && byline.boardId === boardId
    ? byline.anonymous
    : (!fromCreatorProfile && !signedOnly ? selectedBoard?.defaultAnonymous : undefined) ?? byline.anonymous;
  const [bylineEdited, setBylineEdited] = useState(false);
  const [tagsRaw, setTagsRaw] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [postHref, setPostHref] = useState('');
  const scope = postDraftScope(user?.uid ?? '', schoolId, fromCreatorProfile);
  const [draftLookup, setDraftLookup] = useState<{ boardId: string; draft: CampusPostDraft } | null>(null);
  const availableDraft = draftLookup?.boardId === boardId ? draftLookup.draft : null;
  const [restored, setRestored] = useState<CampusPostDraft | null>(null);
  const current = useRef(false);
  const locked = useRef(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const dirty = Boolean(title || content || tagsRaw || bylineEdited || files.length || restored);
  useLayoutEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);
  useEffect(() => {
    let live = true;
    if (user?.uid && !authLoading && boardsLoaded) {
      void (async () => {
        const draft = await readPostDraft(window.localStorage, scope, boardId || undefined);
        if (!live) return;
        if (!draft) {
          setDraftLookup(null);
          return;
        }
        if (draft.boardId && !boards.some(board => board.id === draft.boardId)) {
          const visible = await getBoardById(schoolId, draft.boardId);
          if (!live) return;
          if (visible?.id !== draft.boardId) {
            setDraftLookup(null);
            return;
          }
          setBoards(previous => previous.some(board => board.id === visible.id) ? previous : [...previous, visible]);
        }
        setDraftLookup({ boardId, draft });
      })().catch(() => { if (live) setDraftLookup(null); });
    }
    return () => { live = false; };
  }, [scope, schoolId, user?.uid, authLoading, boardId, boards, boardsLoaded]);
  useEffect(() => {
    if (postHref || (!dirty && !sending)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, sending, postHref]);

  function resumeDraft(draft: CampusPostDraft) {
    setRestored(draft);
    setBoardId(draft.boardId);
    setTitle(draft.title);
    setContent(draft.content);
    setTagsRaw(draft.tagsRaw);
    setByline({ boardId: draft.boardId, anonymous: draft.anonymous, explicit: true });
  }

  async function leave(keep: boolean) {
    if (!user || !current.current || locked.current) return;
    locked.current = true;
    try {
      if (keep) await keepPostDraft(window.localStorage, scope, { boardId, title, content, tagsRaw, anonymous });
      else await removePostDraft(window.localStorage, scope, restored);
      if (!current.current) return;
      // Leaving the composer replaces it, so Back does not reopen the cancelled draft.
      router.replace(communityHref);
    } catch {
      if (current.current) setLeaveError('無法更新這台裝置的草稿，內容仍在編輯器中。');
    } finally {
      locked.current = false;
    }
  }

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const emptyRetryRef = useRef<HTMLButtonElement | null>(null);
  const emptyRetryFlight = useRef(false);
  const focusRestoredForm = useRef(false);
  const boardPickerRef = useRef<HTMLSelectElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const loadBoards = useCallback(async () => {
    const rows = await listBoards(schoolId, 80);
    if (routeBoardId && !rows.some((board) => board.id === routeBoardId)) {
      const selected = await getBoardById(schoolId, routeBoardId);
      if (selected) rows.push(selected);
    }
    if (rows.length > 0 && emptyRetryRef.current === document.activeElement) {
      focusRestoredForm.current = true;
    }
    setBoards(rows);
    setBoardsLoaded(true);
  }, [schoolId, routeBoardId]);
  const {
    loading: boardsLoading,
    error: boardsError,
    refresh: refreshBoards,
  } = useCommunityLoad(loadBoards, '暫時無法讀取看板，請確認連線後重試。');

  useLayoutEffect(() => {
    if (!focusRestoredForm.current || boardsLoading || boardsError || boards.length === 0) return;
    focusRestoredForm.current = false;
    if (document.activeElement !== document.body) return;
    const picker = boardPickerRef.current;
    if (picker && !picker.disabled) picker.focus();
    else titleInputRef.current?.focus();
  }, [boards.length, boardsLoading, boardsError]);

  async function retryEmptyBoards() {
    if (emptyRetryFlight.current || boardsLoading) return;
    emptyRetryFlight.current = true;
    try {
      await refreshBoards();
    } finally {
      emptyRetryFlight.current = false;
    }
  }

  const [publicByline, setPublicByline] = useState('');
  useEffect(() => {
    if (!signedOnly || !user?.uid) return;
    const uid = user.uid;
    let live = true;
    void fetchSchoolDirectoryProfiles(schoolId, [uid]).then((profiles) => {
      if (live) setPublicByline(profiles.find(profile => profile.uid === uid)?.displayName?.trim() || uid.slice(0, 8));
    }).catch(() => { if (live) setPublicByline(uid.slice(0, 8)); });
    return () => { live = false; };
  }, [signedOnly, schoolId, user?.uid]);

  const onPickFiles = (list: FileList | null) => {
    if (!list) return;
    const incoming = Array.from(list).slice(0, MAX_MEDIA - files.length);
    setFiles((prev) => [...prev, ...incoming]);
  };

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const submit = useCallback(async () => {
    if (!user?.uid) {
      alert('請先登入');
      return;
    }
    const bid = boardId.trim();
    if (!bid || !selectedBoard) {
      alert('請先選擇要發布的看板。');
      return;
    }
    if (signedOnly && anonymous) {
      setByline({ boardId, anonymous: false, explicit: true });
      setBylineEdited(true);
      return;
    }
    if (!title.trim()) {
      alert('請填標題');
      return;
    }
    if (!content.trim() && files.length === 0) {
      alert('請輸入內文或加入至少一張圖');
      return;
    }
    const tags = tagsRaw
      .split(/[,，、\s]+/)
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean)
      .slice(0, MAX_TAGS);

    if (locked.current || !current.current) return;
    locked.current = true;
    setSending(true);
    try {
      let mediaUrls: string[] = [];
      if (files.length > 0) {
        const uploaded = await Promise.all(
          files.map((f) => uploadCampusMedia({ scope: 'posts', schoolId, uid: user.uid, file: f })),
        );
        mediaUrls = uploaded.map((u) => u.url);
      }

      if (!current.current) return;
      let aliasSnap: string | undefined;
      if (anonymous) {
        try {
          aliasSnap = await getOrCreateBoardAlias(user.uid, schoolId, bid);
        } catch {
          aliasSnap = '匿名使用者';
        }
      }

      if (!current.current) return;
      const postId = await createCampusPost({
        schoolId,
        boardId: bid,
        title: title.trim(),
        content: content.trim(),
        anonymous,
        tags,
        mediaUrls,
        ...(anonymous ? { aliasSnapshot: aliasSnap } : { authorUid: user.uid }),
      });
      // A confirmed publication stays successful even if local cleanup is denied.
      try {
        await removePostDraft(window.localStorage, scope, restored);
      } catch {
        // Storage can become unavailable after the server has accepted the post.
      }
      if (!current.current) return;
      const publishedHref = `/community/post/${encodeURIComponent(postId)}?schoolId=${encodeURIComponent(schoolId)}`;
      setPostHref(publishedHref);
      alert('已發佈');
      try {
        router.push(publishedHref);
      } catch {
        // The receipt contains a working link even if client-side navigation fails.
      }
    } catch (error) {
      locked.current = false;
      if (!current.current) return;
      if (anonymous && (error as { code?: string })?.code?.endsWith('permission-denied')) {
        const latest = await getBoardById(schoolId, bid).catch(() => null);
        if (!current.current) return;
        if (latest?.requiresSignedPosts === true) {
          setBoards(previous => previous.map(board => board.id === bid ? latest : board));
          setSending(false);
          return;
        }
      }
      alert('這次未能發佈，請稍後再試。');
      setSending(false);
    }
  }, [user, schoolId, boardId, selectedBoard, signedOnly, title, content, anonymous, tagsRaw, files, router, scope, restored]);

  if (authLoading) {
    return (
      <div className="card" style={{ padding: 24 }}>
        載入中…
      </div>
    );
  }
  if (!user) {
    return (
      <SignInPrompt>
        <div className="card" style={{ padding: 32, textAlign: 'center' }}>
          <p style={{ color: 'var(--muted)' }}>請先登入後再發文</p>
          <Link href="/login" className="btn primary">
            前往登入
          </Link>
        </div>
      </SignInPrompt>
    );
  }

  if (postHref) {
    return (
      <section className="card" style={{ padding: 18, maxWidth: 720 }}>
        <h2>貼文已發布</h2>
        <Link className="btn primary" href={postHref}>查看貼文</Link>
      </section>
    );
  }

  if (boardsLoaded && boards.length === 0) {
    return (
      <section className="card" style={{ padding: 18, maxWidth: 720 }} aria-busy={boardsLoading}>
        <h2>目前沒有可發布的看板</h2>
        <BoardCreationStatus access={boardAccess} />
        <p>{boardAccess.status === 'allowed'
          ? '建立看板後，就能回到這裡發文。'
          : '看板由學校管理者建立，開放後就能發文。'}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {boardAccess.status === 'allowed' ? (
            <Link className="btn primary" href={boardsHref}>前往建立看板</Link>
          ) : (
            <Link className="btn primary" href={communityHref}>回校園交流</Link>
          )}
          <button
            ref={emptyRetryRef}
            type="button"
            className="btn"
            aria-disabled={boardsLoading}
            onClick={() => void retryEmptyBoards()}
          >重新讀取看板</button>
        </div>
        {boardsLoading ? <p role="status">正在重新讀取看板…</p> : null}
        {boardsError ? <p role="alert">{boardsError}</p> : null}
      </section>
    );
  }

  return (
    <div className="card" style={{ padding: 18, maxWidth: 720 }}>
      {signedOnly && <h2>此看板使用署名發表</h2>}
      {availableDraft && !dirty && (!boardId || availableDraft.boardId === boardId) && (
        <button type="button" className="btn" onClick={() => resumeDraft(availableDraft)}>
          繼續上次草稿{availableDraft.title && ' · ' + availableDraft.title}
        </button>
      )}
      <Modal isOpen={confirmLeave} size="sm" title="保留這篇貼文草稿" onClose={() => setConfirmLeave(false)}>
        <dl><dt>標題</dt><dd>{title || '未填寫'}</dd></dl>
        {files.length > 0 && <p>若保留草稿，下次編輯時請重新選取圖片。</p>}
        {leaveError && <p role="alert">{leaveError}</p>}
        <div style={{ display: 'grid', gap: 8 }}>
          <button type="button" className="btn primary" onClick={() => setConfirmLeave(false)}>繼續編輯</button>
          <button type="button" className="btn" onClick={() => void leave(true)}>離開並保留草稿</button>
          <button type="button" className="btn" onClick={() => void leave(false)}>放棄草稿</button>
        </div>
      </Modal>
      <label htmlFor="post-board" style={{ display: 'block', marginBottom: 8, fontWeight: 700 }}>
        發布看板
      </label>
      {boardsError ? (
        <CommunityLoadError message={boardsError} retry={refreshBoards} />
      ) : boardsLoading ? (
        <p role="status">正在讀取看板…</p>
      ) : (
        <select
          ref={boardPickerRef}
          id="post-board"
          className="input"
          value={boardId}
          disabled={!!routeBoardId || sending}
          onChange={(event) => {
            const nextId = event.target.value;
            setByline({ boardId: nextId, anonymous, explicit: false });
            setBoardId(nextId);
          }}
          style={{ width: '100%' }}
        >
          <option value="">選擇看板</option>
          {boards.map((board) => (
            <option key={board.id} value={board.id}>
              {board.name}
            </option>
          ))}
        </select>
      )}
      {!boardsLoading && !boardsError && routeBoardId && !selectedBoard && (
        <p role="alert">
          這個看板已不存在或無法使用。<Link href={boardsHref}>選擇其他看板</Link>
        </p>
      )}
      {selectedBoard && (
        <div
          style={{
            marginTop: 6,
            display: 'inline-block',
            padding: '4px 10px',
            background: 'var(--accent-soft)',
            borderRadius: 6,
            color: 'var(--brand)',
            fontSize: 11,
            fontWeight: 700,
          }}
        >
          {CAMPUS_BOARD_TYPE_LABEL[(selectedBoard.type ?? 'topic') as CampusBoardType]}板
          {!signedOnly && selectedBoard.defaultAnonymous ? ' · 預設匿名' : ''}
        </div>
      )}

      <label
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 13,
          fontWeight: 700,
          marginTop: 16,
          cursor: 'pointer',
        }}
      >
        <input
          type="checkbox"
          checked={!signedOnly && anonymous}
          disabled={signedOnly || sending}
          onChange={(e) => { setBylineEdited(true); setByline({ boardId, anonymous: e.target.checked, explicit: true }); }}
        />
        匿名貼文
      </label>
      {signedOnly && <p role="status">發表署名：{publicByline || '正在讀取校園署名…'}</p>}
      {fromCreatorProfile && !signedOnly && (
        <p style={{ marginTop: 5, marginBottom: 0, fontSize: 13, color: 'var(--muted)', lineHeight: 1.5 }}>
          {anonymous
            ? '匿名貼文不會出現在個人作品中。'
            : '這篇將以你的帳號署名發表，並顯示在你的個人作品中。'}
        </p>
      )}

      <Label htmlFor="post-title">標題</Label>
      <input
        ref={titleInputRef}
        id="post-title"
        className="input"
        disabled={sending}
        value={title}
        onChange={(e) => setTitle(e.target.value.slice(0, MAX_TITLE))}
        placeholder="一句話描述你的貼文"
        style={{ width: '100%' }}
      />
      <Counter current={title.length} max={MAX_TITLE} />

      <Label htmlFor="post-content">內文</Label>
      <textarea
        id="post-content"
        className="input"
        disabled={sending}
        value={content}
        onChange={(e) => setContent(e.target.value.slice(0, MAX_BODY))}
        rows={8}
        placeholder="想分享什麼？"
        style={{
          width: '100%',
          boxSizing: 'border-box',
          resize: 'vertical',
          fontFamily: 'inherit',
        }}
      />
      <Counter current={content.length} max={MAX_BODY} />

      <Label htmlFor="post-files">圖片（最多 {MAX_MEDIA} 張）</Label>
      <input
        ref={fileInputRef}
        id="post-files"
        type="file"
        disabled={sending}
        accept="image/*"
        multiple
        hidden
        onChange={(e) => onPickFiles(e.target.files)}
      />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {files.map((file, i) => (
          <div
            key={`${file.name}:${file.lastModified}:${i}`}
            style={{
              width: 84,
              height: 84,
              position: 'relative',
              borderRadius: 8,
              overflow: 'hidden',
              background: 'var(--panel2)',
            }}
          >
            <PostImagePreview file={file} />
            <button
              type="button"
              disabled={sending}
              onClick={() => removeFile(i)}
              aria-label="移除圖片"
              style={{
                position: 'absolute',
                top: 4,
                right: 4,
                width: 22,
                height: 22,
                borderRadius: 11,
                border: 'none',
                background: 'rgba(0,0,0,0.6)',
                color: '#fff',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              ×
            </button>
          </div>
        ))}
        {files.length < MAX_MEDIA && (
          <button
            type="button"
            disabled={sending}
            onClick={() => fileInputRef.current?.click()}
            style={{
              width: 84,
              height: 84,
              border: '1px dashed var(--border)',
              borderRadius: 8,
              background: 'transparent',
              color: 'var(--muted)',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            <span style={{ fontSize: 22 }}>🖼</span>
            <span>+ 圖片</span>
          </button>
        )}
      </div>

      <Label htmlFor="post-tags">標籤（逗號分隔，最多 {MAX_TAGS} 個）</Label>
      <input
        className="input"
        disabled={sending}
        id="post-tags"
        value={tagsRaw}
        onChange={(e) => setTagsRaw(e.target.value)}
        placeholder="例：分享, 學期心得, 程設"
        style={{ width: '100%' }}
      />

      <div style={{ marginTop: 20, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="btn" disabled={sending} onClick={() => {
          if (locked.current) return;
          if (dirty) { setLeaveError(''); setConfirmLeave(true); }
          else router.replace(communityHref);
        }}>取消</button>
        <button
          type="button"
          className="btn primary"
          disabled={sending || boardsLoading || !!boardsError || !selectedBoard}
          onClick={submit}
        >
          {sending ? '發佈中…' : signedOnly && anonymous ? '改為署名發表' : '發布'}
        </button>
      </div>
    </div>
  );
}

function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor: string }) {
  return (
    <label
      htmlFor={htmlFor}
      style={{ display: 'block', fontSize: 13, fontWeight: 700, marginTop: 14, marginBottom: 6 }}
    >
      {children}
    </label>
  );
}

function Counter({ current, max }: { current: number; max: number }) {
  return (
    <div style={{ textAlign: 'right', fontSize: 10, color: 'var(--muted)', marginTop: 4 }}>
      {current} / {max}
    </div>
  );
}
