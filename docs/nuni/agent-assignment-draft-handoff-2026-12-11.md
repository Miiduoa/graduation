# 作業準備到正式繳交的草稿接續

日期：2026-12-11（台北時間）

接續版本：`f02135ece9748f7e2332537c0229658ba1590c9c`，PR #1128。

## 這次處理的使用者問題

助理的作業準備介面已能填文字、選附件和預覽，但原本的「繼續處理」只帶作業識別到正式作業頁。準備介面使用 `prepareOnly`，文字和 File handles 沒有接到目的頁的 `initialDraft`，使用者必須複製文字並重新選檔。

這次讓同一份作業的準備內容接著進入既有繳交流程。準備、草稿接手與校方繳交成功是三個不同狀態；正式送出仍由使用者預覽、確認後執行。

## 使用流程

1. 在助理的作業準備介面填寫內容、選擇附件。
2. 按「帶著草稿繼續處理」，使用 Next App Router 在同一分頁開啟該份作業。
3. 目的頁重新核對平台身分、學校連接與作業來源，再執行 fresh prepare。
4. 核對通過後，恢復文字與原始 File handles；不沿用上傳結果、確認勾選或先前的送出狀態。
5. 使用者在原正式編輯器預覽、確認；沿用既有上傳、送出及讀回結果流程。

正在開啟頁面時再次操作只重試同一份接續，不建立另一份草稿；同步導航失敗時，原編輯內容仍在。目的頁讀取失敗可重新核對，尚未成功接手的交接不會提前消耗。

## 資料與身分界線

交接資料只存在目前 browser document 的記憶體，十分鐘到期。最多五份，沿用編輯器的 20,000 字、四個檔案、單檔 10 MB、合計 20 MB 限制。

URL 只有隨機識別碼與原有校園／課程／作業／連接版本識別，不含作業內容、檔名、平台 session 或 File bytes；不寫入 localStorage、sessionStorage 或後端草稿服務。

交接綁定平台 owner、平台 session context、PU、連接 revision、courseId、homeworkId。目的頁使用剛核對的身分讀取，URL 不能提供權限；任一身分不符就拒絕。Firebase 身分不能接手平台 session 的交接。

同分頁的 Next client navigation 保留記憶體與原 File 物件。重新整理、全頁重新載入、另開分頁或超過期限後，交接無法恢復；當下顯示失效狀態，不顯示已恢復或已繳交。

## 失敗與既有資料

- 課務清單回應不完整、找不到唯一作業、課程不符或連接過期時，不讀取或套入草稿。
- fresh prepare 等待期間，內容保持隱藏；成功後再次核對範圍與期限，才恢復並消耗識別碼。
- 已有不同本機草稿時，讓使用者選擇「保留原草稿」或「使用帶入草稿」，不自動合併或覆寫。
- 五份本機草稿容量已滿時，保留原資料與尚未接手的交接。
- 原作業有一筆繳交尚待核對時，保留原操作紀錄，不把新草稿接到舊 operation，也不讓舊回執清掉新草稿。核對原操作後，可經同頁「返回作業清單 → 重新開啟作業」重新取得來源並接手新稿。
- 切換帳號、平台 session、綁定版本或查詢目標會退休晚到的結果；同一識別碼不能被兩個目的編輯器重複接手。

## 原有安排時段的後續缺口

目前作業準備排程已搜尋今天起七天，真正限制是只使用兩堂已知課程之間的空堂。單堂課、無課日或最後一堂課後不會自動被當成可用時間。本次優先修正會讓使用者重做已輸入內容的草稿斷點；明確選擇可準備日期與時間範圍的排程功能，仍屬後續工作，沒有在本次放寬既有排程條件。

## 發布與成效

本輪接續同一 PR，不另外建立一套 Agent 繳交 API。使用者是否更願意使用仍需實際驗收；可觀察的是「助理準備後能否免重填地完成正式處理」，不能把草稿已接手當成作業已完成。

正式發布仍須核對目前 PR head、main、必要 CI／CodeQL、指定 App 審查與既有部署流程。

## 本輪元件與整合測試

Node 22.23.5、pnpm 10.28.2；檔案串行執行，沒有增加既有 timeout 或跳過測項。

| 範圍 | 完整測試檔 | 通過項數 |
| --- | ---: | ---: |
| 記憶體交接與 URL parser | 2 | 57 |
| 助理來源、編輯器接手、既有 Assistant TronClass | 3 | 62 |
| 既有 pending／confirmation 繳交回歸 | 2 | 25 |
| Workspace 與真 session provider 整合 | 2 | 175 |
| 合計 | 9 | 319 |

同一檔案的重跑不重複計數，也不與前一輪 867 項相加。測試涵蓋 File 身分與內容欄位、過期／重播、錯帳號與綁定、StrictMode、兩個接手者競爭、晚到 source invalidation、既有草稿衝突、來源單飛重試、目的 prepare 重試、舊 pending 核對後從實際 UI 接回新稿。

可從 repository 根目錄重跑：

```sh
pnpm --filter web exec vitest run --maxWorkers=1 --no-file-parallelism \
  src/lib/tronClassDraftHandoff.test.ts \
  src/lib/tronClassWorkLanding.test.ts \
  src/features/nuni/assistant/AssistantTronClassHandoff.test.tsx \
  src/features/tronclass/TronClassAssignmentHandoff.test.tsx \
  src/features/nuni/Assistant.tronclass.test.tsx \
  src/features/tronclass/TronClassAssignmentPending.test.tsx \
  src/features/tronclass/TronClassAssignmentConfirmation.test.tsx \
  src/features/tronclass/TronClassWorkspace.test.tsx \
  src/features/tronclass/TronClassWorkspaceSession.test.tsx
```

## 真實 Next 路由驗收

使用 Node 22.23.5、Next dev Turbopack、Chromium 158.0.8127.0，執行七個情境，全部通過；共擷取 28 張畫面，沒有頁面 JavaScript 錯誤或橫向溢位。

| 情境 | 驗證結果 |
| --- | --- |
| 320 px 與 1280 px，各自亮色、深色，共四例 | 同一個 Next document 接續原文字和附件，經正式預覽與確認後，各上傳一次、送出一次 |
| 目的頁 prepare 暫時失敗後重試 | 原文字、換行與附件保留，成功核對後才恢復 |
| 等待 prepare 時平台 session 改變 | 拒絕舊草稿，沒有上傳或送出；晚到回應不回填 |
| 舊 pending 操作核對完成後重新開啟 | 新稿不被舊回執消耗，重新 sync／prepare 後接手，再由使用者送出一次 |

兩個路由由真正的 Next 前端提供，API 使用攔截的合成資料。驗證包含 RSC 導頁、prepare 完成前不顯示草稿與不寫入、URL 與瀏覽器儲存不含私有內容，以及送出時附件與原始 303 bytes 完全一致（SHA-256 `cc0c10e4181d8d24d694b3cec34c3a75788992eb8277e7c03994da977310b0e9`）。沒有使用真實校方帳號或正式寫入端。

草稿介面在瀏覽器驗收後僅修正來源的兩句舊文案及縮排，移除「正式繳交請使用 TronClass 原頁」的錯誤指引，並將準備提示接到站內作業頁；這個文字差異由既有助理準備及唯讀 fallback 兩個測項再次驗證。七例瀏覽器紀錄對應文案修正前的功能版本，沒有把它們宣稱為正式環境驗收。

```sh
QA_CHROMIUM_EXECUTABLE=/path/to/chromium \
  python scripts/tronclass/check-draft-handoff-browser.py
```

腳本預設使用 Turbopack，可用 `TRONCLASS_HANDOFF_ORIGIN` 指向已啟動的本機 Next。原先測試 webpack 模式時，既有 instrumentation 匯入鏈在 `backend/functions/tronClassScraper.js` 的 Node `https` 模組解析失敗；未修改該程式、Next 設定或排程器，使用專案預設的 Turbopack 完成以上流程。完整 production build 仍待既有 CI，這次未將 dev server 成功當作 production build 通過。

## 靜態檢查

使用原 Web tsconfig 的 strict options，納入草稿接續的七個修改測試 roots、Vitest setup、型別宣告及其轉入的產品相依，focused TypeScript 檢查 exit 0、沒有診斷。沒有放寬原 tsconfig 或 CI。草稿接續修改的 13 個 Web TypeScript 檔案分組通過 ESLint；提交相對 main `279cb1aa33d7257edc14b63bf6222a92153945e3` 的完整 UI design gate 與 diff 檢查通過。

完整 Web 型別檢查與 production build 不在這份本機 focused 結果的涵蓋範圍；仍須由目前 PR head 的必要 CI 通過。

## 審查追加：校方登入憑證更新

[PR 的 P2 討論](https://github.com/Miiduoa/graduation/pull/1128#discussion_r4876407621) 指出：課務安排讀取 `/api/profile` 得到新 cookies 後，原程式只將它們傳進當次查詢，未寫回既有加密 binding。下一步確認或追蹤重新取得 binding 時仍可能使用舊憑證。

先以回歸測項確認舊版本沒有呼叫持久化，再修正 `tronClassCourseworkAdapter`：校方學生身分通過後，重新驗證平台 session 與課務讀取授權，再沿用 `bindings.refreshCookies` 的 compare-and-swap 儲存。原 helper 核對 owner、revision、學生、帳號、到期時間與原 cookie jar，晚到回應無法覆蓋較新的憑證；它也不延長連接期限或變更身分。更新後再檢查授權、連接與取消狀態，才繼續讀課務。

身份不符、平台 session 改變、撤回授權、換綁、取消或 CAS 衝突均停止，沒有回退到舊 jar；新憑證不出現在回傳的課務資料。這部分是伺服器課務來源的修正，與上面的七例草稿前端瀏覽器驗收分開驗證。

追加完整執行三個相關測試檔，163／163 通過：`tronClassCoursework.test.ts` 49 項（原 34＋新增 15）、`tronClassCourseworkHandler.test.ts` 11 項、`tronClassBinding.test.ts` 103 項。涵蓋先持久化再讀取、下一個請求取得新憑證、錯誤身分不更新、驗證期間與 CAS 前後的競態，以及真 binding 儲存的保密、期限與晚到更新防護。兩個修改檔案 ESLint 通過；以上三個 test roots、Vitest setup、型別宣告與轉入相依，以原 strict options 另行檢查，exit 0、沒有診斷。

本輪草稿接續與追加修正合計完整執行 **12 個測試檔、482 項**；不重複計入定向重跑，也不與前一輪 867 項相加。

```sh
pnpm --filter web exec vitest run --maxWorkers=1 --no-file-parallelism \
  src/lib/nuni/assistantV2/tronClassCoursework.test.ts \
  src/lib/nuni/assistantV2/tronClassCourseworkHandler.test.ts \
  src/lib/server/tronClassBinding.test.ts
```
