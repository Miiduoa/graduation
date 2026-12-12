'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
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
          <p className={styles.muted}>這裡的內容學生看得到，修改後立即生效。</p>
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
  const [notice, setNotice] = useState('');
  const [responseError, setResponseError] = useState('');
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
    setNotice('');
    setResponseError('');
    const result = await mutation.run(
      `school/${kind}`,
      kind === 'profile'
        ? { tenantId, displayName: displayName.trim(), description: description.trim() }
        : { tenantId, ...modules },
    );
    if (result === undefined) return;
    try {
      const updated = parseSchoolAdminSchool(result, tenantId);
      if (kind === 'profile') {
        setSavedProfile({ displayName: updated.displayName, description: updated.description });
        setDisplayName(updated.displayName);
        setDescription(updated.description);
      } else {
        setSavedModules(updated.modules);
        setModules(updated.modules);
      }
      setNotice(kind === 'profile' ? '學校資料已儲存。' : '服務設定已儲存。');
      onSaved(updated);
    } catch (failure) {
      setResponseError(adminError(failure));
    }
  }

  return (
    <>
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
      {dirty && (
        <p role="status" className={styles.notice}>
          有尚未儲存的變更，離開前請先儲存或捨棄。
        </p>
      )}
      <div className={styles.split}>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            void save('profile');
          }}
        >
          <h3>學校資料</h3>
          <fieldset disabled={mutation.busy}>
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
          <h3>開放的服務</h3>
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
      </div>
    </>
  );
}
