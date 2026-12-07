'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { useAdminMutation, useAdminResource } from './hooks';
import {
  applicationStateLabel,
  interestStateLabel,
  isMerchantApplicationReviewable,
  locationStatusLabel,
  merchantModeOrderableCopy,
  parseOversightCatalogRow,
  parseOversightMerchants,
  type OversightMerchantApplication,
  type OversightMerchantCatalogRow,
  type OversightMerchantInterest,
  type OversightMerchantMode,
} from './oversightApi';
import styles from './Admin.module.css';
import { StatusView } from '@/components/ui/StatusView';

function date(value: string) {
  return new Date(value).toLocaleString('zh-TW', { hour12: false });
}

function matchesNeedle(parts: string[], needle: string) {
  if (!needle) return true;
  return parts.join(' ').toLowerCase().includes(needle);
}

const modeOptions: Array<{ value: OversightMerchantMode; label: string }> = [
  { value: 'full', label: '完整服務（可線上點餐）' },
  { value: 'showcase_link', label: '外連點餐（連到店家自己的頁面）' },
  { value: 'info_only', label: '僅顯示資訊（不可點餐）' },
];
const ACTIONABLE_LOCATION = /^[A-Za-z0-9_-]{1,120}$/;
const NO_OVERRIDES: Record<string, OversightMerchantCatalogRow> = {};

/**
 * Stores already listed under each school: how each one serves students and
 * whether students can see it, plus the applications that have been decided.
 */
export function AdminMerchants({
  context,
  suspended,
  onReview,
  onSchool,
}: {
  context: string;
  suspended: boolean;
  /** Jump to the applications still waiting for a decision. */
  onReview?: () => void;
  /** Open a school's page, where proxy editing is started. */
  onSchool?: (tenantId: string) => void;
}) {
  const resource = useAdminResource('merchants', context, parseOversightMerchants, !suspended);
  const mutation = useAdminMutation(context, !suspended);
  const value = resource.value;
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState('');
  const [failedSchool, setFailedSchool] = useState<{ tenantId: string; name: string } | null>(null);
  // Rows this session has changed, newer than the list until its reload lands.
  const [saved, setSaved] = useState<{
    base: typeof value;
    rows: Record<string, OversightMerchantCatalogRow>;
  }>({ base: undefined, rows: {} });
  const overrides = saved.base === value ? saved.rows : NO_OVERRIDES;
  const needle = filter.trim().toLowerCase();

  const pendingCount =
    (value?.interest.filter((row) => row.state === 'submitted').length ?? 0) +
    (value?.applications.filter((row) => isMerchantApplicationReviewable(row.state)).length ?? 0);
  const interest = useMemo(
    () =>
      (value?.interest ?? []).filter(
        (row) =>
          row.state !== 'submitted' &&
          matchesNeedle(
            [row.brandName, row.schoolName, row.state, interestStateLabel(row.state)],
            needle,
          ),
      ),
    [value, needle],
  );
  const applications = useMemo(
    () =>
      (value?.applications ?? []).filter(
        (row) =>
          !isMerchantApplicationReviewable(row.state) &&
          matchesNeedle(
            [
              row.brandName,
              row.tenantName,
              row.locationName,
              row.state,
              applicationStateLabel(row.state).label,
            ],
            needle,
          ),
      ),
    [value, needle],
  );
  const catalog = useMemo(
    () =>
      (value?.catalog ?? [])
        .map((row) => overrides[`${row.tenantId}:${row.locationId}`] ?? row)
        .filter((row) =>
          matchesNeedle(
            [
              row.tenantName,
              row.locationName,
              row.merchantModeLabel,
              locationStatusLabel(row.locationStatus),
              row.published ? '已公開' : '未公開',
            ],
            needle,
          ),
        ),
    [value, needle, overrides],
  );

  async function change(
    row: OversightMerchantCatalogRow,
    kind: 'mode' | 'publish',
    input: Record<string, unknown>,
  ) {
    setNotice('');
    setFailedSchool({ tenantId: row.tenantId, name: row.tenantName });
    const result = await mutation.run(
      `merchants/locations/${encodeURIComponent(row.tenantId)}/${encodeURIComponent(row.locationId)}/${kind}`,
      input,
      false,
    );
    if (result === undefined) return;
    setFailedSchool(null);
    try {
      const updated = parseOversightCatalogRow(result);
      if (updated.tenantId !== row.tenantId || updated.locationId !== row.locationId)
        throw new Error('Unexpected store response');
      setSaved({
        base: value,
        rows: { ...overrides, [`${row.tenantId}:${row.locationId}`]: updated },
      });
      setNotice(
        kind === 'mode'
          ? `已更新「${row.locationName}」的服務方式。`
          : updated.published
            ? `「${row.locationName}」已公開，學生現在看得到。`
            : `「${row.locationName}」已下架，學生暫時看不到。`,
      );
    } catch {
      setNotice('');
      resource.reload();
    }
  }

  return (
    <div className={styles.stack}>
      <section className={styles.panel} aria-labelledby="merchants-oversight-heading">
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <div className={styles.sectionIntro}>
              <h2 id="merchants-oversight-heading">已登錄的店家</h2>
              <p className={styles.muted}>
                店家由店家自己申請加入；這裡可以調整每家店的服務方式，以及學生是否看得到。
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

          {pendingCount > 0 && onReview && (
            <p className={styles.notice}>
              有 {pendingCount} 筆店家申請等待審核。{' '}
              <button type="button" className={styles.linkButton} onClick={onReview}>
                前往店家申請
              </button>
            </p>
          )}
          {resource.loading && <StatusView kind="loading" size="inline" title="正在讀取店家資料…" />}
          {resource.error && (
            <p role="alert" className={styles.error}>
              {resource.error}
            </p>
          )}
          {mutation.error && (
            <div className={styles.stack}>
              <p role="alert" className={styles.error}>
                {mutation.error}
              </p>
              {failedSchool && onSchool && mutation.error.includes('代操作') && (
                <div className={styles.actions}>
                  <Button size="sm" onClick={() => onSchool(failedSchool.tenantId)}>
                    到{failedSchool.name}開始代操作
                  </Button>
                </div>
              )}
            </div>
          )}
          {notice && (
            <p role="status" className={styles.success}>
              {notice}
            </p>
          )}

          {value && !resource.error && (
            <>
              <form
                className={styles.filterRow}
                onSubmit={(event) => {
                  event.preventDefault();
                  setFilter(draft.trim());
                }}
              >
                <Input
                  label="篩選店家"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  maxLength={80}
                  placeholder="學校、店名或狀態"
                />
                <Button type="submit">套用篩選</Button>
              </form>

              <CatalogSection
                rows={catalog}
                total={value.catalog.length}
                busy={mutation.busy || suspended}
                onChange={change}
              />
              <ApplicationsSection rows={applications} filtered={!!needle} />
              <InterestSection rows={interest} filtered={!!needle} />
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** The stores themselves: how each serves students and whether students can see it. */
export function CatalogSection({
  rows,
  total,
  busy,
  onChange,
  heading = '店家目錄',
  showSchool = true,
}: {
  rows: OversightMerchantCatalogRow[];
  total: number;
  busy: boolean;
  /** The list's own title; one school's page calls it something else. */
  heading?: string;
  /** Off on a single school's page, where every store is that school's. */
  showSchool?: boolean;
  onChange: (
    row: OversightMerchantCatalogRow,
    kind: 'mode' | 'publish',
    input: Record<string, unknown>,
  ) => Promise<void>;
}) {
  return (
    <section className={styles.stack} aria-labelledby="merchant-catalog-heading">
      <h3 id="merchant-catalog-heading">{heading}</h3>
      {total === 0 ? (
        <p className={styles.muted}>
          目前還沒有任何店家。店家申請核准並完成門市設定後，會出現在這裡。
        </p>
      ) : rows.length === 0 ? (
        <p className={styles.muted}>沒有符合篩選條件的店家。</p>
      ) : (
        <ul className={styles.resultList}>
          {rows.map((row) => {
            const actionable = ACTIONABLE_LOCATION.test(row.locationId);
            const suspendedStore = row.locationStatus === 'suspended';
            return (
              <li key={`${row.tenantId}:${row.locationId}`}>
                <div className={styles.storeRow}>
                  <div>
                    <strong>
                      {showSchool ? `${row.locationName} · ${row.tenantName}` : row.locationName}
                    </strong>
                    <p className={styles.muted}>{merchantModeOrderableCopy(row.merchantMode)}</p>
                    {row.sourceUpdatedAt && (
                      <p className={styles.muted}>最後更新：{date(row.sourceUpdatedAt)}</p>
                    )}
                  </div>
                  <div className={styles.actions}>
                    <span className={styles.badge} data-state={row.published ? 'open' : 'closed'}>
                      {suspendedStore ? '已停用' : row.published ? '已公開' : '未公開'}
                    </span>
                    {!suspendedStore && (
                      <span className={styles.badge}>
                        {locationStatusLabel(row.locationStatus)}
                      </span>
                    )}
                  </div>
                  {actionable && (
                    <div className={styles.storeControls}>
                      <Select
                        label="服務方式"
                        aria-label={`${row.locationName}的服務方式`}
                        value={row.merchantMode}
                        disabled={busy}
                        options={modeOptions}
                        onChange={(event) =>
                          void onChange(row, 'mode', { merchantMode: event.target.value })
                        }
                      />
                      <Button
                        size="sm"
                        variant={row.published ? 'default' : 'primary'}
                        disabled={busy || suspendedStore}
                        title={suspendedStore ? '已停用的店家不能公開' : undefined}
                        aria-label={`${row.published ? '下架' : '公開'}${row.locationName}`}
                        onClick={() => void onChange(row, 'publish', { published: !row.published })}
                      >
                        {row.published ? '下架' : '公開'}
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ApplicationsSection({
  rows,
  filtered,
}: {
  rows: OversightMerchantApplication[];
  filtered: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <section className={styles.stack} aria-labelledby="merchant-applications-heading">
      <h3 id="merchant-applications-heading">已處理的正式申請</h3>
      {rows.length === 0 ? (
        <p className={styles.muted}>
          {filtered ? '沒有符合篩選條件的申請。' : '還沒有處理過的正式申請。'}
        </p>
      ) : (
        <ul className={styles.resultList}>
          {rows.map((row) => {
            const state = applicationStateLabel(row.state);
            const open = expanded === row.applicationId;
            return (
              <li key={`${row.tenantId}:${row.applicationId}`}>
                <div className={styles.toolbar}>
                  <div>
                    <strong>
                      {row.brandName}／{row.locationName}
                    </strong>
                    <p className={styles.muted}>
                      {row.tenantName} · 送出於 {date(row.submittedAt)}
                    </p>
                    <p className={styles.muted}>{state.label}</p>
                  </div>
                  <Button
                    size="sm"
                    aria-expanded={open}
                    onClick={() => setExpanded(open ? null : row.applicationId)}
                  >
                    {open ? '收合聯絡' : '查看聯絡'}
                  </Button>
                </div>
                {open && (
                  <p className={styles.muted}>
                    聯絡人：{row.contactName} · {row.contactEmail}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function InterestSection({
  rows,
  filtered,
}: {
  rows: OversightMerchantInterest[];
  filtered: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <section className={styles.stack} aria-labelledby="merchant-interest-heading">
      <h3 id="merchant-interest-heading">已處理的合作意向</h3>
      {rows.length === 0 ? (
        <p className={styles.muted}>
          {filtered ? '沒有符合篩選條件的合作意向。' : '還沒有處理過的合作意向。'}
        </p>
      ) : (
        <ul className={styles.resultList}>
          {rows.map((row) => {
            const open = expanded === row.id;
            return (
              <li key={row.id}>
                <div className={styles.toolbar}>
                  <div>
                    <strong>
                      {row.brandName} · {row.schoolName}
                    </strong>
                    <p className={styles.muted}>
                      {interestStateLabel(row.state)} · 建立於 {date(row.createdAt)}
                      {row.decidedAt ? ` · 決定於 ${date(row.decidedAt)}` : ''}
                    </p>
                    {row.note && <p className={styles.muted}>備註：{row.note}</p>}
                  </div>
                  <Button
                    size="sm"
                    aria-expanded={open}
                    onClick={() => setExpanded(open ? null : row.id)}
                  >
                    {open ? '收合聯絡' : '查看聯絡'}
                  </Button>
                </div>
                {open && (
                  <p className={styles.muted}>
                    聯絡人：{row.contactName} · {row.contactEmail}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
