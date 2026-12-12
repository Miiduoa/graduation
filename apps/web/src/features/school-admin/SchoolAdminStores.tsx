'use client';

import { useCallback, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { CatalogSection } from '@/features/admin/AdminMerchants';
import { useAdminMutation, useAdminResource } from '@/features/admin/hooks';
import {
  parseOversightCatalogRow,
  type OversightMerchantCatalogRow,
} from '@/features/admin/oversightApi';
import styles from '@/features/admin/Admin.module.css';
import { parseSchoolAdminStores, schoolAdminJson } from './api';

const NO_OVERRIDES: Record<string, OversightMerchantCatalogRow> = {};

/**
 * Stores listed under this school. The school's administrator decides how each
 * one serves students and whether students can see it; approving a new store
 * stays with the platform operator.
 */
export function useSchoolStores(tenantId: string, context: string, enabled: boolean) {
  const parse = useCallback(
    (value: unknown) => parseSchoolAdminStores(value, tenantId),
    [tenantId],
  );
  const resource = useAdminResource(
    `merchants?tenantId=${encodeURIComponent(tenantId)}`,
    context,
    parse,
    enabled,
    schoolAdminJson,
  );
  const mutation = useAdminMutation(context, enabled, schoolAdminJson);
  const value = resource.value;
  const [notice, setNotice] = useState('');
  // Rows changed here, newer than the list until its reload lands.
  const [saved, setSaved] = useState<{
    base: typeof value;
    rows: Record<string, OversightMerchantCatalogRow>;
  }>({ base: undefined, rows: {} });
  const overrides = saved.base === value ? saved.rows : NO_OVERRIDES;
  const rows = (value ?? []).map((row) => overrides[row.locationId] ?? row);

  async function change(
    row: OversightMerchantCatalogRow,
    kind: 'mode' | 'publish',
    input: Record<string, unknown>,
  ) {
    setNotice('');
    const result = await mutation.run(
      `merchants/${encodeURIComponent(row.locationId)}/${kind}`,
      { tenantId, ...input },
      false,
    );
    if (result === undefined) return;
    try {
      const updated = parseOversightCatalogRow(result);
      if (updated.tenantId !== tenantId || updated.locationId !== row.locationId)
        throw new Error('Unexpected store response');
      setSaved({ base: value, rows: { ...overrides, [row.locationId]: updated } });
      setNotice(
        kind === 'mode'
          ? `已更新「${row.locationName}」的服務方式。`
          : updated.published
            ? `「${row.locationName}」已公開，學生現在看得到。`
            : `「${row.locationName}」已下架，學生暫時看不到。`,
      );
    } catch {
      resource.reload();
    }
  }

  return { resource, mutation, rows, change, notice };
}

export function SchoolAdminStores({ stores }: { stores: ReturnType<typeof useSchoolStores> }) {
  const { resource, mutation, rows, change, notice } = stores;
  const { value } = resource;
  return (
    <section
      id="school-stores"
      tabIndex={-1}
      className={styles.panel}
      aria-labelledby="school-admin-stores-heading"
    >
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <div className={styles.sectionIntro}>
            <h2 id="school-admin-stores-heading">校內店家</h2>
            <p className={styles.muted}>
              調整每家店的服務方式，以及學生是否看得到。新店家要先向平台申請並通過審核，才會出現在這裡。
            </p>
          </div>
          <div className={styles.actions}>
            <Button
              size="sm"
              disabled={resource.loading || mutation.busy}
              onClick={resource.reload}
            >
              重新讀取店家
            </Button>
          </div>
        </div>
        {resource.loading && !value && <p role="status">正在讀取校內店家…</p>}
        {resource.error && (
          <p role="alert" className={styles.error}>
            {resource.error}
          </p>
        )}
        {mutation.error && (
          <p role="alert" className={styles.error}>
            {mutation.error}
          </p>
        )}
        {notice && (
          <p role="status" className={styles.success}>
            {notice}
          </p>
        )}
        {value && !resource.error && (
          <CatalogSection
            rows={rows}
            total={rows.length}
            busy={resource.loading || mutation.busy}
            onChange={change}
            heading="店家清單"
            showSchool={false}
          />
        )}
      </div>
    </section>
  );
}
