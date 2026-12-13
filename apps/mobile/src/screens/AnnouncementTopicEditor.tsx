import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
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
import { AICard } from '../ui/aiFirst';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  FieldInput,
  StatePanel,
  StatusPill,
  SummaryCard,
} from '../ui/kit';

type Props = { uid: string; schoolId: string; initialTopic?: string };

export function AnnouncementTopicEditor({ uid, schoolId, initialTopic }: Props) {
  const draft = normalizeAnnouncementTopic(initialTopic) ?? '';
  return (
    <AICard title="公告關鍵字追蹤">
      {uid && announcementTopicsDocId(schoolId) ? (
        <TopicForm
          key={JSON.stringify([uid, schoolId, draft])}
          uid={uid}
          schoolId={schoolId}
          initialTopic={draft}
        />
      ) : (
        <StatePanel
          kind="unavailable"
          variant="plain"
          title="請先登入學校帳號並選擇校園"
        />
      )}
    </AICard>
  );
}

function TopicForm({ uid, schoolId, initialTopic }: Props) {
  const [draft, setDraft] = useState(initialTopic || '');
  const [topics, setTopics] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [added, setAdded] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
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
        if (change?.mode === 'add') {
          setDraft('');
          setAdded(change.topic);
        }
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
  const duplicate =
    !!term && !!topics?.some((topic) => topic.toLowerCase() === term.toLowerCase());

  // SV721 / loading
  if (topics === null) {
    if (busy) return <StatePanel kind="loading" variant="plain" title="正在核對追蹤詞" />;
    return (
      <StatePanel
        kind="error"
        variant="plain"
        title="公告關鍵字讀取失敗"
        message={error || undefined}
        primaryAction={{ label: '重新讀取', onPress: () => void run() }}
        testID="topic-read-error"
      />
    );
  }

  // SV719
  if (confirmRemove)
    return (
      <View style={{ gap: 12 }} testID="topic-stop-confirm">
        <SummaryCard title="停止追蹤公告關鍵字" rows={[{ label: '關鍵字', value: confirmRemove }]} />
        <ActionButton
          label="確認停止"
          variant="danger"
          disabled={busy}
          loading={busy}
          onPress={() => {
            const topic = confirmRemove;
            void run({ topic, mode: 'remove' }).then(() => setConfirmRemove(null));
          }}
        />
        <ActionButton
          label="保留追蹤"
          variant="ghost"
          disabled={busy}
          onPress={() => setConfirmRemove(null)}
        />
      </View>
    );

  const list = topics.length ? (
    <EntryGroup testID="topic-list">
      {topics.map((topic) => (
        <EntryRow
          key={topic}
          name={topic}
          icon="pricetag-outline"
          trailing={<StatusPill label="追蹤中" tone="brand" />}
          accessibilityLabel={'停止追蹤「' + topic + '」'}
          disabled={busy}
          onPress={() => setConfirmRemove(topic)}
        />
      ))}
    </EntryGroup>
  ) : null;

  // SV718
  if (added)
    return (
      <View style={{ gap: 12 }}>
        <StatePanel
          kind="done"
          variant="plain"
          title="公告關鍵字已新增"
          rows={[{ label: '關鍵字', value: added }]}
          primaryAction={{ label: '返回關鍵字', onPress: () => setAdded(null) }}
          testID="topic-added"
        />
        {list}
      </View>
    );

  return (
    <View style={{ gap: 12 }}>
      {busy ? <StatePanel kind="loading" variant="plain" title="正在核對追蹤詞" /> : null}
      {full ? (
        <StatePanel
          kind="unavailable"
          variant="plain"
          title="公告追蹤已達上限"
          message={'最多追蹤 ' + MAX_ANNOUNCEMENT_TOPICS + ' 個公告關鍵字。'}
          testID="topic-max"
        />
      ) : null}
      {topics.length === 0 ? (
        <StatePanel kind="empty" variant="plain" title="尚未追蹤公告關鍵字" testID="topic-empty" />
      ) : (
        list
      )}
      <FieldInput
        label="新增關鍵字"
        accessibilityLabel="公告追蹤詞"
        accessibilityHint="本校新公告的標題或內文含有這個詞時，會在通知匣標記"
        placeholder="例如：獎學金"
        editable={!busy && !full}
        maxLength={MAX_ANNOUNCEMENT_TOPIC_LENGTH}
        value={draft}
        onChangeText={setDraft}
        error={
          error
            ? error
            : draft.length > 0 && !term
              ? '請輸入 2 至 32 字的公告關鍵字。'
              : undefined
        }
      />
      <ActionButton
        label="新增追蹤"
        disabled={busy || full || !term || duplicate}
        onPress={() => {
          if (term) void run({ topic: term, mode: 'add' });
        }}
      />
      <ActionButton label="重新讀取" variant="ghost" disabled={busy} onPress={() => void run()} />
    </View>
  );
}
