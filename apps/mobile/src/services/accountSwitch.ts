/**
 * 學校登入要換成另一個帳號時，先對上一個帳號執行與登出相同的清理
 * （推播 token 解除註冊、帳號範圍的快取與離線資料、提醒、學校連線等）。
 *
 * 推播 token 存在 users/{uid}/pushTokens，只有本人能刪除；一旦換成新帳號就無法再清掉，
 * 舊帳號的通知會繼續送到這台手機。所以清理必須在交換新帳號身分「之前」完成。
 *
 * 清理本身由 AuthProvider 註冊（它擁有登出流程與畫面狀態）；登入服務只負責在交換身分前呼叫。
 */

/** 這次登入要成為的帳號。混合登入在取得學號前只知道登入帳號。 */
export type NextSchoolAccount = { uid: string } | { loginAccount: string };

/** 回傳 true 表示已登出上一個帳號；false 表示沒有需要清理的帳號（或就是同一個帳號）。 */
export type AccountSwitchCleanup = (next: NextSchoolAccount) => Promise<boolean>;

export const ACCOUNT_SWITCH_PENDING_OFFLINE_DATA = 'account_switch_pending_offline_data';
export const ACCOUNT_SWITCH_PENDING_OFFLINE_DATA_MESSAGE =
  '這台手機還有上一個帳號尚未同步的資料。請先連上網路讓資料同步完成，或先登出目前的帳號，再登入另一個帳號。';

let cleanup: AccountSwitchCleanup | null = null;

export function registerAccountSwitchCleanup(next: AccountSwitchCleanup): () => void {
  cleanup = next;
  return () => {
    if (cleanup === next) cleanup = null;
  };
}

/** 沒有掛載 AuthProvider 時（例如單獨測試服務），沒有可清理的帳號狀態。 */
export async function cleanUpBeforeAccountSwitch(next: NextSchoolAccount): Promise<boolean> {
  if (!cleanup) return false;
  return cleanup(next);
}
