# 原生校方測驗流程：N16／N17／N18／N36

2026-12-12，Asia/Taipei。實作依 Figma 的四張 live design context、截圖與完整 prototype interactions；節點與畫面文字保存於 `figma-context.json`。

## 實作

`TronClassExamList` 從剛完成讀取、仍屬於目前帳號及連線版本的測驗清單，開啟精確的校方測驗。使用校方課程及測驗 ID 建立固定的官方網址，不採用任意回傳 href。只有已核對的帳號與課程角色、有效連線及工作區能力可以開啟。

`TronClassSchoolForm` 依序提供：

1. **核對校方帳號**：呈現真實課名、項目與帳號末三碼，使用者自行進入校方登入頁。
2. **確認目前帳號**：校方帳號首頁已載入後，才可明確確認並前往原項目；重新核對會建立新的 WebView 世代，舊載入事件不能通過確認。
3. **校方測驗頁**：在 App 內顯示校方原頁；校方處理驗證、作答與交卷。nuni 沒有注入答案、啟動測驗、代填或自動送出。
4. **離開確認**：保留目前 WebView，不在使用者選擇繼續時重建表單。真正離開後重新讀取測驗，只有校方回傳的交卷回條與成績才會顯示。

保留現有已作答狀態、成績、時間到自動交卷紀錄、更新時間、部分來源及錯誤狀態。錯誤或過期快取不能開啟新的測驗頁，也不把離開視為交卷成功。

## 帳號與原頁邊界

- WebView 僅允許 HTTPS 的 `tronclass.pu.edu.tw`、`identity.pu.edu.tw`；拒絕其他主機、userinfo、非標準埠與其他 scheme。其他視窗也不自動交給外部 App。
- 不注入登入 cookie、token、密碼、JavaScript 或 user-agent 偽裝。iOS 使用 incognito；Android 不呼叫會清除整個 App cookie jar 的 incognito，兩個平台都先核對帳號。**沒有宣稱 Android 的 WebView cookie jar 獨立。**
- 外部瀏覽器 fallback 必須明確點擊，且只傳最初的乾淨測驗網址，不傳可能包含一次性憑證的 CAS callback。
- fallback 以現有 `student-workspace` 開關判斷；原 legacy 呼叫的預設行為保持。
- 路由 blur、背景、連線到期或失去帳號所有權立即隱藏原頁。render 已觀察到的帳號失效不會因 A→B→A 恢復舊表單。
- 重複或晚到的開啟、關閉、重新讀取及 WebView 回呼都核對當次讀取與 visit identity。失效頁面仍可返回，但不能讀取另一個帳號。
- 正常 Strict Effects 的 setup／cleanup 不會被當作真正的帳號失效；卸載後仍由 mounted fence 擋住回呼。

## 本機驗證

`unit-results.json`：**4 個完整測試檔、68 項通過、0 失敗、0 跳過**。

- 新 SchoolForm：帳號核對、兩平台 cookie 設定、惡意網址、原頁返回、重新核對世代、route blur、背景、過期、A→B→A、Strict Effects。
- 新 ExamList 整合：精確 URL、同帳號、重複點擊、原頁離開後重新讀取、晚到關閉、來源失敗保持唯讀、失效頁面仍可退出。
- 原有完整 ExamList 回歸：課程、revision、權限及過期邊界。
- browser gate：工作區獨立開啟和 legacy 關閉互不影響；全部關閉時不開啟瀏覽器。

ESLint：0 errors、0 warnings。完整原生 TypeScript 沿用專案 `strict: false`，整合結果見相鄰 `figma-native-google-link-20261212/mobile-typecheck-final-result.json`。本文件沒有將 Jest 的原生模組 mock 視為實機視覺驗收。

重跑：在 `apps/mobile` 使用 Node 22 執行既有 Jest，指定 `TronClassSchoolForm.test.tsx`、`TronClassExamList.schoolForm.test.tsx`、`TronClassExamList.test.tsx`、`services/tronClassWebUiGate.test.ts`，加 `--runInBand`。

## 尚待正式驗收

需要實際 iOS／Android 裝置、校方驗證流程與有權限的測驗環境，驗證 WebView 相容性、校方帳號切換及原頁作答工具。校方若限制指定瀏覽器或監考工具，仍由使用者選擇官方支援方式。沒有使用正式帳號參加測驗或交卷，沒有部署 mobile build。
