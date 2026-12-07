'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { parseSchools } from './api';
import { AdminSchoolCreate } from './AdminSchoolCreate';
import { AdminSchoolDetail, lifecycleLabels } from './AdminSchoolDetail';
import { useAdminResource } from './hooks';
import type { SchoolLifecycleFilter } from './adminNav';
import styles from './Admin.module.css';
import { StatusView } from '@/components/ui/StatusView';

export function AdminSchools({
  context,
  suspended,
  selectedId,
  search,
  lifecycle,
  creating,
  onCreate,
  onCreated,
  onSelect,
  onReview,
  onAudit,
  onDraftChange,
  onSearch,
  onLifecycle,
}: {
  context: string;
  suspended: boolean;
  selectedId: string | null;
  search: string;
  lifecycle: SchoolLifecycleFilter;
  /** The add-a-school form is open. */
  creating: boolean;
  onCreate: (open: boolean) => void;
  /** A school was just added: open its page so setup can continue. */
  onCreated: (tenantId: string) => void;
  onSelect: (tenantId: string | null) => void;
  /** Open the pending application for a school that has not been created yet. */
  onReview?: (applicationId: string | null) => void;
  onAudit?: (tenantId: string, schoolName: string) => void;
  onDraftChange?: (tenantId: string, dirty: boolean) => void;
  onSearch: (query: string) => void;
  onLifecycle: (value: SchoolLifecycleFilter) => void;
}) {
  const [input, setInput] = useState({ applied: search, query: search });
  if (input.applied !== search) setInput({ applied: search, query: search });
  const query = input.applied === search ? input.query : search;
  const resource = useAdminResource(
    `schools${search ? `?q=${encodeURIComponent(search)}` : ''}`,
    context,
    parseSchools,
    !suspended,
  );
  const rows = useMemo(() => {
    const list = resource.value ?? [];
    if (lifecycle === 'all') return list;
    return list.filter((row) => row.lifecycle === lifecycle);
  }, [resource.value, lifecycle]);
  const school = resource.value?.find((row) => row.tenantId === selectedId) ?? null;

  if (selectedId && school) {
    return (
      <div className={styles.stack}>
        {resource.error && (
          <section className={styles.panel}>
            <div className={styles.stack}>
              <p role="alert" className={styles.error}>
                {resource.error}
              </p>
              <Button onClick={resource.reload}>重新讀取學校</Button>
            </div>
          </section>
        )}
        <AdminSchoolDetail
          key={school.tenantId}
          school={school}
          context={context}
          suspended={suspended || resource.loading || !!resource.error}
          onChanged={resource.reload}
          onClose={() => onSelect(null)}
          onAudit={onAudit}
          onDraftChange={onDraftChange}
        />
      </div>
    );
  }

  if (selectedId && !school && resource.loading) {
    return (
      <section className={styles.panel}>
        <p role="status" className={styles.muted}>
          正在開啟學校…
        </p>
      </section>
    );
  }

  return (
    <div className={styles.stack}>
      {creating && (
        <AdminSchoolCreate
          context={context}
          disabled={suspended}
          onCancel={() => onCreate(false)}
          onReview={onReview}
          onDraftChange={(dirty) => onDraftChange?.('new-school', dirty)}
          onCreated={(tenantId) => {
            resource.reload();
            onCreated(tenantId);
          }}
        />
      )}
      <section className={styles.panel} aria-labelledby="schools-heading">
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <h2 id="schools-heading">所有學校</h2>
            <div className={styles.actions}>
              <Button size="sm" disabled={resource.loading} onClick={resource.reload}>
                重新讀取
              </Button>
              {!creating && (
                <Button size="sm" variant="primary" onClick={() => onCreate(true)}>
                  新增學校
                </Button>
              )}
            </div>
          </div>
          {selectedId && !resource.loading && !resource.error && !school && (
            <div className={styles.stack}>
              <p role="alert" className={styles.error}>
                找不到這所學校。它可能已被移除，或不在目前的搜尋結果裡。
              </p>
              <div className={styles.actions}>
                <Button onClick={() => onSelect(null)}>返回學校列表</Button>
              </div>
            </div>
          )}
          <form
            className={styles.filterRow}
            onSubmit={(event) => {
              event.preventDefault();
              onSelect(null);
              onSearch(query.trim());
              resource.reload();
            }}
          >
            <Input
              label="搜尋學校"
              value={query}
              onChange={(event) => setInput({ applied: search, query: event.target.value })}
              maxLength={80}
              placeholder="學校名稱或代號"
            />
            <Button type="submit" disabled={resource.loading}>
              搜尋
            </Button>
            <Select
              label="狀態"
              value={lifecycle}
              onChange={(event) => onLifecycle(event.target.value as SchoolLifecycleFilter)}
              options={[
                { value: 'all', label: '全部狀態' },
                ...Object.entries(lifecycleLabels).map(([value, label]) => ({
                  value,
                  label,
                })),
              ]}
            />
          </form>
          {resource.loading && (
            <p role="status" className={styles.muted}>
              正在讀取學校…
            </p>
          )}
          {resource.error && (
            <div className={styles.stack}>
              <p role="alert" className={styles.error}>
                {resource.error}
              </p>
              <div className={styles.actions}>
                <Button onClick={resource.reload}>重新讀取學校</Button>
              </div>
            </div>
          )}
          {resource.value?.length === 0 && (
            <p className={styles.muted}>
              {search
                ? '找不到符合的學校，換個名稱或代號再試。'
                : '目前還沒有任何學校。按右上角「新增學校」建立第一所。'}
            </p>
          )}
          {!!resource.value?.length && rows.length === 0 && (
            <p className={styles.muted}>
              沒有「{lifecycle === 'all' ? '全部狀態' : lifecycleLabels[lifecycle]}」的學校。
            </p>
          )}
          {!!rows.length && (
            <ul className={styles.resultList}>
              {rows.map((row) => (
                <li key={row.tenantId || row.applicationId}>
                  <div className={styles.schoolRow}>
                    <div>
                      <strong>{row.displayName}</strong>
                      <p className={styles.muted}>
                        {row.tenantId
                          ? `${row.emailDomain || row.tenantId} · ${row.peopleCount} 位校方人員 · ${row.merchantCount} 家店家`
                          : row.emailDomain || '尚未建立學校資料'}
                      </p>
                    </div>
                    <span className={styles.badge} data-state={row.lifecycle}>
                      {lifecycleLabels[row.lifecycle]}
                    </span>
                    {row.tenantId ? (
                      <Button
                        size="sm"
                        variant={row.lifecycle === 'provisioned' ? 'primary' : 'default'}
                        aria-label={`${row.lifecycle === 'provisioned' ? '繼續開通' : '管理'}${row.displayName}`}
                        onClick={() => onSelect(row.tenantId)}
                      >
                        {row.lifecycle === 'provisioned' ? '繼續開通' : '管理'}
                      </Button>
                    ) : row.lifecycle === 'pending' && onReview ? (
                      <Button
                        size="sm"
                        aria-label={`審核${row.displayName}的申請`}
                        onClick={() => onReview(row.applicationId)}
                      >
                        審核申請
                      </Button>
                    ) : (
                      <span />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
