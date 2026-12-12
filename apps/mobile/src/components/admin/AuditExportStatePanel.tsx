/**
 * 本校管理操作紀錄匯出（Figma R901–R910）：範圍選擇、分頁擷取中、已取消、
 * CSV 已準備（篩選／完整／達上限）、示範模式、權限變更、未完成、無法分享。
 * 「已準備」指檔案已交給系統分享選單。
 */
import React from 'react';
import { FlowStatePage } from '../flow/FlowStatePage';

export type AuditExportView =
  | { kind: 'chooser'; filtered: number; loaded: number; hasMore: boolean; maxRows: number }
  | { kind: 'running'; schoolName: string }
  | { kind: 'cancelled' }
  | { kind: 'loaded-ready'; count: number }
  | { kind: 'paged-ready'; count: number; complete: boolean; capped: boolean }
  | { kind: 'demo'; loaded: number }
  | { kind: 'permission' }
  | { kind: 'failed'; message: string }
  | { kind: 'no-share' }
  | { kind: 'nothing' };

type Props = {
  view: AuditExportView;
  onClose: () => void;
  onExportLoaded: () => void;
  onExportPaged: () => void;
  onCancelRunning: () => void;
  onChooseAgain: () => void;
  onRecheckRole: () => void;
};

const COLUMNS = 'id、操作、細節、操作者、時間、範圍';

export function AuditExportStatePanel({
  view,
  onClose,
  onExportLoaded,
  onExportPaged,
  onCancelRunning,
  onChooseAgain,
  onRecheckRole,
}: Props) {
  const back = { label: '返回操作紀錄', onPress: onClose };
  switch (view.kind) {
    case 'chooser':
      return (
        <FlowStatePage
          inline
          testID="audit-export-chooser"
          title="選擇紀錄匯出範圍"
          accessibilityHint="分頁歷史匯出不沿用畫面搜尋條件。兩種範圍會在 CSV 每列標示。"
          rows={[
            { label: '已載入且符合篩選', value: `${view.filtered} 筆` },
            { label: '已載入總數', value: `${view.loaded} 筆${view.hasMore ? '（尚有未載入）' : ''}` },
          ]}
          secondary={{
            label: `分頁匯出本校歷史（最多 ${view.maxRows.toLocaleString('zh-TW')} 筆）`,
            onPress: onExportPaged,
          }}
          primary={{
            label: `匯出目前篩選的 ${view.filtered} 筆`,
            onPress: onExportLoaded,
            disabled: view.filtered === 0,
          }}
          tertiary={{ label: '取消', onPress: onClose }}
        />
      );
    case 'running':
      return (
        <FlowStatePage
          inline
          testID="audit-export-running"
          title="正在準備歷史紀錄"
          accessibilityHint="取得完整回應前，不會產生宣稱完成的歷史檔案。"
          status={{ status: 'processing' }}
          rows={[
            { label: '學校', value: view.schoolName || '—' },
            { label: '範圍', value: '本校可讀取歷史' },
          ]}
          primary={{ label: '取消這次匯出', onPress: onCancelRunning, variant: 'danger' }}
        />
      );
    case 'cancelled':
      return (
        <FlowStatePage
          inline
          title="歷史匯出已取消"
          status={{ status: 'cancelled' }}
          rows={[{ label: '檔案', value: '本次沒有產生歷史檔案' }]}
          primary={back}
        />
      );
    case 'loaded-ready':
      return (
        <FlowStatePage
          inline
          title="篩選紀錄 CSV 已準備"
          status={{ status: 'done', label: '已交給分享選單' }}
          accessibilityHint="請在系統分享選單中選擇儲存位置"
          rows={[
            { label: '筆數', value: `${view.count} 筆` },
            { label: '範圍', value: '已載入且符合篩選' },
            { label: '欄位', value: COLUMNS },
          ]}
          primary={back}
        />
      );
    case 'paged-ready':
      return view.complete ? (
        <FlowStatePage
          inline
          title="本校可讀取紀錄已備妥"
          status={{ status: 'done', label: '已交給分享選單' }}
          accessibilityHint="CSV 已準備，請在系統分享選單中儲存"
          rows={[
            { label: '筆數', value: `${view.count} 筆` },
            { label: '範圍', value: '本校可讀取的全部分頁' },
          ]}
          primary={back}
        />
      ) : (
        <FlowStatePage
          inline
          title={view.capped ? '已達紀錄匯出上限' : '紀錄匯出未完整'}
          status={{ status: 'unknown', label: '不是完整歷史' }}
          accessibilityHint="CSV 會註明範圍，這份檔案不是完整歷史"
          rows={[
            { label: '已擷取', value: `${view.count} 筆` },
            { label: '範圍', value: view.capped ? '前段紀錄（已達上限）' : '部分紀錄' },
          ]}
          primary={back}
        />
      );
    case 'demo':
      return (
        <FlowStatePage
          inline
          title="示範模式的匯出範圍"
          accessibilityHint="示範模式不會向伺服器分頁擷取完整歷史。"
          status={{ status: 'cancelled', label: '示範資料' }}
          rows={[{ label: '可匯出', value: `已載入的示範紀錄 ${view.loaded} 筆` }]}
          secondary={back}
          primary={{ label: '匯出已載入示範紀錄', onPress: onExportLoaded, disabled: view.loaded === 0 }}
        />
      );
    case 'permission':
      return (
        <FlowStatePage
          inline
          title="紀錄讀取權限已變更"
          status={{ status: 'error', label: '已停止' }}
          message="這次匯出已停止。請重新確認學校管理員身分後再試。"
          messageTone="error"
          secondary={back}
          primary={{ label: '重新確認本校管理身分', onPress: onRecheckRole }}
        />
      );
    case 'failed':
      return (
        <FlowStatePage
          inline
          title="紀錄 CSV 尚未完成"
          status={{ status: 'error' }}
          message={view.message}
          messageTone="error"
          accessibilityHint="本次沒有提供宣稱完成的歷史檔案，請確認連線後再試。"
          primary={{ label: '返回選擇匯出範圍', onPress: onChooseAgain }}
        />
      );
    case 'no-share':
      return (
        <FlowStatePage
          inline
          title="此裝置目前無法分享檔案"
          status={{ status: 'error', label: '沒有完成分享' }}
          accessibilityHint="沒有完成檔案分享。請改用支援分享功能的裝置。"
          primary={{ label: '返回管理工作台', onPress: onClose }}
        />
      );
    case 'nothing':
      return (
        <FlowStatePage
          inline
          title="目前沒有可匯出的操作紀錄"
          status={{ status: 'cancelled', label: '沒有資料' }}
          primary={back}
        />
      );
  }
}
