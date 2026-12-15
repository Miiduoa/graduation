'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';
import { useAdminMutation, useAdminResource } from './hooks';
import {
  applicationStateLabel,
  interestStateLabel,
  isMerchantApplicationReviewable,
  locationStatusLabel,
  merchantModeOrderableCopy,
  merchantModeSelectOptions,
  merchantModeStudentOutcome,
  parseOversightCatalogRow,
  parseOversightMerchants,
  type OversightMerchantApplication,
  type OversightMerchantCatalogRow,
  type OversightMerchantInterest,
  type OversightMerchantMode,
} from './oversightApi';
import { isWebOnlineOrderingEnabled } from '@/lib/onlineOrdering';
import styles from './Admin.module.css';

function date(value: string) {
  return new Date(value).toLocaleString('zh-TW', { hour12: false });
}

function matchesNeedle(parts: string[], needle: string) {
  if (!needle) return true;
  return parts.join(' ').toLowerCase().includes(needle);
}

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
  ): Promise<boolean> {
    setNotice('');
    setFailedSchool({ tenantId: row.tenantId, name: row.tenantName });
    const result = await mutation.run(
      `merchants/locations/${encodeURIComponent(row.tenantId)}/${encodeURIComponent(row.locationId)}/${kind}`,
      input,
      false,
    );
    if (result === undefined) return false;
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
      return true;
    } catch {
      setNotice('');
      resource.reload();
      return false;
    }
  }

  return (
    <div className={styles.stack}>
      <section className={styles.panel} aria-labelledby="merchants-oversight-heading">
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <div className={styles.sectionIntro}>
              <h2 id="merchants-oversight-heading">已登錄的店家</h2>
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
          {resource.loading && <p role="status">正在讀取店家資料…</p>}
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
  ) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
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
                    {/* ui-gate: allow-helper-copy 店家服務方式對學生實際可見結果 */}
                    <p className={styles.muted}>
                      {merchantModeOrderableCopy(row.merchantMode, isWebOnlineOrderingEnabled())}
                    </p>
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
                  {actionable && editing !== `${row.tenantId}:${row.locationId}` && (
                    <div className={styles.storeControls}>
                      <Button
                        size="sm"
                        disabled={busy}
                        aria-label={`調整${row.locationName}的服務方式`}
                        onClick={() => setEditing(`${row.tenantId}:${row.locationId}`)}
                      >
                        調整服務方式
                      </Button>
                    </div>
                  )}
                  {actionable && editing === `${row.tenantId}:${row.locationId}` && (
                    <CatalogRowEditor
                      row={row}
                      busy={busy}
                      showSchool={showSchool}
                      onChange={onChange}
                      onClose={() => setEditing(null)}
                    />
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

/**
 * 調整店家服務方式（Figma R310D–R313D）：調整 → 核對（我已核對內容）→ 伺服器回覆後才顯示「已更新」；
 * 未完成時保留這次填寫的值。服務方式與公開分開送出，只有變更的項目會送出。
 */
function CatalogRowEditor({
  row,
  busy,
  showSchool,
  onChange,
  onClose,
}: {
  row: OversightMerchantCatalogRow;
  busy: boolean;
  showSchool: boolean;
  onChange: (
    row: OversightMerchantCatalogRow,
    kind: 'mode' | 'publish',
    input: Record<string, unknown>,
  ) => Promise<boolean>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<OversightMerchantMode>(row.merchantMode);
  const [published, setPublished] = useState(row.published);
  const [checked, setChecked] = useState(false);
  const [step, setStep] = useState<'edit' | 'confirm' | 'saving' | 'done' | 'failed'>('edit');
  /** 服務方式已寫入、公開狀態沒有寫入時，要分開說清楚，不能整筆說成未完成。 */
  const [modeSaved, setModeSaved] = useState(false);
  const suspendedStore = row.locationStatus === 'suspended';
  const platformOrderingOn = isWebOnlineOrderingEnabled();
  const modeOptions = merchantModeSelectOptions(platformOrderingOn);
  const modeLabel = modeOptions.find((option) => option.value === mode)?.label ?? mode;
  const changed = mode !== row.merchantMode || published !== row.published;
  const items = [
    ...(showSchool ? [{ label: '學校', value: row.tenantName }] : []),
    { label: '門市', value: row.locationName },
    { label: '服務方式', value: modeLabel },
    { label: '學生端', value: merchantModeStudentOutcome(mode, platformOrderingOn) },
    { label: '公開於店家目錄', value: published ? '開啟' : '關閉' },
  ];

  async function save() {
    setStep('saving');
    setModeSaved(false);
    let ok = true;
    let wroteMode = false;
    if (mode !== row.merchantMode) {
      ok = await onChange(row, 'mode', { merchantMode: mode });
      wroteMode = ok;
    }
    if (ok && published !== row.published) ok = await onChange(row, 'publish', { published });
    setModeSaved(!ok && wroteMode);
    setStep(ok ? 'done' : 'failed');
  }

  if (step === 'done') {
    return (
      <div className={styles.stack} data-testid="merchant-catalog-done">
        <SummaryCard
          title="店家目錄已更新"
          headingLevel={4}
          titleAccessory={<StatusPill status="done" label="已更新" />}
          items={[...items, { label: '處理狀態', value: '店家目錄已更新' }]}
        />
        <div className={styles.actions}>
          <Button size="action" variant="secondary" onClick={onClose}>
            返回店家目錄
          </Button>
        </div>
      </div>
    );
  }

  if (step === 'confirm' || step === 'saving') {
    return (
      <div className={styles.stack}>
        <SummaryCard title="確認調整店家服務方式" headingLevel={4} items={items}>
          <label>
            <input
              type="checkbox"
              checked={checked}
              disabled={step === 'saving'}
              onChange={(event) => setChecked(event.target.checked)}
            />
            我已核對內容
          </label>
        </SummaryCard>
        <div className={styles.actions}>
          <Button size="action" variant="secondary" disabled={step === 'saving'} onClick={() => setStep('edit')}>
            返回修改
          </Button>
          <Button
            size="action"
            variant="primary"
            loading={step === 'saving'}
            disabled={!checked || step === 'saving' || busy}
            onClick={() => void save()}
          >
            確認調整
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.stack}>
      <h4>{step === 'failed' ? '調整店家服務方式未完成' : '調整店家服務方式'}</h4>
      {step === 'failed' && (
        <p role="alert" className={styles.error}>
          {modeSaved
            ? '服務方式已更新；公開於店家目錄的變更未完成。'
            : '這次變更未完成，請核對內容與目前狀態。'}
        </p>
      )}
      <Select
        label="服務方式"
        aria-label={`${row.locationName}的服務方式`}
        value={mode}
        options={modeOptions}
        onChange={(event) => setMode(event.target.value as OversightMerchantMode)}
      />
      <label>
        <input
          type="checkbox"
          role="switch"
          aria-label={`${row.locationName}公開於店家目錄`}
          checked={published}
          disabled={suspendedStore && !row.published}
          title={suspendedStore && !row.published ? '已停用的店家不能公開' : undefined}
          onChange={(event) => setPublished(event.target.checked)}
        />
        公開於店家目錄
      </label>
      <div className={styles.actions}>
        <Button size="action" variant="secondary" onClick={onClose}>
          取消
        </Button>
        <Button
          size="action"
          variant="primary"
          disabled={!changed}
          onClick={() => {
            setChecked(false);
            setStep('confirm');
          }}
        >
          確認內容
        </Button>
      </div>
    </div>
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
