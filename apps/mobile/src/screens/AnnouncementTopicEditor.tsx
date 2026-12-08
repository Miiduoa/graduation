import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import {
  announcementTopicsDocId,
  MAX_ANNOUNCEMENT_TOPICS,
  MAX_ANNOUNCEMENT_TOPIC_LENGTH,
  normalizeAnnouncementTopic,
} from '@campus/shared/src/announcementWatch';
import {
  AnnouncementTopicError,
  changeAnnouncementTopic,
  loadAnnouncementTopics,
} from '../features/announcementTopics';
import { AIButton, AICard, aiTokens } from '../ui/aiFirst';

type Props = { uid: string; schoolId: string; initialTopic?: string };

export function AnnouncementTopicEditor({ uid, schoolId, initialTopic }: Props) {
  const draft = normalizeAnnouncementTopic(initialTopic) ?? '';
  return (
    <AICard title="追蹤校園公告">
      {uid && announcementTopicsDocId(schoolId) ? (
        <TopicForm
          key={JSON.stringify([uid, schoolId, draft])}
          uid={uid}
          schoolId={schoolId}
          initialTopic={draft}
        />
      ) : (
        <Text style={{ color: aiTokens.muted }}>
          請先登入學校帳號並選擇校園，再設定公告追蹤詞。
        </Text>
      )}
    </AICard>
  );
}

function TopicForm({ uid, schoolId, initialTopic }: Props) {
  const [draft, setDraft] = useState(initialTopic || '');
  const [topics, setTopics] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const run = useCallback(
    async (change?: { topic: string; mode: 'add' | 'remove' }) => {
      if (lock.current || !active.current) return;
      lock.current = true;
      setBusy(true);
      setError('');
      const scope = { uid, schoolId, isCurrent: () => active.current };
      try {
        const latest = change
          ? await changeAnnouncementTopic(scope, change.topic, change.mode)
          : await loadAnnouncementTopics(scope);
        if (!active.current) return;
        setTopics(latest);
        if (change?.mode === 'add') setDraft('');
      } catch (err) {
        if (!active.current) return;
        setTopics(null);
        setError(
          err instanceof AnnouncementTopicError
            ? err.message
            : '暫時無法核對帳號的追蹤詞，請連線後重新讀取。',
        );
      } finally {
        lock.current = false;
        if (active.current) setBusy(false);
      }
    },
    [uid, schoolId],
  );
  useEffect(() => {
    void run();
  }, [run]);

  const term = normalizeAnnouncementTopic(draft);
  const full = topics !== null && topics.length >= MAX_ANNOUNCEMENT_TOPICS;
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: aiTokens.muted }}>
        本校新公告的標題或內文含有追蹤詞時，nuni 會在通知匣標記。關閉裝置推播後，仍可在通知匣查看。
      </Text>
      {busy && (
        <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted }}>
          正在核對追蹤詞…
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
          {error}
        </Text>
      )}
      {topics === null ? (
        !busy && <AIButton label="重新讀取追蹤詞" onPress={() => void run()} />
      ) : (
        <>
          {topics.map((topic) => (
            <AIButton
              key={topic}
              label={'移除「' + topic + '」'}
              variant="ghost"
              disabled={busy}
              onPress={() => void run({ topic, mode: 'remove' })}
            />
          ))}
          <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted }}>
            已追蹤 {topics.length} / {MAX_ANNOUNCEMENT_TOPICS} 個關鍵字
          </Text>
          <TextInput
            accessibilityLabel="公告追蹤詞"
            placeholder="例如：獎學金"
            placeholderTextColor={aiTokens.muted}
            editable={!busy}
            maxLength={MAX_ANNOUNCEMENT_TOPIC_LENGTH}
            value={draft}
            onChangeText={setDraft}
            style={{
              color: aiTokens.text,
              padding: 10,
              borderWidth: 1,
              borderColor: aiTokens.border,
              borderRadius: 8,
            }}
          />
          {draft.length > 0 && !term && (
            <Text style={{ color: aiTokens.muted }}>請輸入 2 至 32 字的公告關鍵字。</Text>
          )}
          <AIButton
            label="新增追蹤詞"
            disabled={
              busy ||
              full ||
              !term ||
              topics.some((topic) => topic.toLowerCase() === term?.toLowerCase())
            }
            onPress={() => {
              if (term) void run({ topic: term, mode: 'add' });
            }}
          />
        </>
      )}
    </View>
  );
}
