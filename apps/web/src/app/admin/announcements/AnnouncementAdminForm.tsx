'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { validClassDate } from '@campus/shared/src/timetable/classExceptions';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import type { Announcement } from '@/lib/firebase';
import {
  announcementPublicHref,
  upsertSchoolAnnouncement,
  validateSchoolAnnouncementDraft,
  type SchoolAnnouncementDraft,
} from '@/lib/schoolAnnouncementsAdmin';
import styles from './announcementsAdmin.module.css';

export type AnnouncementAdminFormProps = {
  schoolId: string;
  schoolName?: string;
  editing: Announcement | null;
  onCancelEdit: () => void;
  onSaved: (announcementId: string, mode: 'create' | 'update') => void;
};

type SubmitState =
  | { status: 'idle' }
  | { status: 'submitting' }
  | { status: 'success'; announcementId: string; mode: 'create' | 'update' }
  | { status: 'error'; message: string };

function draftFromAnnouncement(
  announcement: Announcement | null,
  fallbackSource: string,
): SchoolAnnouncementDraft {
  if (!announcement) {
    return { title: '', body: '', source: fallbackSource, pinned: false };
  }
  return {
    title: announcement.title,
    body: announcement.body ?? '',
    source: announcement.source ?? fallbackSource,
    pinned: announcement.pinned === true,
  };
}

function taipeiInput(instant?: string) {
  if (!instant) return '';
  const ms = Date.parse(instant);
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 16) : '';
}

function taipeiInstant(input: string) {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(input) || !validClassDate(input.slice(0, 10))) return null;
  return input + ':00+08:00';
}

function AnnouncementAdminFormFields({
  schoolId,
  schoolName = '',
  editing,
  onCancelEdit,
  onSaved,
}: AnnouncementAdminFormProps) {
  const fallbackSource = schoolName.trim();
  const [draft, setDraft] = useState<SchoolAnnouncementDraft>(() =>
    draftFromAnnouncement(editing, fallbackSource),
  );
  const [start, setStart] = useState(() => taipeiInput(editing?.startsAt));
  const [end, setEnd] = useState(() => taipeiInput(editing?.endsAt));
  const [fieldError, setFieldError] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ status: 'idle' });

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const validated = validateSchoolAnnouncementDraft(draft);
    if (!validated.ok) {
      setFieldError(validated.error);
      setSubmit({ status: 'idle' });
      return;
    }
    const timeChanged = start !== taipeiInput(editing?.startsAt) || end !== taipeiInput(editing?.endsAt);
    const startsAt = taipeiInstant(start);
    const endsAt = taipeiInstant(end);
    if (timeChanged && (start || end) && (!startsAt || !endsAt || startsAt >= endsAt ||
        Date.parse(endsAt) - Date.parse(startsAt) > 86400000)) {
      setFieldError('請填寫完整的講座起訖時間，結束須在開始後 24 小時內。');
      setSubmit({ status: 'idle' });
      return;
    }
    setFieldError('');
    setSubmit({ status: 'submitting' });
    const mode = editing ? 'update' : 'create';
    try {
      const result = await upsertSchoolAnnouncement({
        schoolId,
        announcementId: editing?.id ?? null,
        title: validated.value.title,
        body: validated.value.body,
        source: validated.value.source || fallbackSource || undefined,
        pinned: validated.value.pinned,
        ...(timeChanged ? { startsAt, endsAt } : {}),
      });
      setSubmit({ status: 'success', announcementId: result.announcementId, mode });
      onSaved(result.announcementId, mode);
      if (!editing) {
        setStart('');
        setEnd('');
        setDraft({ title: '', body: '', source: fallbackSource, pinned: false });
      }
    } catch (failure) {
      // Readable (Chinese) reasons are shown as-is; internal codes become one honest
      // sentence, because the save may or may not have reached the school.
      const raw = failure instanceof Error ? failure.message.trim() : '';
      const message = /[\u3400-\u9fff]/.test(raw)
        ? raw
        : '尚未確認這次是否儲存，請先重新整理公告列表核對，再決定是否重送。';
      setSubmit({ status: 'error', message });
    }
  }

  const busy = submit.status === 'submitting';

  return (
    <section className={styles.panel} aria-labelledby="announcement-form-heading">
      <div className={styles.toolbar}>
        <h2 id="announcement-form-heading">{editing ? '編輯公告' : '發布公告'}</h2>
        {editing ? (
          <Button type="button" variant="ghost" onClick={onCancelEdit} disabled={busy}>
            取消編輯
          </Button>
        ) : null}
      </div>
      <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
        <Input
          label="標題 *"
          value={draft.title}
          onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
          placeholder="輸入公告標題"
          disabled={busy}
          required
        />
        <Textarea
          label="內容"
          value={draft.body}
          onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))}
          placeholder="輸入公告內容"
          disabled={busy}
          rows={6}
        />
        <Input
          label="來源"
          value={draft.source}
          onChange={(event) => setDraft((current) => ({ ...current, source: event.target.value }))}
          placeholder="例如：教務處、學務處"
          disabled={busy}
        />
        <fieldset>
          <legend>講座時間（選填，台灣時間）</legend>
          <Input label="講座開始" type="datetime-local" value={start} disabled={busy}
            onChange={event => setStart(event.target.value)} />
          <Input label="講座結束" type="datetime-local" value={end} disabled={busy}
            onChange={event => setEnd(event.target.value)} />
        </fieldset>
        <label className={styles.checkboxRow}>
          <input
            type="checkbox"
            checked={draft.pinned}
            onChange={(event) =>
              setDraft((current) => ({ ...current, pinned: event.target.checked }))
            }
            disabled={busy}
          />
          <span>置頂公告</span>
        </label>
        {fieldError ? (
          <p className={styles.error} role="alert">
            {fieldError}
          </p>
        ) : null}
        {submit.status === 'error' ? (
          <p className={styles.error} role="alert">
            {submit.message}
          </p>
        ) : null}
        {submit.status === 'success' ? (
          <p className={styles.success} role="status">
            {submit.mode === 'create' ? '公告已發布。' : '公告已更新。'}
            <Link href={announcementPublicHref(submit.announcementId, schoolId)}>查看公開頁</Link>
          </p>
        ) : null}
        <div className={styles.actions}>
          <Button type="submit" variant="primary" loading={busy} disabled={busy}>
            {busy ? '儲存中…' : editing ? '儲存變更' : '發布公告'}
          </Button>
        </div>
      </form>
    </section>
  );
}

export function AnnouncementAdminForm(props: AnnouncementAdminFormProps) {
  return (
    <AnnouncementAdminFormFields
      key={`${props.schoolId}:${props.editing?.id ?? 'new'}`}
      {...props}
    />
  );
}
