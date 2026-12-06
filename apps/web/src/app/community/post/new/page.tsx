'use client';

/**
 * 校園社群 — 發文（Web）
 *
 * 對應 mobile/PostComposeScreen：標題、內文、看板、匿名 toggle、圖片附件、標籤。
 * 圖片走 lib/community/media.ts 上傳到 Firebase Storage 後寫入 mediaUrls。
 */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CommunityLoadError, useCommunityLoad } from '../../_components/useCommunityLoad';
import { CommunityAccess } from '../../_components/CommunityAccess';
import { useBoardCreationAccess } from '../../_components/useBoardCreationAccess';
import { BoardCreationStatus } from '../../_components/BoardCreationStatus';
import { PostImagePreview } from '../../_components/PostImagePreview';
import { Glyph } from '../../_components/Glyph';
import styles from '../../community.module.css';
import { SiteShell } from '@/components/SiteShell';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { useNotice } from '@/components/ui/Toast';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import {
  createCampusPost,
  listBoards,
  getBoardById,
  getOrCreateBoardAlias,
  CAMPUS_BOARD_TYPE_LABEL,
  type CampusBoard,
  type CampusBoardType,
} from '@/lib/community/firestore';
import { uploadCampusMedia } from '@/lib/community/media';

const MAX_MEDIA = 4;
const MAX_TITLE = 60;
const MAX_BODY = 1500;
const MAX_TAGS = 5;

type ComposeErrors = { title?: string; content?: string; submit?: string };

export default function PostComposePage() {
  const { schoolId, schoolName, ready } = useBrowsingSchoolPageContext();
  return (
    <SiteShell title="發文" schoolName={ready ? schoolName : undefined}>
      {ready ? (
        <CommunityAccess>
          <PostComposeInner key={schoolId} schoolId={schoolId} />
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
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [anonymous, setAnonymous] = useState(!fromCreatorProfile);
  const [tagsRaw, setTagsRaw] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [errors, setErrors] = useState<ComposeErrors>({});
  const notice = useNotice();
  const fieldId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addMediaRef = useRef<HTMLButtonElement | null>(null);
  const mediaFocusPending = useRef(false);
  const contentInputRef = useRef<HTMLTextAreaElement | null>(null);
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

  const selectedBoard = useMemo(() => boards.find((b) => b.id === boardId), [boards, boardId]);

  useEffect(() => {
    if (!fromCreatorProfile && selectedBoard?.defaultAnonymous != null) {
      setAnonymous(selectedBoard.defaultAnonymous);
    }
  }, [fromCreatorProfile, selectedBoard?.defaultAnonymous]);

  const onPickFiles = (list: FileList | null) => {
    if (!list) return;
    const incoming = Array.from(list).slice(0, MAX_MEDIA - files.length);
    if (incoming.length === 0) return;
    setFiles((prev) => [...prev, ...incoming]);
    setErrors((prev) => (prev.content ? { ...prev, content: undefined } : prev));
  };

  const removeFile = (idx: number) => {
    // The removed thumbnail takes its button with it; hand focus to the picker.
    mediaFocusPending.current = true;
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  useLayoutEffect(() => {
    if (!mediaFocusPending.current) return;
    mediaFocusPending.current = false;
    addMediaRef.current?.focus();
  }, [files.length]);

  const submit = useCallback(async () => {
    if (!user?.uid) {
      notice('請先登入');
      return;
    }
    const bid = boardId.trim();
    if (!bid || !selectedBoard) {
      boardPickerRef.current?.focus();
      return;
    }
    const missing: ComposeErrors = {};
    if (!title.trim()) missing.title = '請填寫標題。';
    if (!content.trim() && files.length === 0) {
      missing.content = '請輸入內文，或加入至少一張圖片。';
    }
    if (missing.title || missing.content) {
      setErrors(missing);
      (missing.title ? titleInputRef.current : contentInputRef.current)?.focus();
      return;
    }
    const tags = tagsRaw
      .split(/[,，、\s]+/)
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean)
      .slice(0, MAX_TAGS);

    setErrors({});
    setSending(true);
    try {
      let mediaUrls: string[] = [];
      if (files.length > 0) {
        const uploaded = await Promise.all(
          files.map((f) => uploadCampusMedia({ scope: 'posts', schoolId, uid: user.uid, file: f })),
        );
        mediaUrls = uploaded.map((u) => u.url);
      }

      let aliasSnap: string | undefined;
      if (anonymous) {
        try {
          aliasSnap = await getOrCreateBoardAlias(user.uid, schoolId, bid);
        } catch {
          aliasSnap = '匿名使用者';
        }
      }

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
      notice('已發布', 'success');
      router.push(`/community/post/${postId}?schoolId=${encodeURIComponent(schoolId)}`);
    } catch {
      setErrors({ submit: '這次未能發布，草稿仍保留在這裡，請稍後再試。' });
    } finally {
      setSending(false);
    }
  }, [
    user,
    schoolId,
    boardId,
    selectedBoard,
    title,
    content,
    anonymous,
    tagsRaw,
    files,
    router,
    notice,
  ]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    void submit();
  };

  // Enter adds a line in the body; Ctrl or ⌘ with Enter publishes.
  const onContentKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  if (authLoading) {
    return <div className={styles.plainState}>載入中…</div>;
  }
  if (!user) {
    return (
      <div className={styles.emptyState}>
        <p>請先登入後再發文。</p>
        <Link href="/login" className="btn primary">
          前往登入
        </Link>
      </div>
    );
  }

  if (boardsLoaded && boards.length === 0) {
    return (
      <section className={styles.status} aria-busy={boardsLoading}>
        <h2>目前沒有可發布的看板</h2>
        <BoardCreationStatus access={boardAccess} />
        <p>{boardAccess.status === 'allowed'
          ? '建立看板後，就能回到這裡發文。'
          : '看板由學校管理者建立，開放後就能發文。'}</p>
        <div className={styles.formActions}>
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

  const boardReady = !boardsLoading && !boardsError;
  const boardNote = selectedBoard
    ? `${CAMPUS_BOARD_TYPE_LABEL[(selectedBoard.type ?? 'topic') as CampusBoardType]}板${
        selectedBoard.defaultAnonymous ? ' · 預設匿名' : ''
      }`
    : undefined;

  return (
    <form className={`${styles.column} ${styles.compose}`} noValidate onSubmit={onSubmit}>
      <div className={styles.formField}>
        {boardReady ? (
          <Select
            ref={boardPickerRef}
            id="post-board"
            label="發布看板"
            value={boardId}
            disabled={!!routeBoardId}
            onChange={(event) => setBoardId(event.target.value)}
            placeholder="選擇看板"
            options={boards.map((board) => ({ value: board.id, label: board.name }))}
            hint={boardNote}
          />
        ) : (
          <>
            <p className={styles.fieldLabel}>發布看板</p>
            {boardsError ? (
              <CommunityLoadError message={boardsError} retry={refreshBoards} />
            ) : (
              <p className={styles.fieldNote} role="status">
                正在讀取看板…
              </p>
            )}
          </>
        )}
        {boardReady && routeBoardId && !selectedBoard && (
          <p className={styles.fieldError} role="alert">
            這個看板已不存在或無法使用。<Link href={boardsHref}>選擇其他看板</Link>
          </p>
        )}
      </div>

      <div className={styles.formField}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(e) => setAnonymous(e.target.checked)}
          />
          匿名貼文
        </label>
        {fromCreatorProfile && (
          <p className={styles.fieldNote}>
            {anonymous
              ? '匿名貼文不會出現在個人作品中。'
              : '這篇將以你的帳號署名發表，並顯示在你的個人作品中。'}
          </p>
        )}
      </div>

      <div className={styles.formField}>
        <Input
          ref={titleInputRef}
          label="標題"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value.slice(0, MAX_TITLE));
            if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
          }}
          placeholder="一句話描述你的貼文"
          autoComplete="off"
          enterKeyHint="next"
          error={errors.title}
          hint={`${title.length} / ${MAX_TITLE}`}
        />
      </div>

      <div className={styles.formField}>
        <Textarea
          ref={contentInputRef}
          label="內文"
          value={content}
          onChange={(e) => {
            setContent(e.target.value.slice(0, MAX_BODY));
            if (errors.content) setErrors((prev) => ({ ...prev, content: undefined }));
          }}
          onKeyDown={onContentKeyDown}
          rows={8}
          placeholder="想分享什麼？"
          error={errors.content}
          hint={`${content.length} / ${MAX_BODY}`}
        />
      </div>

      <div className={styles.formField} role="group" aria-labelledby={`${fieldId}-media`}>
        <p className={styles.fieldLabel} id={`${fieldId}-media`}>
          圖片<span className={styles.fieldAside}>最多 {MAX_MEDIA} 張</span>
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            onPickFiles(e.target.files);
            // Let the same file be picked again after it is removed.
            e.target.value = '';
          }}
        />
        <ul className={styles.mediaPicker}>
          {files.map((file, i) => (
            <li key={`${file.name}:${file.lastModified}:${i}`} className={styles.mediaThumb}>
              <PostImagePreview file={file} />
              <button
                type="button"
                className={styles.mediaRemove}
                onClick={() => removeFile(i)}
                aria-label={`移除第 ${i + 1} 張圖片`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                  <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </button>
            </li>
          ))}
          {files.length < MAX_MEDIA && (
            <li>
              <button
                ref={addMediaRef}
                type="button"
                className={styles.mediaAdd}
                onClick={() => fileInputRef.current?.click()}
              >
                <Glyph name="image" size={22} />
                <span>加入圖片</span>
              </button>
            </li>
          )}
        </ul>
      </div>

      <div className={styles.formField}>
        <Input
          label="標籤"
          value={tagsRaw}
          onChange={(e) => setTagsRaw(e.target.value)}
          placeholder="例：分享, 學期心得, 程設"
          autoComplete="off"
          hint={`以逗號分隔，最多 ${MAX_TAGS} 個。`}
        />
      </div>

      {errors.submit && (
        <p className={styles.formError} role="alert">
          {errors.submit}
        </p>
      )}
      <div className={styles.formActions}>
        <button
          type="submit"
          className="btn primary"
          disabled={sending || boardsLoading || !!boardsError || !selectedBoard}
        >
          {sending ? '發布中…' : '發布'}
        </button>
        <Link href={communityHref} className="btn">
          取消
        </Link>
      </div>
      {boardReady && !selectedBoard && !routeBoardId && (
        <p className={styles.fieldNote}>選擇看板後才能發布。</p>
      )}
    </form>
  );
}
