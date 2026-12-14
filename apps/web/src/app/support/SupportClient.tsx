'use client';

/**
 * 支援 (Figma M56): shortcuts into real flows, a support request that goes through the same
 * backend as the app's feedback (`submitProductFeedback`, idempotent per request id), then the
 * policy and data-rights pages. Success is shown only with the server's receipt id.
 */
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { httpsCallable } from 'firebase/functions';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { SiteShell } from '@/components/SiteShell';
import { CampusIcon } from '@/components/CampusIcon';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { Button, buttonClassName } from '@/components/ui/Button';
import { Select, Textarea } from '@/components/ui/Input';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { SectionHeading } from '@/components/ui/Headings';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { getAuth, getFunctionsInstance } from '@/lib/firebase';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { SupportQuestions } from './SupportQuestions';
import { SupportRequest } from './SupportRequest';
import styles from './support.module.css';

export const SUPPORT_ISSUE_TYPES = [
  '功能操作',
  '閃退／當機',
  '介面問題',
  '效能緩慢',
  '資料錯誤',
  '功能建議',
  '其他',
] as const;
type IssueType = (typeof SUPPORT_ISSUE_TYPES)[number];
type FeedbackType = 'bug' | 'feature' | 'improvement' | 'other';
type Receipt = { ok: true; feedbackId: string; reused: boolean };
type Outcome = { kind: 'done'; id: string } | { kind: 'unknown' } | null;

const feedbackTypeFor = (issue: IssueType): FeedbackType =>
  issue === '功能建議' ? 'feature' : issue === '其他' ? 'other' : 'bug';

function newRequestId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

export function SupportClient() {
  const { user, loading } = useAuth();
  const selection = useOptionalSelectedSchool();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const href = (path: string) => campusServiceHref(path, campusSearch);
  const schoolId = selection?.selectedSchoolId ?? '';
  const scope = `${user?.uid ?? ''}:${schoolId}`;
  const currentScope = useRef(scope);
  useEffect(() => {
    currentScope.current = scope;
  }, [scope]);

  const [issue, setIssue] = useState<IssueType>('功能操作');
  const [description, setDescription] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  // Signed-in users can still send screenshots: the email draft (with attachments) opens on demand.
  const [emailDraft, setEmailDraft] = useState(false);
  const request = useRef<{ id: string; fingerprint: string } | null>(null);

  useEffect(() => {
    // A new account or campus never inherits the previous draft or receipt.
    request.current = null;
    setOutcome(null);
    setDescription('');
    setFieldError('');
    setEmailDraft(false);
    // A send from the previous scope cannot clear busy (its result is dropped), so release it here.
    setBusy(false);
  }, [scope]);

  const dirty = description.trim().length > 0 && outcome?.kind !== 'done';
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  const submit = async () => {
    if (busy || !user) return;
    if (!schoolId) {
      // Never a silent no-op: the request needs a campus to route to.
      setFieldError('請先選擇學校後再送出');
      return;
    }
    if (!description.trim()) {
      setFieldError('請描述發生的狀況');
      return;
    }
    const requestedScope = scope;
    const draft = {
      schoolId,
      kind: 'general' as const,
      feedbackType: feedbackTypeFor(issue),
      title: `支援請求：${issue}`,
      description: description.trim(),
      rating: 0,
      contactEmail: user.email?.trim() || null,
    };
    const fingerprint = JSON.stringify(draft);
    // The same content keeps the same request id, so a retry cannot create a second request.
    if (request.current?.fingerprint !== fingerprint)
      request.current = { id: newRequestId(), fingerprint };
    const current = () =>
      currentScope.current === requestedScope && getAuth()?.currentUser?.uid === user.uid;
    setBusy(true);
    setFieldError('');
    try {
      const call = httpsCallable<typeof draft & { requestId: string }, Receipt>(
        getFunctionsInstance(),
        'submitProductFeedback',
      );
      const response = await call({ ...draft, requestId: request.current.id });
      const receipt = response.data;
      if (receipt?.ok !== true || typeof receipt.feedbackId !== 'string' || !receipt.feedbackId.trim())
        throw new Error('Support receipt not confirmed');
      if (current()) setOutcome({ kind: 'done', id: receipt.feedbackId });
    } catch {
      if (current()) setOutcome({ kind: 'unknown' });
    } finally {
      if (current()) setBusy(false);
    }
  };

  const reset = () => {
    request.current = null;
    setDescription('');
    setIssue('功能操作');
    setOutcome(null);
  };

  let form: ReactNode;
  if (loading) form = <StatusView kind="loading" size="inline" title="正在確認帳號" />;
  else if (!user)
    form = (
      <SignInPrompt>
        <StatusView
          kind="unavailable"
          size="inline"
          title="登入後送出支援請求"
          action={{ label: '登入', href: href('/login?returnUrl=%2Fsupport') }}
        />
      </SignInPrompt>
    );
  else if (outcome?.kind === 'done')
    form = (
      <SummaryCard title="支援請求已送出" items={[{ label: '編號', value: outcome.id }]} as="div">
        <Button variant="default" size="action" onClick={reset}>
          返回支援
        </Button>
      </SummaryCard>
    );
  else if (outcome?.kind === 'unknown')
    form = (
      <SummaryCard
        title="尚未確認支援請求已送出"
        as="div"
        items={[
          { label: '狀態', value: '內容已保留，請確認網路後重試', tone: 'warning' },
          { label: '電子郵件', value: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> },
        ]}
      >
        <div className={styles.actions}>
          <Button variant="default" size="action" onClick={() => setOutcome(null)}>
            繼續編輯
          </Button>
          <Button variant="primary" size="action" loading={busy} onClick={() => void submit()}>
            重試提交
          </Button>
        </div>
      </SummaryCard>
    );
  else
    form = (
      <form
        className={styles.form}
        aria-label="聯絡支援"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Select
          label="問題類型"
          inputSize="xl"
          value={issue}
          disabled={busy}
          options={SUPPORT_ISSUE_TYPES.map((value) => ({ value, label: value }))}
          onChange={(event) => setIssue(event.target.value as IssueType)}
        />
        <Textarea
          label="問題說明"
          placeholder="描述發生的狀況"
          rows={5}
          value={description}
          disabled={busy}
          error={fieldError || undefined}
          aria-describedby="support-description-hint"
          onChange={(event) => {
            setFieldError('');
            setDescription(event.target.value);
          }}
        />
        <span id="support-description-hint" className={styles.srOnly}>
          請勿填入密碼、付款卡號或驗證碼
        </span>
        <Button type="submit" variant="primary" size="action" fullWidth loading={busy} disabled={busy}>
          建立支援請求
        </Button>
      </form>
    );

  return (
    <SiteShell title="支援">
      <div className={styles.page}>
        <SummaryCard title="先處理目前的問題" as="section">
          <div className={styles.shortcuts}>
            <Link
              className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
              href={href('/login?reconnect=school')}
            >
              無法登入 TronClass
            </Link>
            {user ? (
              <Link
                className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
                href={href('/classroom')}
              >
                核對作業是否繳交
              </Link>
            ) : null}
            {user ? (
              <Link
                className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
                href={href('/orders')}
              >
                查看訂單處理狀態
              </Link>
            ) : null}
          </div>
        </SummaryCard>

        <SupportQuestions />

        {!loading && !user ? (
          // Signed-out visitors can still reach support: an email draft (with attachments) they send
          // themselves, next to the sign-in route for the tracked request form.
          <div className={styles.page}>
            <SupportRequest />
            {form}
          </div>
        ) : (
          <>
            <section id="support-form" aria-labelledby="support-contact" className={styles.page}>
              <SectionHeading id="support-contact" title="聯絡支援" />
              {form}
              {!loading && !emailDraft ? (
                <Button variant="default" size="action" onClick={() => setEmailDraft(true)}>
                  改用電子郵件附上畫面
                </Button>
              ) : null}
            </section>
            {!loading && emailDraft ? <SupportRequest headingId="support-email" title="以電子郵件附上畫面" /> : null}
          </>
        )}

        <section aria-labelledby="support-docs" className={styles.page}>
          <SectionHeading id="support-docs" title="說明" />
          <EntryGroup label="說明">
            <EntryRow href="/privacy" name="隱私權政策" icon={<CampusIcon name="profile" />} />
            <EntryRow href="/terms" name="服務條款" icon={<CampusIcon name="announcements" />} />
            <EntryRow href="/privacy/requests" name="個人資料申請" icon={<CampusIcon name="import" />} />
            <EntryRow href="/account-deletion/status" name="刪除進度" icon={<CampusIcon name="search" />} />
            <EntryRow href="/unsubscribe" name="通知與行銷退訂" icon={<CampusIcon name="bell" />} />
            <EntryRow href="/refunds" name="退款政策" icon={<CampusIcon name="orders" />} />
            <EntryRow href="/licenses" name="素材與授權" icon={<CampusIcon name="announcements" />} />
          </EntryGroup>
        </section>
      </div>
    </SiteShell>
  );
}
