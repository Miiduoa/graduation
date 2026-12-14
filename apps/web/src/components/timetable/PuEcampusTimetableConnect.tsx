'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import type { usePuEcampusTimetable } from '@/lib/usePuEcampusTimetable';

/** This form connects a timetable source for the already verified school owner. */
export function PuEcampusTimetableConnect({ timetable }: {
  timetable: ReturnType<typeof usePuEcampusTimetable>;
}) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const description = useId();
  if (timetable.view.phase === 'disabled') return null;
  const busy = submitting || timetable.view.phase === 'connecting';
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !password) return;
    setSubmitting(true);
    const submitted = password;
    setPassword('');
    try {
      if (await timetable.connect(submitted)) {
        setOpen(false);
        setCompleted(true);
      }
    } finally {
      setSubmitting(false);
    }
  };
  if (timetable.connected && !open) return completed ? <p role="status">E 校園課表已加入。</p> : null;
  if (!open) return <div id="ecampus-timetable">
    {timetable.reconnect && timetable.error && <p role="alert">{timetable.error}</p>}
    <Button variant="outline" disabled={timetable.loading} onClick={() => setOpen(true)}>
      {timetable.reconnect ? '重新連線 E 校園課表' : '連線 E 校園課表'}
    </Button>
  </div>;
  return <form id="ecampus-timetable" onSubmit={event => void submit(event)} aria-label="連線 E 校園課表" aria-busy={busy}>
    <p id={description}>讀取目前帳號的課程、上課時間與教室，並加入課表。</p>
    <Input label="E 校園密碼" type="password" autoComplete="current-password" required
      value={password} onChange={event => setPassword(event.target.value)} disabled={busy}
      aria-describedby={description} maxLength={1024} />
    {timetable.error && !busy && <p role="alert">{timetable.error}</p>}
    <Button type="submit" disabled={busy || !password}>
      {busy ? '正在讀取課表…' : '連線並讀取課表'}
    </Button>
    <Button type="button" variant="outline" disabled={busy} onClick={() => { setPassword(''); setOpen(false); }}>
      取消
    </Button>
  </form>;
}
