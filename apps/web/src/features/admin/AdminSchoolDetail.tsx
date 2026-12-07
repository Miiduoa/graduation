'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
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

function DoneMark() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <path d="m3.5 8.5 3 3 6-7" />
    </svg>
  );
}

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
  { heading: string; warning: string; confirm: string; done: string }
> = {
  open: {
    heading: '確認開通學校',
    warning: '開通後，學生可以在選校目錄找到這所學校，校方人員可以開始使用已勾選的服務。',
    confirm: '確定開通學校',
    done: '學校已開通。',
  },
  suspend: {
    heading: '確認關閉學校',
    warning: '關閉後，學生無法在選校目錄找到這所學校，請假、證件與點餐也會一併停止。',
    confirm: '確定關閉學校',
    done: '學校已關閉。',
  },
  reopen: {
    heading: '確認重新開通學校',
    warning: '重新開通後，學生可以再次在選校目錄找到這所學校，校方人員與原本勾選的服務會恢復可用。',
    confirm: '確定重新開通學校',
    done: '學校已重新開通。',
  },
};

function clock(value: string) {
  return new Date(value).toLocaleTimeString('zh-TW', { hour12: false });
}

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

  async function proxyAction(kind: 'start' | 'extend' | 'end') {
    setNotice('');
    setResponseError('');
    const result = await mutation.run(`${base}/proxy/${kind}`, {}, false);
    if (result === undefined) return;
    try {
      parseProxy(result, tenantId);
      proxy.reload();
      setNotice(
        kind === 'end'
          ? '代操作已結束，這所學校回到唯讀。'
          : kind === 'extend'
            ? '代操作已延長 15 分鐘。'
            : '代操作已開始，現在可以修改設定與校方人員。',
      );
    } catch (error) {
      setResponseError(adminError(error));
    }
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
    if (!action || reason.trim().length < 5 || checkingOpenRef.current || mutation.busy) return;
    setNotice('');
    setResponseError('');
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
      return;
    }
    setNotice(lifecycleCopy[action].done);
    setAction(null);
    setReason('');
    onChanged();
    proxy.reload();
  }

  const lifecycleForm = action ? (
    <form
      className={styles.confirmForm}
      onSubmit={(event) => {
        event.preventDefault();
        void changeLifecycle();
      }}
    >
      <h4>{lifecycleCopy[action].heading}</h4>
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
        hint="至少 5 個字，會記入操作紀錄。"
        value={reason}
        disabled={mutation.busy}
        onChange={(event) => setReason(event.target.value)}
      />
      <div className={styles.actions}>
        <Button
          variant={action === 'suspend' ? 'danger' : 'primary'}
          type="submit"
          disabled={
            mutation.busy ||
            checkingOpen ||
            reason.trim().length < 5 ||
            (action === 'open' && !hasRoleAdmin)
          }
        >
          {lifecycleCopy[action].confirm}
        </Button>
        <Button
          type="button"
          disabled={mutation.busy}
          onClick={() => {
            setAction(null);
            setReason('');
          }}
        >
          取消
        </Button>
      </div>
    </form>
  ) : null;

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

            {mutation.error || responseError ? (
              <p role="alert" className={styles.error}>
                {mutation.error || responseError}
              </p>
            ) : null}
            {notice && (
              <p role="status" className={styles.success}>
                {notice}
              </p>
            )}
            {hasUnsavedChanges && (
              <p role="status" className={styles.notice}>
                有尚未儲存的變更，離開這所學校前請先儲存或捨棄。
              </p>
            )}

            {isOpen ? (
              <div className={styles.proxyBar} data-active={proxyActive ? 'true' : undefined}>
                <div className={styles.sectionIntro}>
                  <strong>{proxyActive ? '代操作進行中' : '已開通的學校預設唯讀'}</strong>
                  <p className={styles.muted}>
                    {proxyActive
                      ? `到 ${clock(proxy.value!.expiresAt)} 為止可以修改設定與校方人員，變更都會記入操作紀錄。`
                      : '日常設定由校方自己管理。需要協助修改設定或新增人員時，先開始 15 分鐘的代操作。'}
                  </p>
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
                        onClick={() => void proxyAction('extend')}
                      >
                        {proxy.value!.extended ? '本次已延長' : '延長 15 分鐘'}
                      </Button>
                      <Button disabled={mutation.busy} onClick={() => void proxyAction('end')}>
                        結束代操作
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="primary"
                      disabled={mutation.busy}
                      onClick={() => void proxyAction('start')}
                    >
                      開始代操作
                    </Button>
                  )}
                </div>
              </div>
            ) : school.lifecycle === 'suspended' ? (
              <section className={styles.hubSection} aria-labelledby="school-closed-heading">
                <div className={styles.sectionIntro}>
                  <h3 id="school-closed-heading">這所學校已關閉</h3>
                  <p className={styles.muted}>
                    學生在選校目錄找不到它，請假、證件與點餐也已停止。校方人員與學校資料仍保留在下方。
                  </p>
                </div>
                {!canReopen ? (
                  <p className={styles.notice}>
                    目前系統不能把已關閉的學校重新開通，這一頁沒有重新開通的按鈕。需要恢復時，請聯絡系統維護人員處理。
                  </p>
                ) : action === 'reopen' ? (
                  lifecycleForm
                ) : (
                  <div className={styles.actions}>
                    <Button
                      variant="primary"
                      disabled={mutation.busy}
                      onClick={() => {
                        setAction('reopen');
                        setReason('');
                      }}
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
                      {hasRoleAdmin ? <DoneMark /> : '1'}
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
                      {enabledModules.length ? <DoneMark /> : '2'}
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
                              onClick={() => {
                                setAction('open');
                                setReason(DEFAULT_OPEN_REASON);
                              }}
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
                  <span className={styles.muted}>
                    公告由校方帳號發布，開啟後會確認你在該校的身分。
                  </span>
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
                      onClick={() => {
                        setAction('suspend');
                        setReason('');
                      }}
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
