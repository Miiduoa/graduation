'use client';

import { useReducer, useRef, useState, type FormEvent } from 'react';
import {
  confirmedWriteReducer,
  initialConfirmedWrite,
  type ConfirmedWriteState,
} from '@campus/shared/src/confirmedWrite';
import { validClassDate } from '@campus/shared/src/timetable/classExceptions';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import { ReviewPanel, WriteResultPanel } from '@/components/ui/WriteFlow';
import type { Announcement } from '@/lib/firebase';
import {
  announcementPublicHref,
  isAnnouncementSaveUnconfirmed,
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
  /** Re-reads the current records after an unconfirmed write. */
  onReread?: () => void;
  save?: typeof upsertSchoolAnnouncement;
};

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

const TIME_ERROR_LINE = '結束時間需晚於開始，且在 24 小時內';

type Receipt = { announcementId: string; mode: 'create' | 'update' };

function formatLocal(input: string) {
  return input ? input.replace('T', ' ').replace(/-/g, '/') : '—';
}

function AnnouncementAdminFormFields({
  schoolId,
  schoolName = '',
  editing,
  onCancelEdit,
  onSaved,
  onReread,
  save = upsertSchoolAnnouncement,
}: AnnouncementAdminFormProps) {
  const fallbackSource = schoolName.trim();
  const [draft, setDraft] = useState<SchoolAnnouncementDraft>(() =>
    draftFromAnnouncement(editing, fallbackSource),
  );
  const [start, setStart] = useState(() => taipeiInput(editing?.startsAt));
  const [end, setEnd] = useState(() => taipeiInput(editing?.endsAt));
  const [timeError, setTimeError] = useState(false);
  const [flow, dispatch] = useReducer(
    confirmedWriteReducer<Receipt>,
    initialConfirmedWrite as ConfirmedWriteState<Receipt>,
  );
  const startRef = useRef<HTMLInputElement>(null);
  // The server may have saved it: hold resends until the list is reread.
  const [saveUnknown, setSaveUnknown] = useState(false);
  const mode: Receipt['mode'] = editing ? 'update' : 'create';

  function validate() {
    const validated = validateSchoolAnnouncementDraft(draft);
    if (!validated.ok) {
      setTimeError(false);
      dispatch({ type: 'invalid', fieldError: validated.error });
      return null;
    }
    const timeChanged = start !== taipeiInput(editing?.startsAt) || end !== taipeiInput(editing?.endsAt);
    const startsAt = taipeiInstant(start);
    const endsAt = taipeiInstant(end);
    if (timeChanged && (start || end) && (!startsAt || !endsAt || startsAt >= endsAt ||
        Date.parse(endsAt) - Date.parse(startsAt) > 86400000)) {
      setTimeError(true);
      return null;
    }
    setTimeError(false);
    return {
      schoolId,
      announcementId: editing?.id ?? null,
      title: validated.value.title,
      body: validated.value.body,
      source: validated.value.source || fallbackSource || undefined,
      pinned: validated.value.pinned,
      ...(timeChanged ? { startsAt, endsAt } : {}),
    };
  }

  function handleReview(event: FormEvent) {
    event.preventDefault();
    if (saveUnknown) return;
    if (validate()) dispatch({ type: 'review' });
  }

  async function handleSubmit() {
    const input = validate();
    if (!input) {
      dispatch({ type: 'backToEdit' });
      return;
    }
    if (saveUnknown) return;
    dispatch({ type: 'submit' });
    try {
      const result = await save(input);
      // Only a returned id counts as the server's receipt.
      const receipt = result?.announcementId ? { announcementId: result.announcementId, mode } : null;
      dispatch({ type: 'receipt', receipt });
      if (receipt) onSaved(receipt.announcementId, mode);
    } catch (failure) {
      setSaveUnknown(isAnnouncementSaveUnconfirmed(failure));
      dispatch({
        type: 'failed',
        message: failure instanceof Error && failure.message.trim() ? failure.message : undefined,
      });
    }
  }

  function startAnother() {
    setStart('');
    setEnd('');
    setDraft({ title: '', body: '', source: fallbackSource, pinned: false });
    dispatch({ type: 'reset' });
  }

  const summary: SummaryItem[] = [
    { label: '學校', value: schoolName || '—' },
    { label: '學校代號', value: schoolId },
    { label: '標題', value: draft.title.trim() || '—' },
    { label: '內容', value: draft.body.trim() || '—' },
    { label: '來源', value: draft.source.trim() || fallbackSource || '—' },
    ...(start || end
      ? [{ label: '講座時間', value: `${formatLocal(start)} – ${formatLocal(end)}` }]
      : []),
    { label: '置頂公告', value: draft.pinned ? '是' : '否' },
  ];
  const heading = editing ? '修改校園公告' : '發布校園公告';
  const submitLabel = editing ? '儲存變更' : '發布公告';

  if (flow.step === 'review' || flow.step === 'submitting') {
    return (
      <ReviewPanel
        title={editing ? '確認修改校園公告' : '確認發布校園公告'}
        items={summary}
        checked={flow.step === 'submitting' || flow.checked}
        onCheckedChange={(checked) => dispatch({ type: 'toggleChecked', checked })}
        submitLabel={flow.step === 'submitting' ? '儲存中…' : submitLabel}
        onSubmit={() => void handleSubmit()}
        onBack={() => dispatch({ type: 'backToEdit' })}
        busy={flow.step === 'submitting'}
      />
    );
  }

  if (flow.step === 'done') {
    const { announcementId } = flow.receipt;
    return (
      <WriteResultPanel
        kind="done"
        title={flow.receipt.mode === 'create' ? '校園公告已發布' : '校園公告已更新'}
        items={summary}
        primary={{ label: '查看公告', href: announcementPublicHref(announcementId, schoolId) }}
        secondary={
          flow.receipt.mode === 'create'
            ? { label: '發布另一則', onClick: startAnother }
            : { label: '完成', onClick: onCancelEdit }
        }
      />
    );
  }

  const fieldError = flow.step === 'edit' ? flow.fieldError : undefined;

  return (
    <section className={styles.panel} aria-labelledby="announcement-form-heading">
      <div className={styles.toolbar}>
        <h2 id="announcement-form-heading">{heading}</h2>
        {editing ? (
          <Button type="button" variant="ghost" onClick={onCancelEdit}>
            取消編輯
          </Button>
        ) : null}
      </div>
      {flow.step === 'unconfirmed' ? (
        <WriteResultPanel
          kind="unconfirmed"
          title={saveUnknown ? '公告儲存結果待確認' : '校園公告變更未完成'}
          message={flow.message}
          primary={
            saveUnknown
              ? {
                  label: '重新讀取公告',
                  onClick: () => {
                    setSaveUnknown(false);
                    onReread?.();
                  },
                }
              : { label: '重新核對目前紀錄', onClick: () => onReread?.() }
          }
        />
      ) : null}
      {timeError ? (
        <div className={styles.timeError} role="alert">
          <SummaryCard
            title="請確認公告時間"
            as="div"
            items={[
              { label: '講座開始', value: formatLocal(start) },
              { label: '講座結束', value: formatLocal(end), tone: 'danger' },
            ]}
          >
            <p className={styles.error}>{TIME_ERROR_LINE}</p>
            <div className={styles.actions}>
              <Button type="button" onClick={() => startRef.current?.focus()}>
                返回公告草稿
              </Button>
            </div>
          </SummaryCard>
        </div>
      ) : null}
      <form className={styles.form} onSubmit={handleReview} noValidate>
        <Input
          label="標題 *"
          value={draft.title}
          onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
          placeholder="輸入公告標題"
          required
        />
        <Textarea
          label="內容"
          value={draft.body}
          onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))}
          placeholder="輸入公告內容"
          rows={6}
        />
        <Input
          label="來源"
          value={draft.source}
          onChange={(event) => setDraft((current) => ({ ...current, source: event.target.value }))}
          placeholder="例如：教務處、學務處"
        />
        <fieldset>
          <legend>講座時間（選填，台灣時間）</legend>
          <Input ref={startRef} label="講座開始" type="datetime-local" value={start}
            onChange={event => setStart(event.target.value)} />
          <Input label="講座結束" type="datetime-local" value={end}
            onChange={event => setEnd(event.target.value)} />
        </fieldset>
        <label className={styles.checkboxRow}>
          <input
            type="checkbox"
            checked={draft.pinned}
            onChange={(event) =>
              setDraft((current) => ({ ...current, pinned: event.target.checked }))
            }
          />
          <span>置頂公告</span>
        </label>
        {fieldError ? (
          <p className={styles.error} role="alert">
            {fieldError}
          </p>
        ) : null}
        <div className={styles.actions}>
          {editing ? (
            <Button type="button" size="action" onClick={onCancelEdit}>
              取消
            </Button>
          ) : null}
          <Button type="submit" variant="primary" size="action" disabled={saveUnknown}>
            確認內容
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
