/**
 * 門市接單狀態的變更流程（Figma R122–R133）：開放、暫停、恢復門市接單。
 *
 * - 開放與暫停需要先核對內容（「我已核對內容」）才送出；恢復直接送出。
 * - 只有伺服器回傳新的門市狀態後才顯示「門市已…接單」。
 * - 送出失敗或結果未確認時顯示「{動作}未完成」，不宣稱已變更。
 */
export type MerchantAvailabilityChange = 'activate' | 'pause' | 'resume';

export type MerchantAvailabilityCopy = {
  /** 編輯／檢視步驟標題，例如「暫停門市接單」。 */
  action: string;
  /** 核對步驟標題；恢復接單沒有核對步驟。 */
  confirmTitle: string | null;
  /** 核對步驟的送出按鈕。 */
  confirmLabel: string;
  /** 伺服器確認後的標題。 */
  doneTitle: string;
  /** 「變更」列；開放接單改列出營運設定。 */
  change: string | null;
};

export const MERCHANT_AVAILABILITY_COPY: Record<MerchantAvailabilityChange, MerchantAvailabilityCopy> = {
  activate: {
    action: '開放門市接單',
    confirmTitle: '確認開放門市接單',
    confirmLabel: '確認啟用門市',
    doneTitle: '門市已開放接單',
    change: null,
  },
  pause: {
    action: '暫停門市接單',
    confirmTitle: '確認暫停門市接單',
    confirmLabel: '確認暫停接單',
    doneTitle: '門市已暫停接單',
    change: '暫停接受新訂單',
  },
  resume: {
    action: '恢復門市接單',
    confirmTitle: null,
    confirmLabel: '恢復接單',
    doneTitle: '門市已恢復接單',
    change: '重新接受新訂單',
  },
};

export const MERCHANT_BLOCKED_TITLE = '尚有啟用條件未完成';

export type MerchantPrerequisiteRow = { label: string; value: string; detail: string | null };

/**
 * 「尚有啟用條件未完成」的條件列（R126）。只列出伺服器回報缺少的條件，
 * 以及本機還沒儲存的營運設定草稿。
 */
export function merchantPrerequisiteRows(input: {
  missingRequirements?: readonly string[] | null;
  unsavedSettings: boolean;
}): MerchantPrerequisiteRow[] {
  const missing = new Set(input.missingRequirements ?? []);
  const rows: MerchantPrerequisiteRow[] = [];
  if (missing.has('settings') || input.unsavedSettings) {
    rows.push({
      label: '營運設定',
      value: '待完成',
      detail: input.unsavedSettings ? '尚有未儲存草稿' : null,
    });
  }
  if (missing.has('menu')) rows.push({ label: '首次菜單', value: '待完成', detail: '尚未建立' });
  if (missing.has('online-payment'))
    rows.push({ label: '收款資格', value: '待完成', detail: null });
  return rows;
}

/** 依目前門市狀態決定下一個可做的變更；停權或未知狀態沒有變更。 */
export function merchantAvailabilityNext(locationStatus: string): MerchantAvailabilityChange | null {
  if (locationStatus === 'open') return 'pause';
  if (locationStatus === 'closed') return 'resume';
  return null;
}

/**
 * 伺服器回傳的門市狀態是否就是這次變更要的結果。只有符合時才能顯示
 * 「門市已…接單」；例如重複啟用時伺服器可能回傳已暫停的門市。
 */
export function merchantAvailabilityConfirmed(
  change: MerchantAvailabilityChange,
  receipt: { activated?: boolean; locationStatus: string; publicAccess: boolean },
): boolean {
  if (change === 'pause') return receipt.locationStatus === 'closed' && !receipt.publicAccess;
  return receipt.activated !== false && receipt.locationStatus === 'open' && receipt.publicAccess;
}
