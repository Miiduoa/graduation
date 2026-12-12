'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import {
  CourseNoteConflictError,
  courseNotesShareText,
  createCourseNoteId,
  deleteCourseNote,
  listCourseNotes,
  saveCourseNote,
  subscribeCourseNotes,
  type CourseNote,
  type CourseNotesScope,
} from '@/lib/courseNotes';
import styles from './CourseNotes.module.css';

type Props = { scope: CourseNotesScope; courseName: string; onBack: () => void };
type Draft = { id: string; text: string; original: string; expectedUpdatedAt: string | null };
type Screen = 'list' | 'edit' | 'filter' | 'delete' | 'share' | 'backup' | 'failed' | 'discard';

function restoredDraft(key: string): Draft | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      !data ||
      typeof data.id !== 'string' ||
      !data.id ||
      typeof data.text !== 'string' ||
      typeof data.original !== 'string' ||
      (data.expectedUpdatedAt !== null && typeof data.expectedUpdatedAt !== 'string')
    )
      return null;
    return data;
  } catch {
    return null;
  }
}

function remember(key: string, draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    /* The current editor still owns its text when browser storage is blocked. */
  }
}

export function CourseNotes(props: Props) {
  const { ownerId, schoolId, courseId, source } = props.scope;
  const key = JSON.stringify([source, ownerId, schoolId, courseId]);
  return <Notebook key={key} {...props} draftKey={`nuni:course-note-draft:${key}`} />;
}

function Notebook({ scope, courseName, onBack, draftKey }: Props & { draftKey: string }) {
  const [notes, setNotes] = useState<CourseNote[] | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [screen, setScreen] = useState<Screen>('list');
  const [tag, setTag] = useState<string | null>(null);
  const [shareText, setShareText] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [conflict, setConflict] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(false);
  const sequence = useRef(0);
  const exit = useRef<() => void>(() => {});
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const sharing = useRef<HTMLTextAreaElement>(null);
  const scopeRef = useRef(scope);
  // A scope change remounts Notebook. The reference is stable for its entire lifetime.
  const current = useCallback(() => mounted.current, []);
  const dirty = draft !== null && draft.text !== draft.original;

  const refresh = useCallback(async () => {
    const version = ++sequence.current;
    try {
      const rows = await listCourseNotes(scopeRef.current);
      if (mounted.current && sequence.current === version) {
        setNotes(rows);
        setReadFailed(false);
      }
    } catch {
      if (mounted.current && sequence.current === version) setReadFailed(true);
    }
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const saved = restoredDraft(draftKey);
      if (saved) {
        setDraft(saved);
        setScreen('edit');
      }
      void refresh();
    });
    let stop: undefined | (() => void);
    try {
      stop = subscribeCourseNotes(scopeRef.current, () => {
        if (active && !pending.current) void refresh();
      });
    } catch {
      /* Explicit reads and retries remain available. */
    }
    return () => {
      active = false;
      stop?.();
    };
  }, [draftKey, refresh]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [screen]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function closeEditor() {
    setDraft(null);
    remember(draftKey, null);
    setScreen('list');
    setNotice('');
    setInvalid(false);
  }
  function leave(action: () => void) {
    if (dirty) {
      exit.current = action;
      setScreen('discard');
      setNotice('');
    } else {
      closeEditor();
      action();
    }
  }
  function begin(note?: CourseNote) {
    let id: string;
    try {
      id = note?.id ?? createCourseNoteId();
    } catch {
      setNotice('無法開啟新筆記，請重新整理後再試。');
      return;
    }
    setDraft({
      id,
      text: note?.text ?? '',
      original: note?.text ?? '',
      expectedUpdatedAt: note?.updatedAt ?? null,
    });
    setInvalid(false);
    setConflict(false);
    setNotice('');
    setScreen('edit');
  }
  function change(text: string) {
    if (!draft) return;
    const next = { ...draft, text };
    setDraft(next);
    setInvalid(false);
    remember(draftKey, text !== draft.original ? next : null);
  }
  async function commit(remove = false) {
    if (!draft || pending.current || !mounted.current || (remove && !draft.expectedUpdatedAt))
      return;
    if (!remove && !draft.text.trim()) {
      setInvalid(true);
      editor.current?.focus();
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      const rows =
        remove && draft.expectedUpdatedAt
          ? await deleteCourseNote(
              scopeRef.current,
              { id: draft.id, expectedUpdatedAt: draft.expectedUpdatedAt },
              current,
            )
          : await saveCourseNote(
              scopeRef.current,
              { id: draft.id, text: draft.text, expectedUpdatedAt: draft.expectedUpdatedAt },
              current,
            );
      if (!current()) return;
      ++sequence.current;
      setNotes(rows);
      setReadFailed(false);
      closeEditor();
      setNotice(remove ? '筆記已刪除。' : '筆記已儲存。');
      if (tag && !rows.some((n) => n.tags.includes(tag))) setTag(null);
    } catch (error) {
      if (!current()) return;
      void refresh();
      setConflict(error instanceof CourseNoteConflictError);
      remember(draftKey, draft);
      if (remove)
        setNotice(
          error instanceof CourseNoteConflictError
            ? '這則筆記已有修改，請返回筆記查看目前版本。'
            : '刪除未完成，請確認筆記後重試。',
        );
      else {
        setScreen('failed');
        setNotice(
          error instanceof CourseNoteConflictError
            ? '這則筆記已有修改。你的文字可另存為新筆記。'
            : '請保留目前文字後再試。',
        );
      }
    } finally {
      pending.current = false;
      if (current()) setBusy(false);
    }
  }

  function preview(backup: boolean) {
    if (backup && draft) setShareText(draft.text);
    else if (notes?.length) setShareText(courseNotesShareText(courseName, notes));
    else return;
    setNotice('');
    setScreen(backup ? 'backup' : 'share');
  }
  async function share() {
    if (pending.current || !shareText) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text: shareText });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText);
        if (current()) setNotice('已複製分享內容。');
      } else {
        sharing.current?.focus();
        sharing.current?.select();
        setNotice('請複製選取的分享內容。');
      }
    } catch (error) {
      if (current() && !(error instanceof Error && error.name === 'AbortError')) {
        sharing.current?.focus();
        sharing.current?.select();
        setNotice('無法開啟分享，請複製分享內容。');
      }
    } finally {
      pending.current = false;
      if (current()) setBusy(false);
    }
  }

  const tags = [...new Set((notes ?? []).flatMap((note) => note.tags))];
  const selectedTag = tag && tags.includes(tag) ? tag : null;
  const visible = (notes ?? []).filter((note) => !selectedTag || note.tags.includes(selectedTag));
  const title =
    screen === 'filter'
      ? '依標籤查看'
      : screen === 'edit'
        ? draft?.expectedUpdatedAt
          ? '編輯課程筆記'
          : '新增課程筆記'
        : screen === 'delete'
          ? '刪除這則筆記'
          : screen === 'discard'
            ? '保留筆記草稿'
            : screen === 'share' || screen === 'backup'
              ? '分享課程筆記'
              : screen === 'failed'
                ? '筆記尚未儲存'
                : notes?.length === 0 && !readFailed
                  ? '尚未有課程筆記'
                  : `${courseName}筆記`;
  const rows = (
    <ul className={styles.list}>
      {visible.map((note) => (
        <li key={note.id}>
          <button type="button" onClick={() => begin(note)}>
            <span className={styles.entryContent}>
              <strong>{note.text.split('\n').find((line) => line.trim())}</strong>
              <time dateTime={note.updatedAt}>
                {formatTaipeiDateTime(note.updatedAt, { seconds: false })}
              </time>
            </span>
            <span className={styles.chevron} aria-hidden="true">
              ›
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <section className={styles.workspace} aria-labelledby="course-notes-heading">
      <h2 ref={heading} id="course-notes-heading" tabIndex={-1}>
        {title}
      </h2>
      {screen === 'list' && (
        <>
          {readFailed && (
            <div role="alert">
              無法讀取本機筆記。<Button onClick={() => void refresh()}>重新讀取</Button>
            </div>
          )}
          {notes === null && !readFailed && <p role="status">正在讀取筆記…</p>}
          {notes !== null && (
            <>
              {notes.length > 0 && (
                <>
                  {selectedTag && <p>標籤 · #{selectedTag}</p>}
                  {rows}
                </>
              )}
              <div className={styles.actions}>
                <Button variant="primary" onClick={() => begin()}>
                  {notes.length ? '新增筆記' : '新增第一則筆記'}
                </Button>
                {notes.length > 0 && (
                  <>
                    <Button
                      onClick={() => {
                        setNotice('');
                        setScreen('filter');
                      }}
                    >
                      標籤篩選
                    </Button>
                    <Button onClick={() => preview(false)}>匯出筆記</Button>
                  </>
                )}
                <Button onClick={onBack}>返回課程</Button>
              </div>
            </>
          )}
          {notes === null && <Button onClick={onBack}>返回課程</Button>}
        </>
      )}
      {screen === 'filter' && (
        <>
          <fieldset className={styles.fieldset}>
            <legend>標籤</legend>
            <div className={styles.tags}>
              {[null, ...tags].map((value) => (
                <button
                  key={value ?? ''}
                  type="button"
                  aria-pressed={value === selectedTag}
                  onClick={() => setTag(value)}
                >
                  {value ?? '全部'}
                </button>
              ))}
            </div>
          </fieldset>
          {rows}
          <div className={styles.actions}>
            <Button variant="primary" onClick={() => setScreen('list')}>
              完成
            </Button>
          </div>
        </>
      )}
      {screen === 'edit' && draft && (
        <form
          className={styles.editor}
          onSubmit={(e) => {
            e.preventDefault();
            void commit();
          }}
        >
          <Textarea
            ref={editor}
            label="筆記內容"
            aria-required="true"
            value={draft.text}
            rows={7}
            disabled={busy}
            error={invalid ? '請輸入筆記內容。' : undefined}
            onChange={(e) => change(e.target.value)}
          />
          <div className={styles.actions}>
            <Button variant="primary" type="submit" disabled={busy}>
              {draft.expectedUpdatedAt ? '儲存修改' : '儲存筆記'}
            </Button>
            {draft.expectedUpdatedAt && (
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={() => {
                  setScreen('delete');
                  setNotice('');
                }}
              >
                刪除筆記
              </Button>
            )}
            <Button type="button" disabled={busy} onClick={() => leave(() => setScreen('list'))}>
              取消
            </Button>
          </div>
        </form>
      )}
      {screen === 'delete' && draft && (
        <>
          <dl>
            <dt>筆記</dt>
            <dd>{draft.original}</dd>
          </dl>
          <div className={styles.actions}>
            <Button variant="danger" disabled={busy} onClick={() => void commit(true)}>
              刪除筆記
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setScreen('edit');
                setNotice('');
              }}
            >
              保留
            </Button>
            {conflict && (
              <Button
                onClick={() =>
                  leave(() => {
                    setScreen('list');
                    void refresh();
                  })
                }
              >
                返回筆記
              </Button>
            )}
          </div>
        </>
      )}
      {screen === 'discard' && draft && (
        <>
          <dl>
            <dt>未儲存內容</dt>
            <dd>{draft.text}</dd>
          </dl>
          <div className={styles.actions}>
            <Button variant="primary" onClick={() => setScreen('edit')}>
              繼續編輯
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                closeEditor();
                exit.current();
              }}
            >
              放棄修改
            </Button>
          </div>
        </>
      )}
      {screen === 'failed' && draft && (
        <>
          <Textarea
            ref={editor}
            label="筆記內容"
            value={draft.text}
            rows={7}
            disabled={busy}
            onChange={(e) => change(e.target.value)}
            error={invalid ? '請輸入筆記內容。' : undefined}
          />
          <dl>
            <dt>狀態</dt>
            <dd>本機儲存未完成</dd>
          </dl>
          <div className={styles.actions}>
            {conflict ? (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  try {
                    const copy = {
                      ...draft,
                      id: createCourseNoteId(),
                      expectedUpdatedAt: null,
                      original: '',
                    };
                    remember(draftKey, copy);
                    setDraft(copy);
                    setConflict(false);
                    setNotice('');
                    setScreen('edit');
                  } catch {
                    setNotice('無法建立新筆記，請先分享文字備份。');
                  }
                }}
              >
                另存為新筆記
              </Button>
            ) : (
              <Button variant="primary" disabled={busy} onClick={() => void commit()}>
                重新儲存
              </Button>
            )}
            <Button disabled={busy} onClick={() => preview(true)}>
              分享文字備份
            </Button>
            <Button disabled={busy} onClick={() => leave(() => setScreen('list'))}>
              返回筆記
            </Button>
          </div>
        </>
      )}
      {(screen === 'share' || screen === 'backup') && (
        <>
          <Textarea ref={sharing} label="分享內容" readOnly value={shareText} rows={8} />
          <div className={styles.actions}>
            <Button variant="primary" disabled={busy} onClick={() => void share()}>
              開啟分享選單
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setNotice('');
                setScreen(screen === 'backup' ? 'failed' : 'list');
              }}
            >
              返回筆記
            </Button>
          </div>
        </>
      )}
      {notice && (
        <p role={screen === 'failed' || screen === 'delete' ? 'alert' : 'status'}>{notice}</p>
      )}
    </section>
  );
}
