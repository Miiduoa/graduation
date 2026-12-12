'use client';
import { useEffect, useId, useState } from 'react';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import {
  clubExportScope,
  clubExportSummary,
  initialClubExportPhase,
  type ClubExportPhase,
} from '@campus/shared/src/clubExportState';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';

type Props = {
  view: ClubPortalView;
  schoolName: string;
  busy?: boolean;
  /** Load the next page of members and/or events (R565D 繼續載入名單). */
  onLoadMore: () => void;
  /** Build and download the CSV; throws when the browser could not. */
  onExport: (view: ClubPortalView) => void;
  onClose: () => void;
};

/** Figma R562D–R565D: confirm, partial roster, receipt and failure for the club CSV export. */
export function ClubExportPanel({ view, schoolName, busy, onLoadMore, onExport, onClose }: Props) {
  const [phase, setPhase] = useState<ClubExportPhase>(() => initialClubExportPhase(view));
  const [confirmed, setConfirmed] = useState(false);
  const checkId = useId();
  const scope = clubExportScope(view);
  useEffect(() => {
    if (phase === 'partial' && !scope.hasMore) setPhase('confirm');
  }, [phase, scope.hasMore]);
  const items = clubExportSummary(view, schoolName);

  const run = () => {
    if (!confirmed) return;
    try {
      onExport(view);
      setPhase('done');
    } catch {
      setPhase('failed');
    }
  };

  if (phase === 'partial') {
    return (
      <SummaryCard
        title="名冊仍有資料尚未載入"
        titleAccessory={<StatusPill status="unknown" label="待確認" />}
        items={[
          { label: '學校', value: schoolName },
          { label: '社團', value: view.club?.name ?? '' },
          { label: '目前範圍', value: '僅已載入社員與活動' },
          { label: '後續資料', value: '還有下一頁' },
        ]}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
          <Button variant="secondary" size="action" onClick={() => setPhase('confirm')}>
            只匯出目前資料
          </Button>
          <Button variant="primary" size="action" disabled={busy} onClick={onLoadMore}>
            {busy ? '正在載入名單' : '繼續載入名單'}
          </Button>
        </div>
      </SummaryCard>
    );
  }
  if (phase === 'done') {
    return (
      <SummaryCard
        title="社團 CSV 已準備完成"
        titleAccessory={<StatusPill status="done" label="已準備" />}
        items={items}
      >
        <div role="status" style={{ marginTop: 16 }}>
          <Button variant="secondary" size="action" onClick={onClose}>
            完成
          </Button>
        </div>
      </SummaryCard>
    );
  }
  if (phase === 'failed') {
    return (
      <StatusView
        kind="error"
        size="compact"
        title="匯出社團名冊與活動未完成"
        details={[{ label: '錯誤', value: '請稍後重新匯出', tone: 'danger' }, ...items]}
        onRetry={run}
        retryLabel="重試匯出"
        secondaryAction={{ label: '取消', onClick: onClose }}
      />
    );
  }
  return (
    <SummaryCard title="匯出社團名冊與活動" items={items}>
      <label htmlFor={checkId} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 60 }}>
        <input
          id={checkId}
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        已確認匯出範圍與使用權限
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <Button variant="default" size="action" onClick={onClose}>
          取消
        </Button>
        <Button variant="primary" size="action" disabled={!confirmed} onClick={run}>
          匯出 CSV
        </Button>
      </div>
    </SummaryCard>
  );
}
