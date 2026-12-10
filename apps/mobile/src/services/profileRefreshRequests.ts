/**
 * 登入流程完成（含 finalizePostLogin 寫入伺服器角色）後，要求帳號層重新讀取個人資料。
 *
 * 不能交給登入畫面：從公開入口登入後，學校 session 一就緒，公開導覽就會卸載，
 * 畫面上等待中的 refreshProfile 會被略過，角色停在登入前讀到的舊值。
 * 由 AuthProvider 註冊處理；登入畫面一定掛在 AuthProvider 之內，沒有註冊時就沒有要更新的帳號狀態。
 */

type ProfileRefreshHandler = () => Promise<void>;

let handler: ProfileRefreshHandler | null = null;

export function registerProfileRefreshHandler(next: ProfileRefreshHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** 讀取失敗不讓登入失敗；帳號層會保留錯誤狀態並提供重試。 */
export async function requestProfileRefresh(): Promise<void> {
  if (!handler) return;
  try {
    await handler();
  } catch (error) {
    console.warn('[profileRefresh] Refresh after sign-in failed:', error);
  }
}
