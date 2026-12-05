'use client';

import { useCallback, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  announcementTopicsDocId,
  editAnnouncementTopics,
  MAX_ANNOUNCEMENT_TOPICS,
  MAX_ANNOUNCEMENT_TOPIC_LENGTH,
  normalizeAnnouncementTopic,
  readAnnouncementTopics,
} from '@campus/shared/src/announcementWatch';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { getAuth, getDb } from '@/lib/firebase';
import styles from './settings.module.css';

export function AnnouncementTopicEditor({
  uid,
  schoolId,
  initialTopic,
}: {
  uid: string;
  schoolId: string;
  initialTopic?: string;
}) {
  const selection = useOptionalSelectedSchool();
  const school =
    !selection?.loading && selection?.catalogStatus === 'ready' ? selection.selectedSchool : null;
  const documentId = announcementTopicsDocId(schoolId);
  if (!school || !documentId || announcementTopicsDocId(school.id) !== documentId)
    return <p className={styles.groupNote}>選擇校園後即可設定公告追蹤關鍵字。</p>;
  return (
    <TopicEditor
      key={JSON.stringify([uid, documentId, initialTopic])}
      uid={uid}
      documentId={documentId}
      schoolName={school.name}
      initialTopic={initialTopic}
    />
  );
}

export const ANNOUNCEMENT_TOPIC_CHANGE = 'campus-announcement-topic-change';

const retryMessage = '公告追蹤設定尚未確認，請重新讀取。';

function TopicEditor({
  uid,
  documentId,
  schoolName,
  initialTopic,
}: {
  uid: string;
  documentId: string;
  schoolName: string;
  initialTopic?: string;
}) {
  const headingId = useId();
  const [topics, setTopics] = useState<string[] | null>(null);
  const [draft, setDraft] = useState(() => normalizeAnnouncementTopic(initialTopic) ?? '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const generation = useRef(0);
  const current = useCallback(
    (version: number) => generation.current === version && getAuth()?.currentUser?.uid === uid,
    [uid],
  );

  const load = useCallback(async () => {
    const version = ++generation.current;
    if (!current(version)) return;
    setTopics(null);
    setMessage('');
    try {
      const settings = doc(getDb(), 'users', uid, 'settings', documentId);
      const snapshot = await getDocFromServer(settings);
      if (!current(version)) return;
      if (snapshot.metadata.hasPendingWrites) throw new Error('pending');
      setTopics(readAnnouncementTopics(snapshot.data()?.topics));
    } catch {
      if (current(version)) setMessage(retryMessage);
    }
  }, [uid, documentId, current]);

  useLayoutEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [load]);

  async function edit(mode: 'add' | 'remove', input: string) {
    const version = generation.current;
    if (!current(version) || writing.current || !topics) return;
    const term = normalizeAnnouncementTopic(input);
    if (!term) {
      setMessage(`請輸入 2 到 ${MAX_ANNOUNCEMENT_TOPIC_LENGTH} 個字的關鍵字。`);
      return;
    }
    writing.current = true;
    setBusy(true);
    setMessage('');
    try {
      const db = getDb();
      const settings = doc(db, 'users', uid, 'settings', documentId);
      await runTransaction(db, async (tx) => {
        if (!current(version)) throw new Error('scope');
        const before = await tx.get(settings);
        if (!current(version)) throw new Error('scope');
        const next = editAnnouncementTopics(before.data()?.topics, term, mode);
        tx.set(settings, { topics: next, updatedAt: serverTimestamp() }, { merge: true });
      });
      if (!current(version)) return;
      const confirmed = await getDocFromServer(settings);
      if (!current(version)) return;
      const saved = readAnnouncementTopics(confirmed.data()?.topics);
      if (confirmed.metadata.hasPendingWrites) throw new Error('pending');
      setTopics(saved);
      if (saved.some((item) => item.toLowerCase() === term.toLowerCase()) !== (mode === 'add')) {
        setMessage('其他裝置已更新設定，請核對目前的關鍵字。');
        return;
      }
      window.dispatchEvent(new CustomEvent(ANNOUNCEMENT_TOPIC_CHANGE, { detail: { uid, documentId } }));
      if (mode === 'add') setDraft('');
      setMessage(mode === 'add' ? `已追蹤「${term}」。` : `已停止追蹤「${term}」。`);
    } catch {
      if (current(version)) {
        setTopics(null);
        setMessage(retryMessage);
      }
    } finally {
      writing.current = false;
      if (current(version)) setBusy(false);
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    void edit('add', draft);
  }
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.groupHeading}>
        追蹤校園公告
      </h3>
      <p className={styles.groupNote}>
        {schoolName}的新公告標題或內文符合關鍵字時，nuni 會在通知中心標出來。最多追蹤{' '}
        {MAX_ANNOUNCEMENT_TOPICS} 個關鍵字。
      </p>
      {topics && (
        <>
          <ul aria-label="追蹤中的關鍵字">
            {topics.map((topic) => (
              <li key={topic} className={styles.row}>
                <span>{topic}</span>
                <button
                  type="button"
                  className="btn"
                  aria-label={`停止追蹤${topic}`}
                  disabled={busy}
                  onClick={() => void edit('remove', topic)}
                >
                  停止追蹤
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={add} className={styles.row}>
            <label className={styles.field}>
              公告關鍵字
              <input
                className="input"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="例如獎學金"
                disabled={busy}
              />
            </label>
            <button
              type="submit"
              className="btn"
              disabled={busy || !draft.trim() || topics.length >= MAX_ANNOUNCEMENT_TOPICS}
            >
              新增追蹤
            </button>
          </form>
        </>
      )}
      <p role="status">{message || (busy ? '正在儲存…' : topics ? '' : '正在讀取公告追蹤設定…')}</p>
      {!topics && message && (
        <button type="button" className="btn" onClick={() => void load()}>
          重新讀取公告追蹤
        </button>
      )}
    </section>
  );
}
