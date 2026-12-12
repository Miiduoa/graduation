'use client';

/**
 * 分享社團名冊與活動（Figma R944D）：先列出這份 CSV 實際包含的內容，再下載。
 * 瀏覽器開始下載不等於檔案已儲存，因此只回報「已交給瀏覽器下載」。
 */
import { useState } from 'react';
import { clubRosterCsv } from '@campus/shared/src/clubExport';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import { FlowStatePanel } from '@/components/flow/FlowStatePanel';

type Props = {
  view: ClubPortalView;
  clubName: string;
  onBack: () => void;
};

export function ClubExportPanel({ view, clubName, onBack }: Props) {
  const [phase, setPhase] = useState<'ready' | 'handed' | 'failed'>('ready');
  const members = view.members?.length ?? 0;
  const events = view.events?.length ?? 0;
  const download = () => {
    try {
      const url = URL.createObjectURL(
        new Blob([clubRosterCsv(view)], { type: 'text/csv;charset=utf-8' }),
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${clubName}-名冊與活動.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
      setPhase('handed');
    } catch {
      setPhase('failed');
    }
  };
  return (
    <FlowStatePanel
      title="分享社團名冊與活動"
      srHint="只包含目前已載入的資料。瀏覽器開始下載不等於已儲存。"
      items={[
        { label: '內容', value: `社員 ${members} 人・活動 ${events} 場` },
        { label: '格式', value: 'CSV（UTF-8）' },
        { label: '儲存方式', value: '瀏覽器下載' },
        ...(phase === 'handed' ? [{ label: '狀態', value: '已交給瀏覽器下載' }] : []),
      ]}
      message={phase === 'failed' ? '無法產生下載檔案，請重試' : undefined}
      messageTone="error"
      secondary={{ label: '返回社團管理', onClick: onBack }}
      primary={{
        label: phase === 'failed' ? '重新下載 CSV' : '下載 CSV',
        onClick: download,
        disabled: members + events === 0,
      }}
    />
  );
}
