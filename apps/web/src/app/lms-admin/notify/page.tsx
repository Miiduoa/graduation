'use client';

import { FormEvent, useRef, useState } from 'react';
import Link from 'next/link';

import { RequireAdmin } from '@/components/RequireAdmin';
import { LmsAdminTabs } from '../LmsAdminTabs';
import { RichTextEditor } from '@/components/RichTextEditor';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { StateCard, type StateCardRow } from '@/components/ui/StateCard';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import styles from './notify.module.css';

type Mode = 'notification' | 'announcement';
type Scope = 'course' | 'group' | 'role';
/**
 * editing → confirm (我已核對內容) → submitting → done (server receipt) | failed (definite
 * refusal, form kept) | unknown (no reply; never resent automatically).
 */
type Step = 'edit' | 'confirm' | 'submitting' | 'done' | 'failed' | 'unknown';

const LOGS_HREF = '/lms-admin/push-logs';
const HOME_HREF = '/lms-admin';
const SCOPE_LABEL: Record<Scope, string> = {
  course: '全課程',
  group: '指定小組',
  role: '指定角色',
};
const KEEP_DRAFT = '資料未確認儲存，已保留本次填寫內容。';

export default function AdminNotifyPage() {
  const [mode, setMode] = useState<Mode>('notification');
  const [courseId, setCourseId] = useState('');
  const [title, setTitle] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [scope, setScope] = useState<Scope>('course');
  const [scopeTargetId, setScopeTargetId] = useState('');
  const [step, setStep] = useState<Step>('edit');
  const [checked, setChecked] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ count: number | null; scheduled: string | null } | null>(
    null,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const inFlight = useRef(false);

  const notice = mode === 'notification';
  const noun = notice ? '課程通知' : '課程公告';
  const body = notice ? bodyText.trim() : stripHtml(bodyHtml);
  const scheduledLabel = scheduledAt ? formatLocal(scheduledAt) : '—';

  const summary: StateCardRow[] = [
    { label: '課程', value: courseId.trim() },
    { label: '標題', value: title.trim() },
    { label: notice ? '內文' : '公告內容', value: body || '—' },
    ...(notice
      ? []
      : [
          { label: '排程發布', value: scheduledLabel },
          {
            label: '對象範圍',
            value:
              scope === 'group' && scopeTargetId.trim()
                ? `${SCOPE_LABEL.group} · ${scopeTargetId.trim()}`
                : SCOPE_LABEL[scope],
          },
        ]),
  ];

  function switchMode(next: Mode) {
    if (step !== 'edit') return;
    setMode(next);
    setFieldError(null);
  }

  function review(event: FormEvent) {
    event.preventDefault();
    if (!courseId.trim() || !title.trim()) {
      setFieldError('請輸入課程與標題');
      return;
    }
    if (!notice && scope === 'role') return;
    if (!notice && scope === 'group' && !scopeTargetId.trim()) {
      setFieldError('請輸入指定小組');
      return;
    }
    setFieldError(null);
    setChecked(false);
    setStep('confirm');
  }

  async function send() {
    if (inFlight.current || !checked) return;
    inFlight.current = true;
    setStep('submitting');
    setFailure(null);
    try {
      const supabase = getBrowserSupabase();
      if (notice) {
        const { data, error } = await supabase.rpc('notify_course_members', {
          p_course_id: courseId.trim(),
          p_title: title.trim(),
          p_body: body,
        });
        if (error) {
          setFailure(error.message);
          setStep('failed');
          return;
        }
        setReceipt({ count: typeof data === 'number' ? data : null, scheduled: null });
        setStep('done');
        return;
      }
      // RLS announcements_insert still checks the capability.
      const payload: Record<string, unknown> = {
        course_id: courseId.trim(),
        title: title.trim(),
        body,
        body_html: bodyHtml,
        visibility_scope: scope,
      };
      if (scope === 'group' && scopeTargetId.trim()) {
        payload.visibility_target_id = scopeTargetId.trim();
      }
      if (scheduledAt) payload.scheduled_at = new Date(scheduledAt).toISOString();
      const { error } = await supabase.from('announcements').insert({
        ...payload,
        author_id: (await supabase.auth.getUser()).data.user?.id,
      });
      if (error) {
        setFailure(error.message);
        setStep('failed');
        return;
      }
      setReceipt({ count: null, scheduled: scheduledAt || null });
      setStep('done');
    } catch {
      // No reply from the server: the write may or may not have landed. Never resend on our own.
      setStep('unknown');
    } finally {
      inFlight.current = false;
    }
  }

  function backToEdit() {
    setChecked(false);
    setStep('edit');
  }

  function startOver() {
    setTitle('');
    setBodyText('');
    setBodyHtml('');
    setScheduledAt('');
    setReceipt(null);
    setFailure(null);
    setChecked(false);
    setStep('edit');
  }

  return (
    <RequireAdmin>
      <LmsAdminTabs current="notify" />
      <h2>{notice ? '發送課程通知' : '發布課程公告'}</h2>

      {step === 'edit' ? (
        <div className={styles.modes} role="group" aria-label="發送類型">
          {(['notification', 'announcement'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={styles.mode}
              aria-pressed={mode === value}
              onClick={() => switchMode(value)}
            >
              {value === 'notification' ? '課程通知' : '課程公告'}
            </button>
          ))}
        </div>
      ) : null}

      {step === 'failed' ? (
        <StateCard
          kind="error"
          title={`${notice ? '發送課程通知' : '發布課程公告'}未完成`}
          message={failure || '這次變更未完成，請核對內容與目前狀態。'}
          rows={[...summary, { label: '處理狀態', value: KEEP_DRAFT }]}
          primaryAction={{ label: '返回修改', onClick: backToEdit }}
          secondaryAction={{ label: '查詢目前狀態', href: LOGS_HREF }}
        />
      ) : null}

      {step === 'unknown' ? (
        <StateCard
          kind="unknown"
          title={`${noun}結果待確認`}
          rows={[...summary, { label: '處理狀態', value: '結果尚未確認' }]}
          primaryAction={{ label: '查詢目前狀態', href: LOGS_HREF }}
          secondaryAction={{ label: '返回工作台', href: HOME_HREF }}
        />
      ) : null}

      {step === 'done' && receipt ? (
        receipt.scheduled ? (
          <StateCard
            kind="done"
            status="已排程"
            title="公告已排程"
            rows={[
              { label: '課程', value: courseId.trim() },
              { label: '公告', value: title.trim() },
              { label: '發布時間', value: formatLocal(receipt.scheduled) },
              { label: '對象', value: summary.at(-1)?.value },
            ]}
            primaryAction={{ label: '返回教學管理', href: HOME_HREF }}
            secondaryAction={{ label: '查看推播紀錄', href: LOGS_HREF }}
          />
        ) : (
          <StateCard
            kind="done"
            title={notice ? '通知已建立' : '課程公告已建立'}
            rows={[
              ...summary,
              ...(receipt.count !== null
                ? [{ label: '通知人數', value: `${receipt.count} 人` }]
                : []),
              { label: '處理狀態', value: notice ? '通知已建立' : '課程公告已建立' },
            ]}
            primaryAction={{ label: '查看紀錄', href: LOGS_HREF }}
            secondaryAction={{ label: '再寫一則', onClick: startOver }}
          />
        )
      ) : null}

      {step === 'confirm' || step === 'submitting' ? (
        <StateCard
          kind={step === 'submitting' ? 'pending' : 'confirm'}
          title={`確認${notice ? '發送課程通知' : '發布課程公告'}`}
          rows={summary}
          primaryAction={{
            label: step === 'submitting' ? '送出中…' : notice ? '發送通知' : '確認發布公告',
            onClick: () => void send(),
            disabled: !checked || step === 'submitting',
          }}
          secondaryAction={{
            label: '返回修改',
            onClick: backToEdit,
            disabled: step === 'submitting',
          }}
        >
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={checked}
              disabled={step === 'submitting'}
              onChange={(event) => setChecked(event.target.checked)}
            />
            我已核對內容
          </label>
        </StateCard>
      ) : null}

      {step === 'edit' || step === 'failed' ? (
        <form
          onSubmit={review}
          className={styles.form}
          aria-label={noun}
          hidden={step === 'failed'}
        >
          <Input
            label="課程"
            required
            inputSize="lg"
            value={courseId}
            onChange={(event) => setCourseId(event.target.value)}
            autoComplete="off"
          />
          <Input
            label="標題"
            required
            inputSize="lg"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          {notice ? (
            <Textarea
              label="內文"
              value={bodyText}
              rows={5}
              onChange={(event) => setBodyText(event.target.value)}
            />
          ) : (
            <>
              <div className={styles.field}>
                <span>公告內容</span>
                <RichTextEditor
                  value={bodyHtml}
                  onChange={setBodyHtml}
                  placeholder="輸入公告內容…"
                />
              </div>
              <div className={styles.pair}>
                <Input
                  label="排程發布"
                  type="datetime-local"
                  inputSize="lg"
                  value={scheduledAt}
                  onChange={(event) => setScheduledAt(event.target.value)}
                />
                <Select
                  label="對象範圍"
                  inputSize="lg"
                  value={scope}
                  onChange={(event) => setScope(event.target.value as Scope)}
                  options={[
                    { value: 'course', label: SCOPE_LABEL.course },
                    { value: 'group', label: SCOPE_LABEL.group },
                    { value: 'role', label: SCOPE_LABEL.role },
                  ]}
                />
              </div>
              {scope === 'group' ? (
                <Input
                  label="指定小組"
                  inputSize="lg"
                  value={scopeTargetId}
                  onChange={(event) => setScopeTargetId(event.target.value)}
                />
              ) : null}
              {scope === 'role' ? (
                <StateCard
                  kind="unavailable"
                  headingLevel={3}
                  title="指定角色發布尚未開放"
                  rows={[{ label: '服務狀態', value: '目前可選全課程或指定小組' }]}
                  primaryAction={{ label: '改為全課程', onClick: () => setScope('course') }}
                  secondaryAction={{ label: '返回工作台', href: HOME_HREF }}
                />
              ) : null}
            </>
          )}
          {fieldError ? (
            <p role="alert" className={styles.error}>
              {fieldError}
            </p>
          ) : null}
          <div className={styles.actions}>
            <Link className="btn" href={HOME_HREF}>
              取消
            </Link>
            <Button type="submit" variant="primary" disabled={!notice && scope === 'role'}>
              確認內容
            </Button>
          </div>
        </form>
      ) : null}
    </RequireAdmin>
  );
}

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatLocal(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
