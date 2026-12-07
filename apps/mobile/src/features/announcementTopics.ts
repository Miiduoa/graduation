import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  announcementTopicsDocId,
  editAnnouncementTopics,
  normalizeAnnouncementTopic,
  readAnnouncementTopics,
} from '@campus/shared/src/announcementWatch';
import { getAuthInstance, getDb, isFirebaseMockMode } from '../firebase';
import { withTimeout } from '../utils/retry';

type TopicScope = { uid: string; schoolId: string; isCurrent: () => boolean };
export class AnnouncementTopicError extends Error {}

function assertCurrent(scope: TopicScope) {
  if (
    !scope.isCurrent() ||
    isFirebaseMockMode() ||
    getAuthInstance().currentUser?.uid !== scope.uid
  )
    throw new AnnouncementTopicError('學校帳號或校園已變更，請重新讀取。');
}

function topicRef(scope: TopicScope) {
  assertCurrent(scope);
  const id = announcementTopicsDocId(scope.schoolId);
  if (!id || !scope.uid || scope.uid.includes('/'))
    throw new AnnouncementTopicError('請先登入學校帳號並選擇校園。');
  return doc(getDb(), 'users', scope.uid, 'settings', id);
}

export async function loadAnnouncementTopics(scope: TopicScope) {
  const snapshot = await withTimeout(getDocFromServer(topicRef(scope)), 12000);
  assertCurrent(scope);
  return readAnnouncementTopics(snapshot.data()?.topics);
}

export async function changeAnnouncementTopic(
  scope: TopicScope,
  value: string,
  mode: 'add' | 'remove',
) {
  const topic = normalizeAnnouncementTopic(value);
  if (!topic) throw new AnnouncementTopicError('請輸入 2 至 32 字的公告關鍵字。');
  const ref = topicRef(scope);
  await runTransaction(getDb(), async (tx) => {
    assertCurrent(scope);
    const snapshot = await tx.get(ref);
    assertCurrent(scope);
    let topics: string[];
    try {
      topics = editAnnouncementTopics(snapshot.data()?.topics, topic, mode);
    } catch (error) {
      throw new AnnouncementTopicError(
        error instanceof Error ? error.message : '無法更新公告追蹤詞。',
      );
    }
    tx.set(ref, { topics, updatedAt: serverTimestamp() }, { merge: true });
  });
  const confirmed = await loadAnnouncementTopics(scope);
  if (confirmed.some((item) => item.toLowerCase() === topic.toLowerCase()) !== (mode === 'add'))
    throw new AnnouncementTopicError('追蹤詞已在其他裝置變更，請重新讀取。');
  return confirmed;
}
