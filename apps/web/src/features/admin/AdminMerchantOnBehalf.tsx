'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { NuniMerchantApplicationInput } from '@campus/shared/src/nuniMerchant';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { SummaryList } from '@/components/ui/Summary';
import kit from '@/components/ui/Kit.module.css';
import { WriteConfirmPanel, WriteResultPanel } from '@/components/writeFlow/WriteFlow';
import { WRITE_FLOW_COPY, writeFlowFailedTitle } from '@campus/shared/src/writeFlow';
import { adminError, parseSchools } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import { parseMerchantOnboarding } from './operationsApi';
import { parseOversightMerchantApplication } from './oversightApi';
import styles from './Admin.module.css';

type Draft = Omit<NuniMerchantApplicationInput, 'idempotencyKey'> & { applicantEmail: string };
const emptyDraft = (): Draft => ({
  applicantEmail: '',
  tenantId: '',
  campusId: '',
  businessKind: 'company',
  legalName: '',
  brandName: '',
  businessRegistrationNumber: '',
  foodBusinessRegistrationNumber: '',
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  locationName: '',
  operatingAddress: '',
  serviceModes: ['pickup'],
});
const businessKinds: Array<{ value: Draft['businessKind']; label: string }> = [
  { value: 'company', label: '公司' },
  { value: 'sole-proprietor', label: '商號／行號' },
  { value: 'campus-stall', label: '校園攤商或餐廳櫃位' },
  { value: 'other', label: '其他合作單位' },
];
const serviceModes = [
  { value: 'pickup', label: '外帶自取' },
  { value: 'dine-in', label: '內用' },
  { value: 'delivery', label: '外送' },
] as const;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * File a store's application for it. The application belongs to the store's
 * own Google account, so after approval the store signs in and runs it exactly
 * as if it had applied itself.
 */
export function AdminMerchantOnBehalf({
  context,
  onFiled,
  onDraftChange,
}: {
  context: string;
  /** The new application now waits in the review list. */
  onFiled: () => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [notice, setNotice] = useState('');
  const [responseError, setResponseError] = useState('');
  // 送出前先核對（R285D）；伺服器回傳申請後才顯示「正式申請已代送」（R286D）。
  const [reviewing, setReviewing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [receipt, setReceipt] = useState<Array<{ label: string; value: string }> | null>(null);
  const schools = useAdminResource('schools', context, parseSchools, open);
  const options = useMemo(
    () =>
      (schools.value ?? []).filter(
        (school) =>
          school.kind === 'tenant' &&
          !!school.tenantId &&
          (school.lifecycle === 'open' || school.lifecycle === 'provisioned'),
      ),
    [schools.value],
  );
  const tenantId = draft.tenantId;
  const parseOnboarding = useCallback(
    (value: unknown) => parseMerchantOnboarding(value, tenantId),
    [tenantId],
  );
  const onboarding = useAdminResource(
    tenantId ? `schools/${encodeURIComponent(tenantId)}/merchant-onboarding` : null,
    context,
    parseOnboarding,
    open,
  );
  const campuses = onboarding.value?.campuses ?? [];
  const mutation = useAdminMutation(context, open);
  const dirty =
    open &&
    Object.entries(draft).some(([field, value]) =>
      field === 'businessKind'
        ? value !== 'company'
        : field === 'serviceModes'
          ? (value as string[]).join() !== 'pickup'
          : typeof value === 'string' && value.trim().length > 0,
    );
  useEffect(() => {
    onDraftChange?.(dirty);
    return () => onDraftChange?.(false);
  }, [dirty, onDraftChange]);

  function update<K extends keyof Draft>(field: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  const ready =
    EMAIL.test(draft.applicantEmail.trim()) &&
    !!draft.tenantId &&
    !!draft.campusId &&
    campuses.some((campus) => campus.id === draft.campusId) &&
    draft.serviceModes.length > 0;

  async function submit() {
    if (!ready || mutation.busy) return;
    setNotice('');
    setResponseError('');
    setFailed(false);
    const optional = (value: string | undefined) => {
      const trimmed = (value ?? '').trim();
      return trimmed ? trimmed : undefined;
    };
    const result = await mutation.run('merchants/applications/on-behalf', {
      applicantEmail: draft.applicantEmail.trim(),
      tenantId: draft.tenantId,
      campusId: draft.campusId,
      businessKind: draft.businessKind,
      legalName: draft.legalName.trim(),
      brandName: draft.brandName.trim(),
      contactName: draft.contactName.trim(),
      contactEmail: draft.contactEmail.trim(),
      contactPhone: draft.contactPhone.trim(),
      locationName: draft.locationName.trim(),
      operatingAddress: draft.operatingAddress.trim(),
      serviceModes: draft.serviceModes,
      ...(optional(draft.businessRegistrationNumber)
        ? { businessRegistrationNumber: optional(draft.businessRegistrationNumber) }
        : {}),
      ...(optional(draft.foodBusinessRegistrationNumber)
        ? { foodBusinessRegistrationNumber: optional(draft.foodBusinessRegistrationNumber) }
        : {}),
    });
    if (result === undefined) {
      setReviewing(false);
      setFailed(true);
      return;
    }
    try {
      const filed = parseOversightMerchantApplication(result);
      if (filed.tenantId !== draft.tenantId) throw new Error('Unexpected application response');
      setReceipt(summaryOf(draft));
      setReviewing(false);
      setNotice(
        `已替「${filed.brandName}／${filed.locationName}」送出申請。請在上方「待審店家」核准；核准後店家用 ${draft.applicantEmail.trim()} 登入「店家」頁就能開始設定。`,
      );
      setDraft(emptyDraft());
      setOpen(false);
      onFiled();
    } catch (failure) {
      setReviewing(false);
      setFailed(true);
      setResponseError(adminError(failure));
    }
  }

  function summaryOf(value: Draft) {
    const school = options.find((item) => item.tenantId === value.tenantId);
    const campus = campuses.find((item) => item.id === value.campusId);
    return [
      { label: '店家登入信箱', value: value.applicantEmail.trim() },
      {
        label: '學校與門市',
        value: [school?.displayName, value.brandName.trim(), value.locationName.trim()]
          .filter(Boolean)
          .join(' · ') || campus?.name || '—',
      },
      {
        label: '聯絡人',
        value: [value.contactName.trim(), value.contactEmail.trim()].filter(Boolean).join(' · ') || '—',
      },
      {
        label: '服務方式',
        value: value.serviceModes
          .map((mode) => serviceModes.find((item) => item.value === mode)?.label ?? mode)
          .join('、'),
      },
    ];
  }

  return (
    <section className={styles.panel} aria-labelledby="merchant-on-behalf-heading">
      <div className={styles.stack}>
        <div className={styles.sectionIntro}>
          <h3 id="merchant-on-behalf-heading" aria-describedby="merchant-on-behalf-hint">
            代店家送出申請
          </h3>
          <span id="merchant-on-behalf-hint" className={kit.srOnly}>
            店家不方便自己填寫時，你可以替他送出申請。申請會歸在店家自己的 Google
            帳號名下，所以店家要先用那個帳號登入 nuni 一次；核准後由店家自己登入管理門市。
          </span>
        </div>
        {notice && receipt ? (
          <WriteResultPanel
            phase="done"
            headingLevel={3}
            action="代送正式申請"
            title="正式申請已代送"
            items={receipt}
            actions={[]}
            extra={<p className={styles.success}>{notice}</p>}
          />
        ) : notice ? (
          <p role="status" className={styles.success}>
            {notice}
          </p>
        ) : null}
        {open && reviewing ? (
          <WriteConfirmPanel
            headingLevel={3}
            title="確認代店家申請：聯絡與服務"
            items={summaryOf(draft)}
            confirmLabel="代送正式申請"
            busy={mutation.busy}
            onBack={() => setReviewing(false)}
            onConfirm={() => void submit()}
          />
        ) : !open ? (
          <div className={styles.actions}>
            <Button
              onClick={() => {
                setNotice('');
                setReceipt(null);
                setFailed(false);
                setOpen(true);
              }}
            >
              替店家填寫申請
            </Button>
          </div>
        ) : (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (!ready || mutation.busy) return;
              setReviewing(true);
            }}
          >
            {failed ? (
              <>
                <h4>{writeFlowFailedTitle('代店家申請：聯絡與服務')}</h4>
                <SummaryList
                  items={[
                    {
                      label: WRITE_FLOW_COPY.statusLabel,
                      value: WRITE_FLOW_COPY.failedStatus,
                      tone: 'danger',
                    },
                  ]}
                />
              </>
            ) : null}
            {mutation.error || responseError ? (
              <p role="alert" className={styles.error}>
                {mutation.error || responseError}
              </p>
            ) : null}
            <fieldset disabled={mutation.busy}>
              <legend>店家帳號與學校</legend>
              <div className={styles.formGrid}>
                <Input
                  label="店家的 Google 登入信箱"
                  type="email"
                  required
                  maxLength={200}
                  hint="店家之後用這個帳號登入管理門市，必須先登入過 nuni 一次。"
                  value={draft.applicantEmail}
                  onChange={(event) => update('applicantEmail', event.target.value)}
                />
                {schools.error ? (
                  <div className={styles.actions}>
                    <p role="alert" className={styles.error}>
                      目前讀不到學校清單。
                    </p>
                    <Button type="button" size="sm" onClick={schools.reload}>
                      重新讀取學校
                    </Button>
                  </div>
                ) : (
                  <Select
                    label="申請的學校"
                    required
                    value={draft.tenantId}
                    disabled={schools.loading}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        tenantId: event.target.value,
                        campusId: '',
                      }))
                    }
                    options={[
                      { value: '', label: schools.loading ? '正在讀取學校…' : '請選擇學校' },
                      ...options.map((school) => ({
                        value: school.tenantId!,
                        label: school.displayName,
                      })),
                    ]}
                  />
                )}
                {draft.tenantId &&
                  (onboarding.loading ? (
                    <p role="status">正在讀取這所學校的校區…</p>
                  ) : onboarding.error ? (
                    <div className={styles.actions}>
                      <p role="alert" className={styles.error}>
                        目前讀不到這所學校的校區。
                      </p>
                      <Button type="button" size="sm" onClick={onboarding.reload}>
                        重新讀取校區
                      </Button>
                    </div>
                  ) : campuses.length === 0 ? (
                    <p role="alert" className={styles.error}>
                      這所學校還沒有可供店家選擇的校區，無法送出申請。請先到該校頁面的「店家進駐」開放店家申請。
                    </p>
                  ) : (
                    <Select
                      label="校區／營運區域"
                      required
                      value={draft.campusId}
                      onChange={(event) => update('campusId', event.target.value)}
                      options={[
                        { value: '', label: '請選擇校區' },
                        ...campuses.map((campus) => ({ value: campus.id, label: campus.name })),
                      ]}
                    />
                  ))}
              </div>
            </fieldset>
            <fieldset disabled={mutation.busy}>
              <legend>營業資料</legend>
              <div className={styles.formGrid}>
                <Select
                  label="營業型態"
                  value={draft.businessKind}
                  onChange={(event) =>
                    update('businessKind', event.target.value as Draft['businessKind'])
                  }
                  options={businessKinds}
                />
                <Input
                  label="登記名稱／負責單位"
                  required
                  maxLength={200}
                  value={draft.legalName}
                  onChange={(event) => update('legalName', event.target.value)}
                />
                <Input
                  label="對外品牌名稱"
                  required
                  maxLength={200}
                  value={draft.brandName}
                  onChange={(event) => update('brandName', event.target.value)}
                />
                <Input
                  label="門市／櫃位名稱"
                  required
                  maxLength={200}
                  value={draft.locationName}
                  onChange={(event) => update('locationName', event.target.value)}
                />
                <Input
                  label="實際營業地址或校內位置"
                  required
                  minLength={3}
                  maxLength={300}
                  value={draft.operatingAddress}
                  onChange={(event) => update('operatingAddress', event.target.value)}
                />
                <Input
                  label="統一編號或商業登記號"
                  hint="無則留白"
                  minLength={3}
                  maxLength={40}
                  value={draft.businessRegistrationNumber ?? ''}
                  onChange={(event) => update('businessRegistrationNumber', event.target.value)}
                />
                <Input
                  label="食品業者登錄字號"
                  hint="不適用時留白"
                  minLength={3}
                  maxLength={60}
                  value={draft.foodBusinessRegistrationNumber ?? ''}
                  onChange={(event) => update('foodBusinessRegistrationNumber', event.target.value)}
                />
              </div>
            </fieldset>
            <fieldset disabled={mutation.busy}>
              <legend>聯絡方式</legend>
              <div className={styles.formGrid}>
                <Input
                  label="聯絡人"
                  required
                  maxLength={120}
                  value={draft.contactName}
                  onChange={(event) => update('contactName', event.target.value)}
                />
                <Input
                  label="聯絡信箱"
                  type="email"
                  required
                  maxLength={254}
                  value={draft.contactEmail}
                  onChange={(event) => update('contactEmail', event.target.value)}
                />
                <Input
                  label="聯絡電話"
                  type="tel"
                  required
                  minLength={6}
                  maxLength={30}
                  value={draft.contactPhone}
                  onChange={(event) => update('contactPhone', event.target.value)}
                />
              </div>
            </fieldset>
            <fieldset disabled={mutation.busy}>
              <legend>預計服務方式（至少選一項）</legend>
              <div className={styles.actions}>
                {serviceModes.map((mode) => (
                  <label key={mode.value} className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={draft.serviceModes.includes(mode.value)}
                      onChange={(event) =>
                        update(
                          'serviceModes',
                          event.target.checked
                            ? [...draft.serviceModes, mode.value]
                            : draft.serviceModes.filter((item) => item !== mode.value),
                        )
                      }
                    />
                    {mode.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className={styles.actions}>
              <Button type="submit" variant="primary" disabled={!ready || mutation.busy}>
                {WRITE_FLOW_COPY.reviewContent}
              </Button>
              <Button
                type="button"
                disabled={mutation.busy}
                onClick={() => {
                  if (dirty && !window.confirm('確定要捨棄這份還沒送出的申請嗎？')) return;
                  setDraft(emptyDraft());
                  setResponseError('');
                  setOpen(false);
                }}
              >
                取消
              </Button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
