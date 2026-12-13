'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import {
  adminError,
  schoolModuleIds,
  schoolModuleLabels,
  type AdminSchool,
} from '@/features/admin/api';
import { useAdminMutation, useAdminResource } from '@/features/admin/hooks';
import styles from '@/features/admin/Admin.module.css';
import { parseSchoolAdminSchool, schoolAdminJson } from './api';

export function useSchoolSettings(tenantId: string, context: string, enabled: boolean) {
  const parse = useCallback(
    (value: unknown) => parseSchoolAdminSchool(value, tenantId),
    [tenantId],
  );
  const resource = useAdminResource(
    `school?tenantId=${encodeURIComponent(tenantId)}`,
    context,
    parse,
    enabled,
    schoolAdminJson,
  );
  const [saved, setSaved] = useState<{ base: AdminSchool | undefined; updated: AdminSchool }>();
  return {
    ...resource,
    value: saved && saved.base === resource.value ? saved.updated : resource.value,
    commit: (updated: AdminSchool) => setSaved({ base: resource.value, updated }),
  };
}

/**
 * The school's own administrator edits what students see about the school and
 * which services it offers. Opening or closing the school stays with the
 * platform operator.
 */
export function SchoolAdminSettings({
  resource,
  tenantId,
  context,
  onSaved,
  onDraftChange,
}: {
  resource: ReturnType<typeof useSchoolSettings>;
  tenantId: string;
  context: string;
  /** The name students see may have changed. */
  onSaved: () => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  return (
    <section
      id="school-settings"
      tabIndex={-1}
      className={styles.panel}
      aria-labelledby="school-admin-settings-heading"
    >
      <div className={styles.stack}>
        <div className={styles.sectionIntro}>
          <h2 id="school-admin-settings-heading">學校資料與服務</h2>
        </div>
        {resource.loading && !resource.value && <p role="status">正在讀取學校資料…</p>}
        {resource.error && (
          <div className={styles.actions}>
            <p role="alert" className={styles.error}>
              {resource.error}
            </p>
            <Button size="sm" onClick={resource.reload}>
              重新讀取學校資料
            </Button>
          </div>
        )}
        {resource.value && !resource.error && (
          <SettingsForms
            key={tenantId}
            tenantId={tenantId}
            context={context}
            initial={resource.value}
            onSaved={(updated) => {
              resource.commit(updated);
              onSaved();
            }}
            onDraftChange={onDraftChange}
          />
        )}
      </div>
    </section>
  );
}

function SettingsForms({
  tenantId,
  context,
  initial,
  onSaved,
  onDraftChange,
}: {
  tenantId: string;
  context: string;
  initial: AdminSchool;
  onSaved: (updated: AdminSchool) => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const mutation = useAdminMutation(context, true, schoolAdminJson);
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [description, setDescription] = useState(initial.description);
  const [modules, setModules] = useState(initial.modules);
  const [savedProfile, setSavedProfile] = useState({
    displayName: initial.displayName,
    description: initial.description,
  });
  const [savedModules, setSavedModules] = useState(initial.modules);
  const [result, setResult] = useState<
    | { kind: 'profile' | 'modules'; phase: 'done' }
    | { kind: 'profile' | 'modules'; phase: 'failed'; message: string }
    | null
  >(null);
  const [reviewingModules, setReviewingModules] = useState(false);
  const profileDirty =
    displayName !== savedProfile.displayName || description !== savedProfile.description;
  const modulesDirty = schoolModuleIds.some((id) => modules[id] !== savedModules[id]);
  const dirty = profileDirty || modulesDirty;
  useEffect(() => {
    onDraftChange?.(dirty);
    return () => onDraftChange?.(false);
  }, [dirty, onDraftChange]);

  async function save(kind: 'profile' | 'modules') {
    if (mutation.busy || (kind === 'profile' ? !profileDirty : !modulesDirty)) return;
    setResult(null);
    const response = await mutation.run(
      `school/${kind}`,
      kind === 'profile'
        ? { tenantId, displayName: displayName.trim(), description: description.trim() }
        : { tenantId, ...modules },
    );
    if (kind === 'modules') setReviewingModules(false);
    if (response === undefined) {
      setResult({ kind, phase: 'failed', message: '' });
      return;
    }
    try {
      const updated = parseSchoolAdminSchool(response, tenantId);
      if (kind === 'profile') {
        setSavedProfile({ displayName: updated.displayName, description: updated.description });
        setDisplayName(updated.displayName);
        setDescription(updated.description);
      } else {
        setSavedModules(updated.modules);
        setModules(updated.modules);
      }
      setResult({ kind, phase: 'done' });
      onSaved(updated);
    } catch (failure) {
      setResult({ kind, phase: 'failed', message: adminError(failure) });
    }
  }

  const identity: SummaryItem[] = [
    { label: '學校', value: savedProfile.displayName },
    { label: '學校代號', value: tenantId },
  ];
  const moduleState = (source: typeof modules) =>
    schoolModuleIds.map((id) => ({
      label: schoolModuleLabels[id],
      value: source[id] ? '開啟' : '關閉',
    }));
  const enabled = schoolModuleIds.filter((id) => savedModules[id]).map((id) => schoolModuleLabels[id]);
  const changed = [
    displayName !== savedProfile.displayName ? '學校名稱' : '',
    description !== savedProfile.description ? '學校說明' : '',
    modulesDirty ? '服務設定' : '',
  ].filter(Boolean);
  const failureMessage = result?.phase === 'failed' ? mutation.error || result.message : '';

  return (
    <>
      <SummaryCard
        as="div"
        headingLevel={3}
        title="本校資料"
        items={[
          ...identity,
          { label: '學校說明', value: savedProfile.description || '—' },
          { label: '已開放服務', value: enabled.length ? enabled.join('、') : '—' },
        ]}
      />
      {result?.phase === 'done' ? (
        <WriteResult
          kind="done"
          title={result.kind === 'profile' ? '本校資料已儲存' : '本校服務設定已儲存'}
          items={[
            ...identity,
            ...(result.kind === 'profile'
              ? [
                  { label: '學校名稱', value: savedProfile.displayName },
                  { label: '學校說明', value: savedProfile.description || '—' },
                ]
              : moduleState(savedModules)),
            {
              label: '處理狀態',
              value: result.kind === 'profile' ? '本校資料已儲存' : '本校服務設定已儲存',
            },
          ]}
          primary={{ label: '完成', onClick: () => setResult(null) }}
        />
      ) : result?.phase === 'failed' ? (
        <WriteResult
          kind="failed"
          title={result.kind === 'profile' ? '本校基本資料未完成' : '本校服務設定未完成'}
          items={[
            ...identity,
            { label: '處理狀態', value: '資料未確認儲存，已保留本次填寫內容。', tone: 'danger' },
          ]}
          message={failureMessage || '這次變更未完成，請核對內容與目前狀態。'}
        />
      ) : null}
      {dirty && (
        <SummaryCard
          as="div"
          headingLevel={3}
          title="保留尚未儲存的變更"
          titleAccessory={<StatusPill label="尚未儲存" tone="warning" />}
          items={[
            { label: '變更項目', value: changed.join('、') },
            { label: '草稿狀態', value: '尚未儲存', tone: 'warning' },
          ]}
        >
          <div className={styles.actions}>
            <Button
              type="button"
              variant="ghost"
              disabled={mutation.busy}
              onClick={() => {
                setDisplayName(savedProfile.displayName);
                setDescription(savedProfile.description);
                setModules(savedModules);
                setReviewingModules(false);
              }}
            >
              捨棄變更
            </Button>
          </div>
        </SummaryCard>
      )}
      <div className={styles.split}>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            void save('profile');
          }}
        >
          <h3>本校基本資料</h3>
          <fieldset disabled={mutation.busy}>
            <Input
              label="學校名稱"
              required
              maxLength={100}
              value={displayName}
              error={
                result?.kind === 'profile' && result.phase === 'failed'
                  ? '這次變更未完成，請核對內容與目前狀態。'
                  : undefined
              }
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
        {reviewingModules && modulesDirty ? (
          <ReviewConfirm
            title="確認本校服務設定"
            items={[...identity, ...moduleState(modules)]}
            confirmLabel="確認儲存"
            busy={mutation.busy}
            onConfirm={() => void save('modules')}
            onBack={() => setReviewingModules(false)}
          />
        ) : (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (!modulesDirty || mutation.busy) return;
              setResult(null);
              setReviewingModules(true);
            }}
          >
            <h3>本校服務設定</h3>
            <fieldset disabled={mutation.busy}>
              {schoolModuleIds.map((id) => (
                <label key={id} className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={modules[id]}
                    onChange={(event) => setModules({ ...modules, [id]: event.target.checked })}
                  />
                  {schoolModuleLabels[id]}
                </label>
              ))}
              <div className={styles.actions}>
                <Button type="submit" disabled={!modulesDirty}>
                  儲存服務設定
                </Button>
                {modulesDirty && (
                  <Button type="button" variant="ghost" onClick={() => setModules(savedModules)}>
                    捨棄服務變更
                  </Button>
                )}
              </div>
            </fieldset>
          </form>
        )}
      </div>
    </>
  );
}
