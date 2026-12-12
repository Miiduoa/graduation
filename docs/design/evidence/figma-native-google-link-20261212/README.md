# 原生 Google 綁定與未知結果核對（N19／N20）

本輪核對日期：2026-12-12（Asia/Taipei）。本目錄涵蓋原生帳號設定中的 Google 綁定。這是程式及合約驗證，沒有用真實帳號執行正式綁定，亦未完成 iOS／Android 實機視覺驗收。

## Figma 來源

Figma file `0rOjDd7VMebeofIgRALBRJ`、read-only session `aea2da8a-add5-4578-be65-f51f8410820d`。已讀取 live design context、內附 screenshot 與完整 detail interaction context，保存為同名 JSON、PNG。

| 畫板 | 精確來源 | 設計與互動 |
| --- | --- | --- |
| N19 | [69:6497](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6497) | 「綁定 Google」；「目前 nuni 帳號」卡片包含登入方式、Google 是否綁定；「選擇 Google 帳號並綁定」指向 N20。返回指向 M34（5:1232）。 |
| N20 | [69:6550](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6550) | 「確認 Google 綁定」；「尚未確認結果」警示、「請重新讀取綁定狀態，再決定是否重試。」；重新確認指向 N19，返回帳號設定指向 M34。 |
| N17 | [69:6285](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6285) | 校方帳號核對設計。此處僅保存與盤點來源；完整原生校方原頁核對由 TronClassSchoolForm 的獨立改動處理。 |

兩個 Google 畫板均保留今天／助理／課務／我的四分頁，啟用「我的」。卡片 14px 圓角、16px 內距、12px 欄間距；按鈕至少 48px 並撐滿卡片內容寬度。實作以既有 theme、AICard、AIButton 加入 `NuniWorkspaceScreen.Account`，保留既有頁面導覽，不另造帳號控制器。

Figma 沒有成功畫板；成功狀態沿用同卡片並顯示伺服器已核對的「已綁定」，不讓成功內容直接消失。N20 返回動作回到目前帳號設定頂端，保留未知狀態與重新查詢入口。

## 真實合約與實作

`CampusGoogleLink` 使用目前有效的 `useNuniSession()` 及 `isSessionCurrent`。狀態來自 `account-links/google/status` 的 `currentMethod`、`methods`、`googleLink`，不依賴本機不存在的 `campusLogin` hint，不把 Figma 的 TronClass 範例當成使用者資料。

`nativeGoogleAccountLink` 新增專用 typed parser；既有 `parseNuniLoginTransaction` 的 Google consumer `pt_` 契約維持原樣。

| 操作 | 實際 API 與檢查 |
| --- | --- |
| 讀取狀態 | `GET account-links/google/status`；account 必須相同，登入方式集合不能重複或矛盾，未知欄位與不合法狀態拒收。 |
| 啟動綁定 | `POST account-links/google/start {}`；只接受固定 Google issuer/endpoints、`gl_` transaction、43 字元 nonce、openid/email/profile、最多 300 秒，並受平台 session 期限限制。 |
| 選擇帳號 | 既有原生 `requestGoogleCredential(clientId, nonce)`；沒有儲存、記錄或顯示 ID token。原生模組不可用時按鈕停用。 |
| 完成綁定 | 同一 client 真正簽發的 immutable transaction 才能使用；dispatch 前一次消耗並鎖定寫入。回覆須為同帳號的 linked/already-linked，之後還須 status 確認 methods 包含 Google，才顯示成功。 |
| 取消 | 僅系統選擇器明確取消時，對該筆 transaction 取消一次，再讀 status。不會以取消推定完成請求失敗。 |
| 未知結果 | 顯示 N20，只允許 status 核對。未知 complete 不能重送；status 明確 available 後，使用者才能手動開啟新 transaction。 |

基礎合約來源：`deploy/nuni-api/account-linking/google-link-service.mjs`、`google-link-routes.mjs`、`apps/web/src/lib/nuni/accountLoginMethods.ts` 與 `googleAccountLink.ts`。服務端寫入開關、provider 設定、重新驗證要求仍由 status 決定；此改動沒有開啟正式旗標。

## 切換帳號與原生生命週期

- render 使用 account/context/expiry 與 activity epoch 遮罩。載入、登出、錯誤、期限到期、切換帳號、route blur 或背景立即隱藏先前的登入方式與回條。
- 每次異步操作持有獨立 generation／token。舊 callback 不能解開新讀取鎖、還原舊回條或使用新帳號的 request。
- 已由使用者開啟的 Google 系統選擇器可能使 App inactive。只有仍屬於同一次選擇器、同一帳號／session、未到期的 transaction 可以保留短暫的記憶體 continuation；背景完全不送 complete。回前景先重新讀 status，核對仍 available，再完成單次綁定。
- route blur、帳號／session 改變、到期、卸載一律丟棄選擇器 continuation；後到的 credential 不會送出。這與一般「背景後自動重試寫入」不同，只有尚未 dispatch 的明確選擇器流程能接續。
- 一旦 complete 已 dispatch，continuation 立即清除。之後任何失焦、背景或網路異常只核對 status；不能重送 complete。
- 新狀態若為 reauth-required、restricted 或 unavailable，不顯示可啟動綁定的按鈕。衝突訊息也須先讀取新的 inventory；不展示 provider 的原始錯誤或帳號資訊。

## 尚未整合的校方登入入口

本輪唯讀盤點發現：現有 nuni session controller 的互動登入仍是 Google consumer，原生校方密碼登入沒有直接接入這個 controller。歷史 `d72b0dc5ff2ff693df5d8463e746f530934dd053` 的真實檔案是 `screens/tronclass/CampusAccountEntry.tsx`，同檔匯出 CampusSignIn／CampusSessionGoogleLink／CampusGoogleLink；課表檔名是 CampusTimetable。

歷史 CampusSignIn 需要不存在的 `signInCampus`／`campusLogin` session 能力，而且缺少本輪 Web/native BFF 新增的政策版本、條款與成年確認 `accountConsent`。因此未直接還原該歷史登入檔或修改 `nuniSessionController`。現有 Google 登入、校方資料連接，以及 E校園舊入口保留原合約。這份 Google 綁定驗證不代表校方密碼登入已完成。

## 本輪驗證

Node 22.23.5；Jest runInBand。正式結果位於 `google-link-final.json`、`.log`、`-command.json`：**5 suites、203/203 passed、0 skipped**；執行時間 09:25:52–09:26:02 +08:00。

涵蓋新 typed parser／寫入 client、N19／N20 畫面、完整 NuniWorkspaceScreen、既有 nuniClient 與 native Google credential adapter。具體覆蓋矛盾 inventory、consumer/parser 隔離、transaction 過期、重複與偽造 transaction、未知完成只讀核對、實際帳號入口、背景、blur、同帳號 context 更新、晚回呼、原生 chooser 接續及出錯時的鎖定恢復。

`google-link-tests` 和 `google-link-ui-tests` 保留首次測試診斷：Jest hoist 不接受 mock class 的 TypeScript parameter property；同帳號新 context 的 fresh read 是合法資料；fake timer 需在 RNTL cleanup 前回復。修正後完成上述五檔全量重跑，沒有只用 skipped pattern 報成功。

第一次全原生 typecheck（`mobile-typecheck-result.json`）於 09:23:15–09:23:41 發現獨立 SchoolForm 的 browser helper 多傳參數，Google 檔沒有 diagnostics；同輪原頁實作已補上正確 scope 參數與旗標處理。

最終完整原生 typecheck 於 **09:28:11–09:28:39 +08:00，exit 0**。證據為 `mobile-typecheck-final-result.json`、`mobile-typecheck-final.log`，命令 `tsc -p tsconfig.json --noEmit`，涵蓋此時的原生產品程式及其匯入依賴。原 tsconfig 為 `strict: false`、不包含測試檔；不宣稱原生 strict typecheck。
