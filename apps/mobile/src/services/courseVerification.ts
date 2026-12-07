import * as firebase from '../firebase';

/**
 * 課程認證目前沒有伺服器端支援：正式資料下，跨群組的課程清單與 verification 欄位
 * 都被 Firestore 規則拒絕（groups 只允許成員讀取、verification 不可由用戶端寫入），
 * 畫面只會空白或失敗。所以入口只在示範資料模式、且是本校管理員時出現；
 * 接上伺服器端的認證 API 後再開放。
 */
export function courseVerificationEntryAvailable(auth: { isAdmin?: boolean | null }): boolean {
  // 部分測試只替換 getDb；判斷不到資料模式時視為正式資料，不開放入口。
  return Boolean(auth.isAdmin) && firebase.isFirebaseMockMode?.() === true;
}
