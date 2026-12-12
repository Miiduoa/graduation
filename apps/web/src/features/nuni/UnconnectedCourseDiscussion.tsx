'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';

export function UnconnectedCourseDiscussion({
  account,
  workspace,
  onSource,
}: {
  account: string;
  workspace: string;
  onSource: () => void;
}) {
  const key = `nuni:platform-course-discussion-draft:${JSON.stringify([account, workspace])}`;
  const [draft, setDraft] = useState<{ title: string; body: string }>(() => {
    try {
      const row = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      if (typeof row?.title === 'string' && typeof row.body === 'string') return row;
    } catch {
      /* The tab may block storage or hold an older draft. */
    }
    return { title: '', body: '' };
  });
  const [status, setStatus] = useState('');
  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify(draft));
      setStatus('討論草稿已保留在這個分頁。');
    } catch {
      setStatus('無法保留草稿，請複製討論內容。');
    }
  }
  return (
    <section>
      <h2>課程討論尚未連接</h2>
      <Input
        label="標題"
        value={draft.title}
        maxLength={60}
        onChange={(e) => {
          setDraft({ ...draft, title: e.target.value });
          setStatus('');
        }}
      />
      <Textarea
        label="補充內容"
        value={draft.body}
        maxLength={8000}
        onChange={(e) => {
          setDraft({ ...draft, body: e.target.value });
          setStatus('');
        }}
      />
      <Button variant="primary" onClick={onSource}>
        查看課程來源
      </Button>
      <Button disabled={!draft.title.trim() && !draft.body.trim()} onClick={save}>
        保留討論草稿
      </Button>
      {status && <p role="status">{status}</p>}
    </section>
  );
}
