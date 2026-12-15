'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard, SummaryList, type SummaryItem } from '@/components/ui/Summary';
import { ADMIN_ANNOUNCEMENTS_HREF } from '@/lib/adminNav';
import {
  adminError,
  adminRequest,
  parseProxy,
  parseSchool,
  schoolModuleIds as moduleIds,
  schoolModuleLabels as moduleLabels,
  type AdminSchool,
} from './api';
import { operatorInvitesDoor } from './AdminSchoolInvites';
import { AdminSchoolPeople, operatorPeopleTransport } from './AdminSchoolPeople';
import { AdminSchoolStoreOnboarding } from './AdminSchoolStoreOnboarding';
import { useOpsCapabilities } from './capabilities';
import { useAdminMutation, useAdminResource } from './hooks';
import { createPeopleParser } from './oversightApi';
import styles from './Admin.module.css';

export const lifecycleLabels: Record<AdminSchool['lifecycle'], string> = {
  pending: '申請中',
  provisioned: '待開通',
  open: '已開通',
  suspended: '已關閉',
  rejected: '已拒絕',
};
const DEFAULT_OPEN_REASON = '已確認學校管理員與服務設定，開通學校。';
type LifecycleAction = 'open' | 'suspend' | 'reopen';
const lifecycleCopy: Record<
  LifecycleAction,
  {
    heading: string;
    warning: string;
    confirm: string;
    done: string;
    receipt: string;
    failed: string;
    change: string;
  }
> = {
  open: {
    heading: '確認開通學校',
    receipt: '學校已開通',
    failed: '開通學校未完成',
    change: '待開通 → 已開通',
    warning: '開通後，學生可以在選校目錄找到這所學校，校方人員可以開始使用已勾選的服務。',
    confirm: '確定開通學校',
    done: '學校已開通。',
  },
  suspend: {
    heading: '確認關閉學校',
    receipt: '學校已關閉',
    failed: '關閉學校未完成',
    change: '已開通 → 已關閉',
    warning: '關閉後，學生無法在選校目錄找到這所學校，請假、證件與點餐也會一併停止。',
    confirm: '確定關閉學校',
    done: '學校已關閉。',
  },
  reopen: {
    heading: '確認重新開通學校',
    receipt: '學校已重新開通',
    failed: '重新開通學校未完成',
    change: '已關閉 → 已開通',
    warning: '重新開通後，學生可以再次在選校目錄找到這所學校，校方人員與原本勾選的服務會恢復可用。',
    confirm: '確定重新開通學校',
    done: '學校已重新開通。',
  },
};

function clock(value: string) {
  return new Date(value).toLocaleTimeString('zh-TW', { hour12: false });
}

/** 「12/11 10:15」 */
function shortDateTime(value: string | number) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const PROXY_MINUTES = 15;
type ProxyKind = 'start' | 'extend' | 'end';
type ProxyFlow =
  | { kind: ProxyKind; phase: 'review' }
  | { kind: ProxyKind; phase: 'done'; expiresAt: string }
  | { kind: ProxyKind; phase: 'failed'; message: string };
const proxyCopy: Record<
  ProxyKind,
  { review: string; confirm: string; done: string; failed: string }
> = {
  start: {
    review: '確認開始學校代操作',
    confirm: '確認開始代操作',
    done: '學校代操作已開始',
    failed: '開始學校代操作未完成',
  },
  extend: {
    review: '延長代操作',
    confirm: '確認延長',
    done: '代操作已延長',
    failed: '延長代操作未完成',
  },
  end: {
    review: '結束代操作',
    confirm: '確認結束代操作',
    done: '代操作已結束',
    failed: '結束代操作未完成',
  },
};

/**
 * Everything about one school on one page: where it stands, who runs it,
 * what it offers, and the single place to open or close it.
 */
export function AdminSchoolDetail({
  school,
  context,
  suspended,
  onChanged,
  onClose,
  onAudit,
  onDraftChange,
}: {
  school: AdminSchool;
  context: string;
  suspended: boolean;
  onChanged: () => void;
  onClose: () => void;
  onAudit?: (tenantId: string, schoolName: string) => void;
  onDraftChange?: (tenantId: string, dirty: boolean) => void;
}) {
  const tenantId = school.tenantId!;
  const base = `schools/${encodeURIComponent(tenantId)}`;
  const isOpen = school.lifecycle === 'open';
  const parseSession = useCallback((value: unknown) => parseProxy(value, tenantId), [tenantId]);
  const proxy = useAdminResource(`${base}/proxy`, context, parseSession, !suspended && isOpen);
  const parsePeople = useMemo(() => createPeopleParser(tenantId), [tenantId]);
  const people = useAdminResource(
    `people?tenantId=${encodeURIComponent(tenantId)}`,
    context,
    parsePeople,
    !suspended,
  );
  const peopleTransport = useMemo(
    () => operatorPeopleTransport(tenantId, context),
    [tenantId, context],
  );
  const mutation = useAdminMutation(context, !suspended);
  const capabilities = useOpsCapabilities();
  const canReopen = capabilities.has('school-reopen');
  const canHoldRoles = capabilities.has('school-invites');
  const invitesDoor = useMemo(
    () => (canHoldRoles ? operatorInvitesDoor(tenantId) : undefined),
    [canHoldRoles, tenantId],
  );
  const [now, setNow] = useState(() => Date.now());
  const [displayName, setDisplayName] = useState(school.displayName);
  const [description, setDescription] = useState(school.description);
  const [modules, setModules] = useState(school.modules);
  const [savedProfile, setSavedProfile] = useState({
    displayName: school.displayName,
    description: school.description,
  });
  const [savedModules, setSavedModules] = useState(school.modules);
  const [peopleDirty, setPeopleDirty] = useState(false);
  const [storesDirty, setStoresDirty] = useState(false);
  const profileDirty =
    displayName !== savedProfile.displayName || description !== savedProfile.description;
  const modulesDirty = moduleIds.some((id) => modules[id] !== savedModules[id]);
  const hasUnsavedChanges = profileDirty || modulesDirty;
  const dirty = hasUnsavedChanges || peopleDirty || storesDirty;
  useEffect(() => {
    onDraftChange?.(tenantId, dirty);
    return () => onDraftChange?.(tenantId, false);
  }, [tenantId, dirty, onDraftChange]);
  const [action, setAction] = useState<LifecycleAction | null>(null);
  const [checkingOpen, setCheckingOpen] = useState(false);
  const checkingOpenRef = useRef(false);
  const [reason, setReason] = useState('');
  // R211/R215/R219: the change is sent only after 「我已核對內容」.
  const [reviewed, setReviewed] = useState(false);
  // R212/R216/R220: shown only after the server returns the new tenant state.
  const [receipt, setReceipt] = useState<{ action: LifecycleAction; reason: string } | null>(
    null,
  );
  // R222: the server-side check found no active school administrator.
  const [blockedNoAdmin, setBlockedNoAdmin] = useState(false);
  // The server answered, but not with the expected tenant state: the change may have happened.
  const [lifecycleUnknown, setLifecycleUnknown] = useState(false);
  const [notice, setNotice] = useState('');
  const [responseError, setResponseError] = useState('');
  useEffect(() => {
    if (!proxy.value || proxy.value.ended) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [proxy.value]);
  const proxyActive =
    !proxy.loading &&
    !!proxy.value &&
    !proxy.value.ended &&
    Date.parse(proxy.value.expiresAt) > now;
  const canEdit = !isOpen || proxyActive;
  const stillCanEdit = () =>
    !isOpen ||
    (!!proxy.value && !proxy.value.ended && Date.parse(proxy.value.expiresAt) > Date.now());
  const adminsKnown = !people.loading && !people.error && !!people.value;
  const hasRoleAdmin = adminsKnown && people.value!.hasRoleAdmin;
  const enabledModules = moduleIds.filter((id) => savedModules[id]).map((id) => moduleLabels[id]);

  const [proxyFlow, setProxyFlow] = useState<ProxyFlow | null>(null);
  const proxyExpired =
    !proxy.loading &&
    !!proxy.value &&
    !proxy.value.ended &&
    Date.parse(proxy.value.expiresAt) <= now;

  async function proxyAction(kind: ProxyKind) {
    setNotice('');
    setResponseError('');
    const result = await mutation.run(`${base}/proxy/${kind}`, {}, false);
    if (result === undefined) {
      setProxyFlow({ kind, phase: 'failed', message: '代操作狀態未確認，請重新確認後再試。' });
      return;
    }
    try {
      const confirmed = parseProxy(result, tenantId);
      proxy.reload();
      setProxyFlow({ kind, phase: 'done', expiresAt: confirmed.expiresAt });
    } catch (error) {
      setProxyFlow({ kind, phase: 'failed', message: adminError(error) });
    }
  }

  const proxyScopeItems: SummaryItem[] = [
    { label: '學校', value: savedProfile.displayName },
    { label: '學校代號', value: tenantId },
  ];
  function proxyItems(kind: ProxyKind): SummaryItem[] {
    if (kind === 'start')
      return [
        ...proxyScopeItems,
        { label: '可修改範圍', value: '學校資料、服務設定與校方人員' },
        { label: '期限', value: `${PROXY_MINUTES} 分鐘` },
      ];
    if (kind === 'extend') {
      const current = proxy.value ? Date.parse(proxy.value.expiresAt) : NaN;
      return [
        ...proxyScopeItems,
        { label: '目前到期時間', value: Number.isFinite(current) ? shortDateTime(current) : '—' },
        {
          label: '延長後',
          value: Number.isFinite(current)
            ? shortDateTime(current + PROXY_MINUTES * 60_000)
            : '—',
        },
      ];
    }
    return [...proxyScopeItems, { label: '結束後', value: '學校資料恢復唯讀' }];
  }

  function renderProxyFlow(flow: ProxyFlow) {
    const copy = proxyCopy[flow.kind];
    if (flow.phase === 'review')
      return (
        <ReviewConfirm
          key={flow.kind}
          title={copy.review}
          items={proxyItems(flow.kind)}
          checkLabel={flow.kind === 'start' ? '已核對學校與代操作範圍' : '我已核對內容'}
          confirmLabel={copy.confirm}
          confirmVariant={flow.kind === 'end' ? 'danger' : 'primary'}
          busy={mutation.busy}
          onConfirm={() => void proxyAction(flow.kind)}
          backLabel="返回"
          onBack={() => setProxyFlow(null)}
        />
      );
    if (flow.phase === 'done')
      return (
        <WriteResult
          kind="done"
          title={copy.done}
          items={[
            ...proxyScopeItems,
            flow.kind === 'end'
              ? { label: '結束後', value: '學校資料恢復唯讀' }
              : { label: '到期時間', value: shortDateTime(flow.expiresAt) },
            { label: '處理狀態', value: copy.done },
          ]}
          primary={{ label: '完成', onClick: () => setProxyFlow(null) }}
        />
      );
    return (
      <WriteResult
        kind="failed"
        title={copy.failed}
        items={[...proxyItems(flow.kind), { label: '處理狀態', value: '未完成', tone: 'danger' }]}
        message={mutation.error || flow.message}
        primary={{
          label: '查詢目前狀態',
          onClick: () => {
            setProxyFlow(null);
            proxy.reload();
          },
        }}
        secondary={{ label: '返回', onClick: () => setProxyFlow(null) }}
      />
    );
  }

  async function save(kind: 'profile' | 'modules') {
    if (!stillCanEdit() || mutation.busy || (kind === 'profile' ? !profileDirty : !modulesDirty))
      return;
    setNotice('');
    setResponseError('');
    const result = await mutation.run(
      `${base}/${kind}`,
      kind === 'profile'
        ? { displayName: displayName.trim(), description: description.trim() }
        : modules,
    );
    if (result === undefined) return;
    try {
      const updated = parseSchool(result);
      if (updated.tenantId !== tenantId) throw new Error('Unexpected school response');
      if (kind === 'profile') {
        setSavedProfile({ displayName: updated.displayName, description: updated.description });
        setDisplayName(updated.displayName);
        setDescription(updated.description);
      } else {
        setSavedModules(updated.modules);
        setModules(updated.modules);
      }
      setNotice(kind === 'profile' ? '學校資料已儲存。' : '服務設定已儲存。');
      onChanged();
    } catch (error) {
      setResponseError(adminError(error));
    }
  }

  async function changeLifecycle() {
    if (
      !action ||
      !reviewed ||
      lifecycleUnknown ||
      reason.trim().length < 5 ||
      checkingOpenRef.current ||
      mutation.busy
    )
      return;
    setNotice('');
    setResponseError('');
    setBlockedNoAdmin(false);
    setLifecycleUnknown(false);
    setReceipt(null);
    if (action === 'open') {
      if (!hasRoleAdmin) return;
      // The list on screen is a preview; confirm against the server right before opening.
      checkingOpenRef.current = true;
      setCheckingOpen(true);
      try {
        const latest = await adminRequest(
          `people?tenantId=${encodeURIComponent(tenantId)}`,
          context,
        );
        if (!parsePeople(latest).hasRoleAdmin) {
          setResponseError('這所學校目前沒有有效的學校管理員，請先新增再開通。');
          setBlockedNoAdmin(true);
          people.reload();
          return;
        }
      } catch (failure) {
        setResponseError(adminError(failure));
        return;
      } finally {
        checkingOpenRef.current = false;
        setCheckingOpen(false);
      }
    }
    const result = await mutation.run(`${base}/${action}`, { reason: reason.trim() });
    if (result === undefined) return;
    if (
      !result ||
      typeof result !== 'object' ||
      !('tenantId' in result) ||
      result.tenantId !== tenantId ||
      !('tenantState' in result) ||
      result.tenantState !== (action === 'suspend' ? 'suspended' : 'open')
    ) {
      setResponseError('無法確認操作結果，請重新讀取學校狀態。');
      // A well-formed answer for this school that still names the old state means the change
      // did not happen; anything else leaves the outcome open and must not be resent blindly.
      const statedOtherwise =
        !!result &&
        typeof result === 'object' &&
        'tenantId' in result &&
        result.tenantId === tenantId &&
        'tenantState' in result &&
        typeof result.tenantState === 'string';
      setLifecycleUnknown(!statedOtherwise);
      return;
    }
    setNotice(lifecycleCopy[action].done);
    setReceipt({ action, reason: reason.trim() });
    setAction(null);
    setReason('');
    setReviewed(false);
    onChanged();
    proxy.reload();
  }

  const schoolRows = [
    { label: '學校', value: savedProfile.displayName },
    { label: '學校代號', value: tenantId },
  ];
  const lifecycleFailure = action ? mutation.error || responseError : '';
  const lifecycleForm = action ? (
    <form
      className={styles.confirmForm}
      onSubmit={(event) => {
        event.preventDefault();
        void changeLifecycle();
      }}
    >
      <h4>{lifecycleCopy[action].heading}</h4>
      <SummaryList
        items={[...schoolRows, { label: '狀態變更', value: lifecycleCopy[action].change }]}
      />
      <p className={styles.notice}>
        {lifecycleCopy[action].warning}
        {action === 'suspend' &&
          (canReopen
            ? '之後需要恢復時，可以在這一頁重新開通。'
            : '這個動作目前無法復原：關閉之後不能重新開通。')}
      </p>
      <Textarea
        label="操作原因"
        required
        minLength={5}
        maxLength={1000}
        value={reason}
        hint="至少 5 個字，會記入操作紀錄。"
        disabled={mutation.busy}
        onChange={(event) => {
          setReason(event.target.value);
          setReviewed(false);
        }}
      />
      {lifecycleFailure && lifecycleUnknown ? (
        <div className={styles.stack} data-testid="lifecycle-unknown">
          <h5>確認學校狀態</h5>
          <SummaryList
            items={[{ label: '處理狀態', value: '結果尚未確認', tone: 'warning' }]}
          />
          <div className={styles.actions}>
            <Button
              type="button"
              onClick={() => {
                setAction(null);
                setReason('');
                setReviewed(false);
                setLifecycleUnknown(false);
                setResponseError('');
                onChanged();
                proxy.reload();
              }}
            >
              重新讀取學校狀態
            </Button>
          </div>
        </div>
      ) : lifecycleFailure && !blockedNoAdmin ? (
        <div className={styles.stack} data-testid="lifecycle-failed">
          <h5 className={styles.failureTitle}>{lifecycleCopy[action].failed}</h5>
          <SummaryList
            items={[
              { label: '處理狀態', value: '資料未確認儲存，已保留本次填寫內容。', tone: 'danger' },
            ]}
          />
        </div>
      ) : null}
      <label className={styles.checkbox}>
        <input
          type="checkbox"
          checked={reviewed}
          disabled={mutation.busy || reason.trim().length < 5}
          onChange={(event) => setReviewed(event.target.checked)}
        />
        我已核對內容
      </label>
      <div className={styles.actions}>
        <Button
          variant={action === 'suspend' ? 'danger' : 'primary'}
          type="submit"
          disabled={
            mutation.busy ||
            checkingOpen ||
            lifecycleUnknown ||
            !reviewed ||
            reason.trim().length < 5 ||
            (action === 'open' && !hasRoleAdmin)
          }
        >
          {mutation.busy || checkingOpen ? '處理中…' : lifecycleCopy[action].confirm}
        </Button>
        <Button
          type="button"
          disabled={mutation.busy}
          onClick={() => {
            setAction(null);
            setReason('');
            setReviewed(false);
            setBlockedNoAdmin(false);
            setLifecycleUnknown(false);
          }}
        >
          取消
        </Button>
      </div>
    </form>
  ) : null;

  const startAction = (next: LifecycleAction, initialReason = '') => {
    setAction(next);
    setReason(initialReason);
    setReviewed(false);
    setReceipt(null);
    setBlockedNoAdmin(false);
    setLifecycleUnknown(false);
    setNotice('');
    setResponseError('');
  };

  return (
    <div className={styles.stack}>
      <div>
        <button type="button" className={styles.linkButton} onClick={onClose}>
          ← 所有學校
        </button>
      </div>
      <section className={styles.panel} aria-labelledby="school-detail-heading">
        <fieldset className={styles.fieldset} disabled={suspended}>
          <div className={styles.stack}>
            <div className={styles.schoolHeader}>
              <div className={styles.sectionIntro}>
                <h2 id="school-detail-heading">{savedProfile.displayName}</h2>
                <p className={styles.muted}>
                  {[tenantId, school.emailDomain].filter(Boolean).join(' · ')}
                </p>
              </div>
              <span className={styles.badge} data-state={school.lifecycle}>
                {lifecycleLabels[school.lifecycle]}
              </span>
            </div>

            {(mutation.error && proxyFlow?.phase !== 'failed') || responseError ? (
              <p role="alert" className={styles.error}>
                {mutation.error || responseError}
              </p>
            ) : null}
            {receipt ? (
              <section
                role="status"
                className={styles.receipt}
                aria-labelledby="school-lifecycle-receipt"
              >
                <h3 id="school-lifecycle-receipt">{lifecycleCopy[receipt.action].receipt}</h3>
                <SummaryList
                  items={[
                    ...schoolRows,
                    { label: '狀態變更', value: lifecycleCopy[receipt.action].change },
                    { label: '操作原因', value: receipt.reason },
                    { label: '處理狀態', value: lifecycleCopy[receipt.action].receipt },
                  ]}
                />
              </section>
            ) : notice ? (
              <p role="status" className={styles.success}>
                {notice}
              </p>
            ) : null}
            {blockedNoAdmin && (
              <section className={styles.receipt} aria-labelledby="school-no-admin-heading">
                <h3 id="school-no-admin-heading">尚未指定有效管理員</h3>
                <SummaryList
                  items={[...schoolRows, { label: '開通條件', value: '至少一位有效學校管理員' }]}
                />
              </section>
            )}
            {hasUnsavedChanges && (
              <p role="status" className={styles.notice}>
                有尚未儲存的變更，離開這所學校前請先儲存或捨棄。
              </p>
            )}

            {isOpen && proxyFlow ? (
              renderProxyFlow(proxyFlow)
            ) : isOpen && proxyExpired ? (
              <SummaryCard
                as="div"
                headingLevel={3}
                title="代操作已到期"
                titleAccessory={<StatusPill label="已到期" tone="warning" />}
                items={[
                  ...proxyScopeItems,
                  { label: '狀態', value: '唯讀' },
                  {
                    label: '未儲存變更',
                    value: dirty ? '已保留草稿' : '無',
                    tone: dirty ? 'warning' : 'default',
                  },
                ]}
              >
                <div className={styles.actions}>
                  <Button
                    variant="primary"
                    size="action"
                    disabled={mutation.busy}
                    onClick={() => setProxyFlow({ kind: 'start', phase: 'review' })}
                  >
                    重新開始代操作
                  </Button>
                </div>
              </SummaryCard>
            ) : isOpen ? (
              <div className={styles.proxyBar} data-active={proxyActive ? 'true' : undefined}>
                <div className={styles.sectionIntro}>
                  <strong>{proxyActive ? '代操作進行中' : '已開通的學校預設唯讀'}</strong>
                  {proxyActive ? (
                    <p className={styles.muted}>到期時間 {clock(proxy.value!.expiresAt)}</p>
                  ) : null}
                  {proxy.error && (
                    <p role="alert" className={styles.error}>
                      {proxy.error}
                    </p>
                  )}
                </div>
                <div className={styles.actions}>
                  {proxy.loading ? (
                    <p role="status">正在確認代操作狀態…</p>
                  ) : proxy.error ? (
                    <Button onClick={proxy.reload}>重新確認代操作</Button>
                  ) : proxyActive ? (
                    <>
                      <Button
                        disabled={mutation.busy || proxy.value!.extended}
                        onClick={() => setProxyFlow({ kind: 'extend', phase: 'review' })}
                      >
                        {proxy.value!.extended ? '本次已延長' : '延長 15 分鐘'}
                      </Button>
                      <Button
                        disabled={mutation.busy}
                        onClick={() => setProxyFlow({ kind: 'end', phase: 'review' })}
                      >
                        結束代操作
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="primary"
                      disabled={mutation.busy}
                      onClick={() => setProxyFlow({ kind: 'start', phase: 'review' })}
                    >
                      開始代操作
                    </Button>
                  )}
                </div>
              </div>
            ) : school.lifecycle === 'suspended' ? (
              <section className={styles.hubSection} aria-labelledby="school-closed-heading">
                <h3 id="school-closed-heading">已關閉的學校</h3>
                <SummaryList
                  items={[
                    ...schoolRows,
                    { label: '學校狀態', value: '已關閉' },
                    { label: '學生服務', value: '選校目錄、請假、證件、點餐停止' },
                    { label: '保留資料', value: '校方人員與學校資料保留' },
                  ]}
                />
                {!canReopen ? (
                  <div className={styles.stack} data-testid="school-reopen-unavailable">
                    <h4>目前無法重新開通學校</h4>
                    <SummaryList
                      items={[
                        {
                          label: '服務狀態',
                          value: '此環境目前未提供重新開通能力，請由維護人員處理。',
                          tone: 'warning',
                        },
                      ]}
                    />
                  </div>
                ) : action === 'reopen' ? (
                  lifecycleForm
                ) : (
                  <div className={styles.actions}>
                    <Button
                      variant="primary"
                      disabled={mutation.busy}
                      onClick={() => startAction('reopen')}
                    >
                      重新開通學校
                    </Button>
                  </div>
                )}
              </section>
            ) : (
              <section className={styles.hubSection} aria-labelledby="school-setup-heading">
                <div className={styles.sectionIntro}>
                  <h3 id="school-setup-heading">開通進度</h3>
                  <p className={styles.muted}>
                    學校資料已經建立，但學生還看不到。完成下列項目後就能開通。
                  </p>
                </div>
                <ol className={styles.checklist}>
                  <li data-state={people.error ? 'todo' : hasRoleAdmin ? 'done' : 'todo'}>
                    <span className={styles.checkMark} aria-hidden="true">
                      {hasRoleAdmin ? '✓' : '1'}
                    </span>
                    <div>
                      <strong>指派學校管理員</strong>
                      {people.loading ? (
                        <p role="status" className={styles.muted}>
                          正在確認校方人員…
                        </p>
                      ) : people.error ? (
                        <div className={styles.actions}>
                          <p className={styles.muted}>目前無法確認校方人員。</p>
                          <Button size="sm" onClick={people.reload}>
                            重新確認
                          </Button>
                        </div>
                      ) : hasRoleAdmin ? (
                        <p className={styles.muted}>
                          已指派：
                          {people
                            .value!.roleAdmins.map((person) => person.displayName)
                            .join('、') || '學校管理員'}
                        </p>
                      ) : (
                        <p className={styles.muted}>
                          尚未指派。請在下方「校方人員」新增第一位學校管理員。
                        </p>
                      )}
                    </div>
                  </li>
                  <li data-state={enabledModules.length ? 'done' : 'optional'}>
                    <span className={styles.checkMark} aria-hidden="true">
                      {enabledModules.length ? '✓' : '2'}
                    </span>
                    <div>
                      <strong>確認要開放的服務</strong>
                      <p className={styles.muted}>
                        {enabledModules.length
                          ? `已勾選：${enabledModules.join('、')}。`
                          : '還沒有勾選任何服務。可以先開通，之後再到下方「開放的服務」調整。'}
                      </p>
                    </div>
                  </li>
                  <li data-state={hasRoleAdmin ? 'ready' : 'blocked'}>
                    <span className={styles.checkMark} aria-hidden="true">
                      3
                    </span>
                    <div>
                      <strong>開通學校</strong>
                      {action === 'open' ? (
                        lifecycleForm
                      ) : (
                        <>
                          <p className={styles.muted}>
                            {hasRoleAdmin ? '條件已齊，可以開通。' : '指派學校管理員之後才能開通。'}
                          </p>
                          <div className={styles.actions}>
                            <Button
                              variant="primary"
                              disabled={mutation.busy || !hasRoleAdmin}
                              onClick={() => startAction('open', DEFAULT_OPEN_REASON)}
                            >
                              開通學校
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  </li>
                </ol>
              </section>
            )}

            <AdminSchoolPeople
              transport={peopleTransport}
              invitesDoor={invitesDoor}
              context={context}
              tenantId={tenantId}
              schoolName={savedProfile.displayName}
              people={people}
              canEdit={canEdit}
              lockedHint={
                isOpen ? '已開通的學校要先在上方開始代操作，才能新增或調整校方人員。' : undefined
              }
              disabled={suspended || mutation.busy}
              onChanged={() => {
                people.reload();
                onChanged();
              }}
              onDraftChange={setPeopleDirty}
            />

            <section className={styles.hubSection} aria-labelledby="school-settings-heading">
              <div className={styles.sectionIntro}>
                <h3 id="school-settings-heading">學校資料與服務</h3>
                {isOpen && !proxyActive && <p className={styles.muted}>開始代操作後才能修改。</p>}
              </div>
              <div className={styles.split}>
                <form
                  className={styles.form}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save('profile');
                  }}
                >
                  <h4>學校資料</h4>
                  <fieldset disabled={!canEdit || mutation.busy || suspended}>
                    <Input
                      label="學校名稱"
                      required
                      maxLength={100}
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                    />
                    <Textarea
                      label="學校說明"
                      maxLength={400}
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                    />
                    <div className={styles.actions}>
                      <Button type="submit" disabled={!displayName.trim() || !profileDirty}>
                        儲存學校資料
                      </Button>
                      {profileDirty && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            setDisplayName(savedProfile.displayName);
                            setDescription(savedProfile.description);
                          }}
                        >
                          捨棄學校資料變更
                        </Button>
                      )}
                    </div>
                  </fieldset>
                </form>
                <form
                  className={styles.form}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save('modules');
                  }}
                >
                  <h4>開放的服務</h4>
                  <fieldset disabled={!canEdit || mutation.busy || suspended}>
                    {moduleIds.map((id) => (
                      <label key={id} className={styles.checkbox}>
                        <input
                          type="checkbox"
                          checked={modules[id]}
                          onChange={(event) =>
                            setModules({ ...modules, [id]: event.target.checked })
                          }
                        />
                        {moduleLabels[id]}
                      </label>
                    ))}
                    <div className={styles.actions}>
                      <Button type="submit" disabled={!modulesDirty}>
                        儲存服務設定
                      </Button>
                      {modulesDirty && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setModules(savedModules)}
                        >
                          捨棄服務變更
                        </Button>
                      )}
                    </div>
                  </fieldset>
                </form>
              </div>
            </section>

            {capabilities.has('merchant-onboarding') && school.lifecycle !== 'suspended' && (
              <AdminSchoolStoreOnboarding
                tenantId={tenantId}
                schoolName={savedProfile.displayName}
                context={context}
                canEdit={canEdit}
                lockedHint={isOpen ? '開始代操作後才能修改。' : undefined}
                disabled={suspended}
                onDraftChange={setStoresDirty}
              />
            )}

            <section className={styles.hubSection} aria-labelledby="school-more-heading">
              <h3 id="school-more-heading">這所學校的其他工作</h3>
              <ul className={styles.moreList}>
                {onAudit && (
                  <li>
                    <button
                      type="button"
                      className={styles.linkButton}
                      disabled={mutation.busy}
                      onClick={() => onAudit(tenantId, savedProfile.displayName)}
                    >
                      查看這所學校的操作紀錄
                    </button>
                  </li>
                )}
                <li>
                  <Link
                    className={styles.link}
                    href={`${ADMIN_ANNOUNCEMENTS_HREF}?schoolId=${encodeURIComponent(tenantId)}&campus=${encodeURIComponent(tenantId)}`}
                  >
                    管理校園公告
                  </Link>
                </li>
                <li>
                  <Link
                    className={styles.link}
                    href={`/admin/course-verifications?schoolId=${encodeURIComponent(tenantId)}&campus=${encodeURIComponent(tenantId)}`}
                  >
                    課程認證
                  </Link>
                </li>
              </ul>
            </section>

            {isOpen && (
              <section className={styles.hubSection} aria-labelledby="school-close-heading">
                <div className={styles.sectionIntro}>
                  <h3 id="school-close-heading">關閉學校</h3>
                  <p className={styles.muted}>
                    關閉後學生無法在選校目錄找到這所學校，校方服務也會停止。
                    {canReopen ? (
                      '之後需要恢復時，可以在這一頁重新開通。'
                    ) : (
                      <>
                        <strong>關閉之後目前無法重新開通</strong>
                        ，請確定真的要停止這所學校再操作。
                      </>
                    )}
                  </p>
                </div>
                {action === 'suspend' ? (
                  lifecycleForm
                ) : (
                  <div className={styles.actions}>
                    <Button
                      variant="danger"
                      disabled={mutation.busy}
                      onClick={() => startAction('suspend')}
                    >
                      關閉學校
                    </Button>
                  </div>
                )}
              </section>
            )}
          </div>
        </fieldset>
      </section>
    </div>
  );
}
