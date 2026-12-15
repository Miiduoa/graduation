'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusView } from '@/components/ui/StatusView';
import { Input, Select } from '@/components/ui/Input';
import { nuniRecord } from '@campus/shared/src/nuni';
import { parseSchools } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import { parseDataSources, type DataSourceRow } from './contentModeration';
import styles from './Admin.module.css';

export function AdminDataSources({
  context,
  suspended,
  selectedId,
  onSelect,
  onDraftChange,
}: {
  context: string;
  suspended: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const schools = useAdminResource('schools', context, parseSchools, !suspended);
  const openSchools = (schools.value ?? []).filter(
    (school) => school.kind === 'tenant' && school.tenantId,
  );
  const tenantId = selectedId ?? openSchools[0]?.tenantId ?? null;
  const sources = useAdminResource(
    tenantId ? `oversight/data-sources?tenantId=${encodeURIComponent(tenantId)}` : null,
    context,
    parseDataSources,
    !suspended && !!tenantId,
  );
  const [draft, setDraft] = useState<DataSourceRow[] | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [done, setDone] = useState(false);
  const mutation = useAdminMutation(context, !suspended && !!tenantId);
  const rows = draft ?? sources.value?.rows ?? [];
  const dirty = draft !== null;
  useEffect(() => {
    onDraftChange(dirty);
    return () => onDraftChange(false);
  }, [dirty, onDraftChange]);
  useEffect(() => {
    setDraft(null);
    setReviewing(false);
    setDone(false);
  }, [tenantId, sources.value?.version]);

  const options = useMemo(
    () =>
      openSchools.flatMap((school) =>
        school.tenantId
          ? [{ value: school.tenantId, label: school.displayName }]
          : [],
      ),
    [openSchools],
  );

  async function save() {
    if (!tenantId || !sources.value || !draft) return;
    const result = await mutation.run(`oversight/data-sources/${encodeURIComponent(tenantId)}`, {
      rows: draft,
      expectedVersion: sources.value.version,
    });
    if (result === undefined) {
      setReviewing(false);
      return;
    }
    nuniRecord(result);
    setDone(true);
    setDraft(null);
    onDraftChange(false);
    sources.reload();
  }

  if (done) {
    return (
      <section className={styles.panel}>
        <WriteResult
          kind="done"
          title="學校資料來源已更新"
          items={[{ label: '學校', value: sources.value?.schoolName ?? '' }]}
          primary={{
            label: '返回',
            onClick: () => setDone(false),
          }}
        />
      </section>
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="data-sources-heading">
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <h2 id="data-sources-heading">學校資料來源</h2>
          <Button disabled={sources.loading} onClick={() => sources.reload()}>
            重新讀取
          </Button>
        </div>
        {options.length > 0 && (
          <Select
            label="學校"
            value={tenantId ?? ''}
            onChange={(event) => onSelect(event.target.value || null)}
            options={options}
          />
        )}
        {schools.loading || sources.loading ? (
          <StatusView kind="loading" size="inline" title="正在讀取…" />
        ) : null}
        {(schools.error || sources.error || mutation.error) && (
          <p role="alert" className={styles.error}>
            {schools.error || sources.error || mutation.error}
          </p>
        )}
        {!tenantId && !schools.loading ? (
          <StatusView kind="empty" size="compact" headingLevel={3} title="目前沒有可管理的學校。" />
        ) : null}
        {reviewing && tenantId ? (
          <ReviewConfirm
            title="確認更新資料來源"
            items={[
              { label: '學校', value: sources.value?.schoolName ?? tenantId },
              { label: '筆數', value: `${rows.length}` },
            ]}
            confirmLabel="確認更新"
            busy={mutation.busy}
            onConfirm={() => void save()}
            onBack={() => setReviewing(false)}
          />
        ) : (
          rows.map((row, index) => (
            <fieldset key={row.id} className={styles.form}>
              <legend>{row.label}</legend>
              <Input
                label="名稱"
                value={row.label}
                onChange={(event) => {
                  const next = rows.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, label: event.target.value } : item,
                  );
                  setDraft(next);
                }}
              />
              <Input
                label="網址"
                value={row.url}
                onChange={(event) => {
                  const next = rows.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, url: event.target.value } : item,
                  );
                  setDraft(next);
                }}
              />
              <label className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={row.enabled}
                  onChange={(event) => {
                    const next = rows.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, enabled: event.target.checked } : item,
                    );
                    setDraft(next);
                  }}
                />
                啟用
              </label>
            </fieldset>
          ))
        )}
        {rows.length > 0 && !reviewing ? (
          <Button
            disabled={!dirty || mutation.busy}
            onClick={() => setReviewing(true)}
          >
            核對變更
          </Button>
        ) : null}
      </div>
    </section>
  );
}
