'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { SummaryList } from '@/components/ui/Summary';
import { adminError, adminRequest } from './api';
import { parseSchoolApplication } from './reviewApi';
import styles from './Admin.module.css';

const TENANT_ID = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/;
const EMAIL_DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** People paste a whole address or a link; the school only needs the domain. */
function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^.*@/, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
}

type Draft = {
  displayName: string;
  tenantId: string;
  emailDomain: string;
  contactName: string;
  contactEmail: string;
};
const emptyDraft: Draft = {
  displayName: '',
  tenantId: '',
  emailDomain: '',
  contactName: '',
  contactEmail: '',
};

/**
 * Add a school without waiting for someone to apply. The school record is
 * created right away; assigning its administrator and opening it happen on the
 * school's own page, exactly like a school that came in through an application.
 */
export function AdminSchoolCreate({
  context,
  disabled,
  onCreated,
  onCancel,
  onReview,
  onDraftChange,
}: {
  context: string;
  disabled: boolean;
  onCreated: (tenantId: string, displayName: string) => void;
  onCancel: () => void;
  /** Open the application that was filed but could not be approved in one go. */
  onReview?: (applicationId: string) => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // R188 edit → R189 review (「我已核對內容」) → send. R193: the answer could not be confirmed.
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [reviewed, setReviewed] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  // Filed but not yet approved: retry only the approval, never file a second copy.
  const [filed, setFiled] = useState<{ id: string; signature: string } | null>(null);
  const pending = useRef(false);
  const keys = useRef({ submit: '', approve: '', signature: '' });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const dirty = busy || Object.values(draft).some((value) => value.trim());
  useEffect(() => {
    onDraftChange?.(dirty);
  }, [dirty, onDraftChange]);
  useEffect(() => () => onDraftChange?.(false), [onDraftChange]);

  const tenantId = draft.tenantId.trim().toLowerCase();
  const emailDomain = normalizeDomain(draft.emailDomain);
  const contactEmail = draft.contactEmail.trim().toLowerCase();
  const problems = {
    displayName: draft.displayName.trim().length >= 2 ? '' : '學校名稱至少 2 個字。',
    tenantId: TENANT_ID.test(tenantId) ? '' : '用 2 到 64 個小寫英文、數字或連字號，例如 pu。',
    emailDomain: EMAIL_DOMAIN.test(emailDomain)
      ? ''
      : '請填學校信箱 @ 後面的部分，例如 pu.edu.tw。',
    contactName: draft.contactName.trim() ? '' : '請填寫校方聯絡人。',
    contactEmail: EMAIL.test(contactEmail) ? '' : '請填寫正確的聯絡信箱。',
  };
  const valid = Object.values(problems).every((problem) => !problem);
  const [touched, setTouched] = useState(false);
  const signature = JSON.stringify([
    draft.displayName.trim(),
    tenantId,
    emailDomain,
    draft.contactName.trim(),
    contactEmail,
  ]);

  function field(name: keyof Draft) {
    return {
      value: draft[name],
      disabled: busy || disabled,
      error: touched ? problems[name] || undefined : undefined,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        setDraft((current) => ({ ...current, [name]: event.target.value })),
    };
  }

  function review() {
    setTouched(true);
    if (!valid || disabled) return;
    setError('');
    setUnconfirmed(false);
    setReviewed(false);
    setStep('review');
  }

  async function submit() {
    setTouched(true);
    if (!valid || !reviewed || step !== 'review' || pending.current || disabled) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setUnconfirmed(false);
    if (keys.current.signature !== signature)
      keys.current = {
        submit: `web-school-${crypto.randomUUID()}`,
        approve: `web-school-${crypto.randomUUID()}`,
        signature,
      };
    let applicationId = filed?.signature === signature ? filed.id : '';
    try {
      if (!applicationId) {
        const application = parseSchoolApplication(
          await adminRequest('school-applications', context, {
            displayName: draft.displayName.trim(),
            proposedTenantId: tenantId,
            proposedEmailDomain: emailDomain,
            contactName: draft.contactName.trim(),
            contactEmail,
            justification: `平台營運人員手動新增學校：${draft.displayName.trim()}。`,
            idempotencyKey: keys.current.submit,
          }),
        );
        applicationId = application.id;
        if (live.current) setFiled({ id: applicationId, signature });
      }
      const approved = parseSchoolApplication(
        await adminRequest(
          `school-applications/${encodeURIComponent(applicationId)}/decision`,
          context,
          {
            decision: 'approve',
            reason: '平台營運人員手動新增學校。',
            idempotencyKey: keys.current.approve,
          },
        ),
      );
      if (approved.state !== 'approved' || !approved.tenantId)
        throw new Error('Unexpected school response');
      if (!live.current) return;
      onDraftChange?.(false);
      onCreated(approved.tenantId, approved.displayName);
    } catch (failure) {
      if (!live.current) return;
      const unknown = failure instanceof Error && failure.message === 'Unexpected school response';
      setUnconfirmed(unknown);
      setError(
        unknown ? '無法確認學校是否建立完成，請到「學校」列表重新讀取。' : adminError(failure),
      );
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }

  const stuck = !!filed && filed.signature === signature && !!error;
  const invalid = touched && !valid;
  const summary = [
    { label: '學校名稱', value: draft.displayName.trim() },
    { label: '學校代號', value: tenantId },
    { label: '學校信箱網域', value: emailDomain },
    { label: '校方聯絡人', value: draft.contactName.trim() },
    { label: '聯絡信箱', value: contactEmail },
  ];

  return (
    <section className={styles.panel} aria-labelledby="school-create-heading">
      <form
        className={styles.stack}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (step === 'edit') review();
          else void submit();
        }}
      >
        <h2 id="school-create-heading">
          {unconfirmed
            ? '確認學校建立結果'
            : stuck
              ? '申請已送出，尚未核准'
              : error
                ? '新增學校未完成'
                : step === 'review'
                  ? '確認新增學校'
                  : invalid
                    ? '請修正學校資料'
                    : '新增學校'}
        </h2>
        {step === 'edit' ? (
          <div className={styles.formGrid}>
            <Input label="學校名稱" required maxLength={100} {...field('displayName')} />
            <Input
              label="學校代號"
              required
              maxLength={64}
              autoCapitalize="none"
              spellCheck={false}
              {...field('tenantId')}
            />
            <Input
              label="學校信箱網域"
              required
              maxLength={200}
              autoCapitalize="none"
              spellCheck={false}
              {...field('emailDomain')}
            />
            <Input label="校方聯絡人" required maxLength={100} {...field('contactName')} />
            <Input
              label="聯絡信箱"
              required
              type="text"
              inputMode="email"
              maxLength={200}
              {...field('contactEmail')}
            />
          </div>
        ) : (
          <div className={styles.stack} data-testid="school-create-review">
            <SummaryList items={unconfirmed ? summary.slice(0, 2) : summary} />
            {unconfirmed ? (
              <SummaryList items={[{ label: '處理狀態', value: '結果尚未確認', tone: 'warning' }]} />
            ) : stuck ? (
              <SummaryList
                items={[
                  { label: '已確認', value: '學校申請已送出' },
                  { label: '待完成', value: '核准申請並建立待開通學校', tone: 'warning' },
                ]}
              />
            ) : error ? (
              <SummaryList
                items={[
                  {
                    label: '處理狀態',
                    value: '資料未確認儲存，已保留本次填寫內容。',
                    tone: 'danger',
                  },
                ]}
              />
            ) : (
              <SummaryList
                items={[
                  {
                    label: '建立後的限制',
                    value: '學校代號建立後無法修改。填寫聯絡人資料不會授予學校管理權限。',
                  },
                ]}
              />
            )}
            {!unconfirmed && (
              <label className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={reviewed}
                  disabled={busy || disabled}
                  onChange={(event) => setReviewed(event.target.checked)}
                />
                我已核對內容
              </label>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.actions}>
          {step === 'edit' ? (
            <Button type="submit" variant="primary" disabled={busy || disabled}>
              核對內容
            </Button>
          ) : unconfirmed ? null : (
            <Button type="submit" variant="primary" disabled={busy || disabled || !reviewed}>
              {busy ? '建立中…' : '建立學校'}
            </Button>
          )}
          {stuck && onReview && (
            <Button type="button" disabled={busy} onClick={() => onReview(filed.id)}>
              到學校申請處理
            </Button>
          )}
          {step === 'review' && !busy && !stuck && !unconfirmed && (
            <Button
              type="button"
              onClick={() => {
                setStep('edit');
                setReviewed(false);
                setError('');
              }}
            >
              返回修改
            </Button>
          )}
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
            {unconfirmed ? '返回學校列表' : '取消'}
          </Button>
        </div>
      </form>
    </section>
  );
}
