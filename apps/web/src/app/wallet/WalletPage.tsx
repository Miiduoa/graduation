'use client';

import Link from 'next/link';
import { useEffect, useState, useMemo } from 'react';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { SiteShell } from '@/components/SiteShell';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { schoolLoginHref } from '@/lib/navigation';
import {
  formatAmount,
  historyLimit,
  loadWallet,
  paymentCsv,
  walletEnabled,
  walletOwner,
  type Dashboard,
  type WalletScope,
  type Transaction,
} from './wallet';
import styles from './wallet.module.css';

const statuses = { completed: '已完成', pending: '處理中', failed: '未完成', cancelled: '已取消' };
const types = { expense: '消費', topup: '儲值', refund: '退款' };
const options = (values: Record<string, string>) => [
  { value: '', label: '全部' },
  ...Object.entries(values).map(([value, label]) => ({ value, label })),
];

function TransactionDetail({ row }: { row: Transaction }) {
  return (
    <dl className={styles.detail}>
      <div className={styles.line}>
        <dt>項目</dt>
        <dd>{row.title}</dd>
      </div>
      <div className={styles.line}>
        <dt>類型</dt>
        <dd>{types[row.type]}</dd>
      </div>
      <div className={styles.line}>
        <dt>金額</dt>
        <dd>{formatAmount(row.amount, true)}</dd>
      </div>
      <div className={styles.line}>
        <dt>狀態</dt>
        <dd>{statuses[row.status]}</dd>
      </div>
      <div className={styles.line}>
        <dt>時間</dt>
        <dd>{row.createdAt ? formatTaipeiDateTime(row.createdAt) : '未提供'}</dd>
      </div>
      {row.merchant && (
        <div className={styles.line}>
          <dt>地點</dt>
          <dd>{row.merchant}</dd>
        </div>
      )}
      <div className={styles.line}>
        <dt>交易編號</dt>
        <dd>{row.id}</dd>
      </div>
    </dl>
  );
}

function ExportCsv({
  scope,
  rows,
  filtered,
}: {
  scope: WalletScope;
  rows: Transaction[];
  filtered: Transaction[];
}) {
  const [selection, setSelection] = useState(
    filtered.length !== rows.length && filtered.length ? 'filtered' : 'all',
  );
  const [outcome, setOutcome] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = selection === 'filtered' ? filtered : rows;
  const share = async (download: boolean) => {
    if (!selected.length || busy) return;
    setBusy(true);
    setOutcome('');
    try {
      if (!walletOwner(scope)) throw new Error();
      const file = new File([paymentCsv(selected)], 'campus-payments.csv', { type: 'text/csv' });
      if (download) {
        if (typeof URL.createObjectURL !== 'function') throw new Error();
        const href = URL.createObjectURL(file);
        try {
          const link = document.createElement('a');
          link.href = href;
          link.download = file.name;
          link.click();
        } finally {
          window.setTimeout(() => URL.revokeObjectURL(href), 1000);
        }
        setOutcome('已送出下載要求。');
      } else if (!navigator.share || !navigator.canShare?.({ files: [file] })) {
        setOutcome('這台裝置無法分享交易紀錄，請改用下載 CSV。');
      } else {
        await navigator.share({ files: [file] });
        setOutcome('已結束分享。');
      }
    } catch (error) {
      setOutcome(
        error !== null &&
          typeof error === 'object' &&
          'name' in error &&
          error.name === 'AbortError'
          ? '已取消分享。'
          : '交易紀錄匯出失敗，請重新確認帳號或稍後再試。',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.detail}>
      <Select
        label="匯出範圍"
        disabled={busy}
        value={selection}
        onChange={(e) => {
          setSelection(e.target.value);
          setOutcome('');
        }}
        options={[
          { label: '全部已載入紀錄', value: 'all' },
          ...(filtered.length !== rows.length && filtered.length
            ? [{ label: '目前篩選結果', value: 'filtered' }]
            : []),
        ]}
      />
      <p>CSV 包含交易編號、項目、金額、狀態、時間和地點，請確認收件人。</p>
      <Button type="button" variant="primary" disabled={busy} onClick={() => void share(false)}>
        分享 CSV 檔案
      </Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void share(true)}>
        下載 CSV
      </Button>
      {outcome && <p role="status">{outcome}</p>}
    </div>
  );
}

function History({ data, scope }: { data: Dashboard; scope: WalletScope }) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState<Transaction | null>(null);
  const [exporting, setExporting] = useState(false);
  const rows = data.transactions;
  const expenses = rows
    .filter((row) => row.status === 'completed' && row.type === 'expense')
    .reduce((sum, row) => sum + Math.abs(row.amount), 0);
  const query = search.trim().toLowerCase();
  const filtered = rows.filter(
    (row) =>
      (!type || type === row.type) &&
      (!status || status === row.status) &&
      (!query ||
        [row.title, row.merchant, row.id].some((field) => field.toLowerCase().includes(query))),
  );
  return (
    <>
      <section className={styles.card}>
        <h2>可用餘額</h2>
        {data.balance === null ? (
          <p role="status">尚無本校錢包資料</p>
        ) : (
          <strong className={styles.balance}>{formatAmount(data.balance)}</strong>
        )}
        {data.pending !== null && data.pending > 0 && (
          <p>處理中的款項 {formatAmount(data.pending)}</p>
        )}
        <p>線上儲值尚未開放，請洽校內儲值窗口。</p>
      </section>
      <section className={styles.card}>
        <div className={styles.heading}>
          <h2>交易紀錄</h2>
          <Button
            type="button"
            variant="outline"
            disabled={!rows.length}
            onClick={() => setExporting(true)}
          >
            匯出已載入紀錄
          </Button>
        </div>
        {!rows.length ? (
          <p role="status">目前沒有本校交易紀錄。</p>
        ) : (
          <>
            <p>
              最近 {historyLimit} 筆以內的已完成消費合計 <strong>{formatAmount(expenses)}</strong>
            </p>
            <Input
              label="搜尋交易紀錄"
              type="search"
              autoComplete="off"
              placeholder="搜尋項目、地點或交易編號"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className={styles.filters}>
              <Select
                label="交易類型"
                value={type}
                options={options(types)}
                onChange={(e) => setType(e.target.value)}
              />
              <Select
                label="交易狀態"
                value={status}
                options={options(statuses)}
                onChange={(e) => setStatus(e.target.value)}
              />
            </div>
            {(search || type || status) && (
              <div className={styles.heading}>
                <p role="status">
                  {filtered.length
                    ? `符合條件的交易共 ${filtered.length} 筆`
                    : '找不到符合的交易。'}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setSearch('');
                    setType('');
                    setStatus('');
                  }}
                >
                  清除篩選
                </Button>
              </div>
            )}
            {!!filtered.length && (
              <ul className={styles.list}>
                {filtered.map((row) => (
                  <li key={row.id}>
                    <button type="button" className={styles.row} onClick={() => setDetail(row)}>
                      <span className={styles.line}>
                        <strong>{row.title}</strong>
                        <strong>{formatAmount(row.amount, true)}</strong>
                      </span>
                      <span className={styles.line}>
                        <span>
                          {row.createdAt
                            ? formatTaipeiDateTime(row.createdAt, { seconds: false })
                            : '時間未提供'}
                        </span>
                        <span>
                          {types[row.type]} · {statuses[row.status]}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      <Modal title="交易詳情" isOpen={!!detail} onClose={() => setDetail(null)}>
        {detail && <TransactionDetail row={detail} />}
      </Modal>
      <Modal title="分享交易紀錄 CSV" isOpen={exporting} onClose={() => setExporting(false)}>
        {exporting && <ExportCsv scope={scope} rows={rows} filtered={filtered} />}
      </Modal>
    </>
  );
}

function Ledger({ userId, schoolId }: WalletScope) {
  const scope = useMemo(() => ({ userId, schoolId }), [userId, schoolId]);
  const [data, setData] = useState<Dashboard | null | 'error'>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void loadWallet(scope).then(
      (next) => {
        if (active) setData(next);
      },
      () => {
        if (active) setData('error');
      },
    );
    return () => {
      active = false;
    };
  }, [scope, attempt]);
  if (!data) return <p role="status">正在讀取錢包…</p>;
  return (
    <>
      {data === 'error' ? (
        <h2 role="alert">暫時無法讀取錢包</h2>
      ) : (
        <History data={data} scope={scope} />
      )}
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setData(null);
          setAttempt((a) => a + 1);
        }}
      >
        重新讀取錢包
      </Button>
    </>
  );
}

function WalletContent() {
  const { user, loading, error } = useAuth();
  const school = useSelectedSchool();
  const platform = useOptionalNuniSession();
  const schoolId = toPublicSchoolId(school.selectedSchool?.id);
  if (process.env.NEXT_PUBLIC_FEATURE_PAYMENTS !== 'true') return <h2>校園支付尚未開通</h2>;
  if (loading || school.loading || platform?.loading || school.catalogStatus === 'loading')
    return <p role="status">正在確認帳號和校園…</p>;
  if (error || platform?.pendingLogout || platform?.error || school.catalogStatus === 'error') {
    return (
      <div className={styles.card}>
        <h2 role="alert">暫時無法讀取錢包</h2>
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          重新讀取
        </Button>
      </div>
    );
  }
  if (!schoolId || school.requestedUnavailable) return <p role="status">請先從頁首選擇校園。</p>;
  if (!walletEnabled(schoolId) || school.selectedSchool?.status === 'not-open')
    return <h2>校園支付尚未開通</h2>;
  if (!user || user.isAnonymous)
    return (
      <SignInPrompt>
        <section className={styles.card}>
          <h2>登入後查看錢包</h2>
          <Link href={schoolLoginHref('/wallet?campus=' + encodeURIComponent(schoolId))}>
            登入 TronClass
          </Link>
        </section>
      </SignInPrompt>
    );
  return (
    <>
      <h2>{school.selectedSchool?.name}</h2>
      <Ledger
        key={JSON.stringify([user.uid, schoolId, platform?.session?.platformAccountId])}
        userId={user.uid}
        schoolId={schoolId}
      />
    </>
  );
}

export function WalletPage() {
  return (
    <SiteShell title="校園錢包" compactHeading>
      <div className={styles.page}>
        <WalletContent />
      </div>
    </SiteShell>
  );
}
