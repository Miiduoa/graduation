/**
 * 分享社團名冊與活動（Figma R944）：先列出這份 CSV 實際包含的內容，再開系統分享選單。
 * 分享選單關閉只代表選單已關閉，不當成已儲存。
 */
import React, { useState } from 'react';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import { FlowStatePage } from '../flow/FlowStatePage';
import { shareClubCsv } from '../../services/clubExport';

type Props = {
  view: ClubPortalView;
  onBack: () => void;
};

type Phase = 'ready' | 'sharing' | 'closed' | 'failed';

export function ClubExportSharePanel({ view, onBack }: Props) {
  const [phase, setPhase] = useState<Phase>('ready');
  const members = view.members?.length ?? 0;
  const events = view.events?.length ?? 0;
  const share = async () => {
    setPhase('sharing');
    try {
      await shareClubCsv(view);
      setPhase('closed');
    } catch {
      setPhase('failed');
    }
  };
  return (
    <FlowStatePage
      inline
      testID="club-export-panel"
      title="分享社團名冊與活動"
      accessibilityHint="只包含目前已載入的資料。關閉分享選單不等於已儲存；暫存檔會在分享流程結束後刪除。"
      rows={[
        { label: '內容', value: `社員 ${members} 人・活動 ${events} 場` },
        { label: '格式', value: 'CSV（UTF-8）' },
        { label: '儲存方式', value: '系統分享選單' },
        ...(phase === 'closed' ? [{ label: '狀態', value: '分享選單已關閉' }] : []),
      ]}
      message={phase === 'failed' ? '無法開啟分享選單，請重試' : undefined}
      messageTone="error"
      secondary={{ label: '返回社團管理', onPress: onBack, disabled: phase === 'sharing' }}
      primary={{
        label: phase === 'failed' ? '重新開啟分享選單' : '開啟分享選單',
        onPress: () => void share(),
        loading: phase === 'sharing',
        disabled: phase === 'sharing' || members + events === 0,
      }}
    />
  );
}
