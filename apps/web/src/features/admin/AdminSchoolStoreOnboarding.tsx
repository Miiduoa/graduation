'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';
import { SummaryList } from '@/components/ui/Summary';
import kit from '@/components/ui/Kit.module.css';
import { WriteConfirmPanel } from '@/components/writeFlow/WriteFlow';
import { WRITE_FLOW_COPY, writeFlowFailedTitle } from '@campus/shared/src/writeFlow';
import { adminError } from './api';
import { MERCHANT_APPLY_PATH } from './AdminMerchantGuide';
import { useAdminMutation, useAdminResource } from './hooks';
import { parseMerchantOnboarding, type MerchantOnboarding } from './operationsApi';
import styles from './Admin.module.css';

/**
 * Whether stores can apply to this school. Until it is opened here, a store
 * that goes to the application page cannot pick this school at all.
 */
export function AdminSchoolStoreOnboarding({
  tenantId,
  schoolName,
  context,
  canEdit,
  lockedHint,
  disabled,
  onDraftChange,
}: {
  tenantId: string;
  schoolName: string;
  context: string;
  canEdit: boolean;
  /** Why the controls are locked, when they are. */
  lockedHint?: string;
  disabled: boolean;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const path = `schools/${encodeURIComponent(tenantId)}/merchant-onboarding`;
  const parse = useCallback(
    (value: unknown) => parseMerchantOnboarding(value, tenantId),
    [tenantId],
  );
  const resource = useAdminResource(path, context, parse, !disabled);
  const mutation = useAdminMutation(context, !disabled);
  // What the last save here answered, newer than the page's own read.
  const [saved, setSaved] = useState<{ base: unknown; value: MerchantOnboarding } | null>(null);
  const current =
    saved && saved.base === resource.value
      ? { base: saved.base, ...saved.value }
      : resource.value
        ? { base: resource.value as unknown, ...resource.value }
        : null;
  const [draft, setDraft] = useState<{ base: unknown; note: string } | null>(null);
  const note = draft && current && draft.base === current.base ? draft.note : (current?.note ?? '');
  const dirty = !!current && note !== current.note;
  const [notice, setNotice] = useState('');
  const [responseError, setResponseError] = useState('');
  // 送出前核對（R317D）；伺服器回覆後才顯示已儲存（R318D），失敗顯示未完成（R319D）。
  const [pending, setPending] = useState<{ open: boolean } | null>(null);
  const [outcome, setOutcome] = useState<'done' | 'failed' | null>(null);
  useEffect(() => {
    onDraftChange?.(dirty);
    return () => onDraftChange?.(false);
  }, [dirty, onDraftChange]);

  async function save(open: boolean) {
    if (!current || !canEdit || mutation.busy) return;
    setNotice('');
    setResponseError('');
    setOutcome(null);
    const result = await mutation.run(path, { open, note: note.trim() });
    setPending(null);
    if (result === undefined) {
      setOutcome('failed');
      return;
    }
    try {
      const updated = parseMerchantOnboarding(result, tenantId);
      if (updated.open !== open) throw new Error('Unexpected onboarding response');
      setSaved({ base: resource.value, value: updated });
      setDraft(null);
      setOutcome('done');
      setNotice(
        open
          ? current.open
            ? '給店家的說明已更新。'
            : `已開放店家申請。店家現在可以在進駐頁選擇${schoolName}。`
          : `已停止接受店家申請。已經送出的申請不受影響。`,
      );
    } catch (failure) {
      setOutcome('failed');
      setResponseError(adminError(failure));
      resource.reload();
    }
  }

  const campuses = current?.campuses ?? [];
  return (
    <section className={styles.hubSection} aria-labelledby="school-stores-heading">
      <div className={styles.sectionIntro}>
        <h3 id="school-stores-heading" aria-describedby="school-stores-hint">
          {outcome === 'done'
            ? '店家進駐設定已儲存'
            : outcome === 'failed'
              ? writeFlowFailedTitle('學校店家進駐設定')
              : '店家進駐'}
        </h3>
        <span id="school-stores-hint" className={kit.srOnly}>
          開放之後，店家才能在進駐頁（{MERCHANT_APPLY_PATH}
          ）選這所學校送出申請；申請仍要在「店家申請」核准才會成為店家。
        </span>
      </div>
      {outcome === 'failed' && (
        <SummaryList
          items={[
            { label: WRITE_FLOW_COPY.statusLabel, value: WRITE_FLOW_COPY.failedStatus, tone: 'danger' },
          ]}
        />
      )}
      {resource.loading && !current && <p role="status">正在確認店家進駐設定…</p>}
      {resource.error && (
        <div className={styles.actions}>
          <p role="alert" className={styles.error}>
            目前讀不到店家進駐設定。
          </p>
          <Button size="sm" onClick={resource.reload}>
            重新讀取店家進駐設定
          </Button>
        </div>
      )}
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
      {current && !resource.error && pending && (
        <WriteConfirmPanel
          headingLevel={3}
          title="確認學校店家進駐設定"
          items={[
            { label: '學校', value: schoolName },
            { label: '學校代號', value: tenantId },
            { label: '開放店家申請', value: pending.open ? '開啟' : '關閉' },
            { label: '給店家的說明', value: note.trim() || '—' },
          ]}
          confirmLabel="儲存進駐設定"
          busy={mutation.busy}
          onBack={() => setPending(null)}
          onConfirm={() => void save(pending.open)}
        />
      )}
      {current && !resource.error && !pending && (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (canEdit) setPending({ open: true });
          }}
        >
          <p>
            <span className={styles.badge} data-state={current.open ? 'open' : 'closed'}>
              {current.open ? '開放申請中' : '尚未開放申請'}
            </span>
          </p>
          <p className={styles.muted}>
            {campuses.length
              ? `店家申請時可以選的校區：${campuses.map((campus) => campus.name).join('、')}。`
              : current.open
                ? '這所學校還沒有可供店家選擇的校區。'
                : '這所學校還沒有校區。開放申請時會先建立「主校區」，讓店家有校區可以選。'}
          </p>
          {!canEdit && lockedHint && <p className={styles.muted}>{lockedHint}</p>}
          <fieldset disabled={!canEdit || mutation.busy || disabled}>
            <Textarea
              label="給店家的說明"
              aria-description="會顯示在店家的進駐頁，例如招商對象或聯絡窗口。可以留白。"
              maxLength={400}
              value={note}
              onChange={(event) => {
                // 再次編輯時，上一次的「已儲存／未完成」標題不再適用。
                setOutcome(null);
                setDraft({ base: current.base, note: event.target.value });
              }}
            />
            <div className={styles.actions}>
              {current.open ? (
                <>
                  <Button type="submit" disabled={!dirty}>
                    儲存給店家的說明
                  </Button>
                  <Button type="button" variant="danger" onClick={() => setPending({ open: false })}>
                    停止接受店家申請
                  </Button>
                </>
              ) : (
                <Button type="submit" variant="primary">
                  開放店家申請
                </Button>
              )}
              {dirty && (
                <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
                  捨棄說明變更
                </Button>
              )}
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}
