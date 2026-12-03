# 隱私與帳號操作流程續作（2026-12-03）

本輪延續 PR #958 的 `e94442af5328f768d8d3ac0f33c3533de1158053`，並整合 `main` 的 `7d2298ea34a05613dc3a408cd428cef07ae99559`。保留效能追蹤修正、助理協定、共用工具型別、頁首／課表入口整理，以及六種角色的今日工作整理，沒有重寫其他並行分支。

## 使用者可感受到的變更

| 流程 | 原本的問題 | 本輪行為 |
| --- | --- | --- |
| 登入失敗 | 取消、同意缺漏、逾期及上游服務錯誤都顯示相同重試提示 | 區分本人確認、取消、逾期、服務暫不可用與帳號已變更；保留原任務，提供對應下一步及公開瀏覽入口。 |
| 登入前閱讀政策 | 在同分頁離開表單後，原本輸入與確認可能遺失 | 隱私與條款連結明示另開分頁，原表單保留；確認仍預設未勾。 |
| 找到資料控制 | 權利、儲存與退訂入口分散在長政策中 | 隱私頁先提供資料申請、Cookie 設定、通知與行銷退訂三個直接入口，完整政策仍在同頁。 |
| 申請刪除資料 | 從刪除說明進入申請後，還要重新找相同申請事項 | 入口只帶入 `right=delete`，不預選全部資料、不帶個資或確認。使用者仍選擇範圍並核對申請。 |
| 準備個資申請信 | 草稿出現在表單後方，焦點沒有跟進下一步 | 顯示填寫／核對／自行寄出步驟；生成後聚焦核對標題，返回修改會保留輸入並撤下舊草稿。 |
| 使用 Webmail 退訂 | 只有 mailto，沒有預設郵件程式的人必須重寫內容 | 提供完整可見草稿與複製入口；剪貼簿失敗時選取草稿，仍可手動複製，不聲稱已寄出或完成退訂。 |
| Cookie 鍵盤操作 | 儲存後首次提醒與觸發按鈕被移除，焦點可能落回 body | 保留正常 Modal 還焦，只有原焦點失效時才回到可見的主內容；不搶其他對話窗或背景同步時的焦點。 |

## 保留的安全與資料界線

- 提示值採單一、封閉白名單，不反射 `error_description` 或任意 URL 字串。只有本地驗證可產生特定登入原因；上游同名錯誤碼不冒充使用者取消、條款缺漏或本地帳號變動。
- Google 取消仍必須先通過加密交易、期限、同意、state 與 callback 驗證；混合 `code + error`、重複參數與無交易的取消仍拒絕。不改 CSRF、PKCE、既有 session 保護或撤銷順序。
- 資料申請入口只解析合法的 `right`、`scope`。重複／未知值清空，URL 的 detail、email、勾選值都不帶入。不同事項或範圍的入口會建立新表單，不沿用上一份文字、草稿及確認。
- 頁內返回修改仍是同一份告知與自行寄出的知悉；任何內容修改會使舊 mailto 失效。不增加資料上傳、持久儲存、自動寄信或自動刪除。
- 既有營運身分、素材授權、代理人驗證與部署證據缺口仍見 [上一輪 20 項對照](privacy-trust-20261203.md)，這些操作流程改善不代表它們已完成。

## 上一輪 CI 失敗的實際原因及修正

以下日誌對應舊 PR head `e94442af…`，當時的 PR merge 基準是 `1e101fd0…`；不能拿它們代替本輪整合後的驗證。

1. [Web Tests](https://github.com/Miiduoa/graduation/actions/runs/47104384906/job/144246170080)：`LoginCampusFlow.test.tsx` 六個正向登入案例沒有操作新同意欄位，因此登入守門正常拒絕。現在先驗證兩格未預勾，再實際點選，原本校園、登入參數、返回網址與儲存偏好斷言保留。
2. 同一 job 的支援頁文案斷言失敗：保留新的支援資訊，調整為「仍以學校校務系統與各處室為準」，維持學校責任歸屬與跨校適用性。
3. [Guest timetable interactions](https://github.com/Miiduoa/graduation/actions/runs/47104384994/job/144246168025)：課表本身九項通過，接續的 `campus-visual-smoke.py` 將頁尾「設定」部分匹配到兩個連結。改用 `exact=True`，保留頁尾幾何與底部導覽遮擋檢查，沒有使用 `.first()` 或移除 Cookie 入口。

本輪沒有停用測試、降低 gate、放寬同意條件或更改合併規則。

## 本輪驗證

本機產品程式與回歸腳本驗證基準：`e389fe860ca22d179b13a56f149552ff6f222e35`；之後僅補本文件。執行環境是 Node 24.22.3，專案 CI 使用 Node 22，兩者不可視為相同環境。

- Web 回歸：**26 套、686 項通過**。涵蓋登入／帳號同意、OAuth 交易與錯誤來源、申請事項的 URL 白名單、草稿與剪貼簿備援、Cookie 焦點、瀏覽器推播退訂、支援文案，以及 AppHeader／Calendar、AppFrame 與新主分支助理角色／工作情境整合。
- 44 個變動 Web TypeScript／TSX 檔案 ESLint：**0 errors、4 warnings**；四則來自 `NuniApp.tsx` 原有的 effect 內狀態更新，未停用規則。
- Next Webpack production build **exit 0**，編譯、完整 TypeScript、15 個靜態頁面產生、路由與 build traces 完成。保留兩則既有 `todaySenseAgentRuntime.ts` 動態相依警告，沒有忽略型別錯誤或停用 tracing。本輪依賴放在專案目錄內，建置沒有再出現上一輪外部 symlink 導致的 27 個 runtime 檔遺失警告；standalone 尚未獨立啟動或部署驗收。
- `scripts/campus-visual-smoke.py` 以 Python AST 檢查語法；這只確認修改後的腳本可解析，不代表本機已跑過瀏覽器視覺流程。
- React 檢視確認新表單狀態採惰性初始化，新的申請事項用明確 key 重建表單，非同步複製以版本避免過期回覆；Cookie 訂閱有清理，背景儲存同步不搶焦點。沒有新增遠端資料請求或第三方 SDK。
- 第一輪正式建置發現 Next 產生的 `PageProps` 不接受整個函式參數預設成可省略；已移除該預設值，保留可選的 `searchParams`，沒有略過 TypeScript。
- `git diff --check` 通過。

可重現指令（從 `apps/web` 執行；依賴需先依專案鎖檔安裝）：

```sh
node ../../node_modules/vitest/vitest.mjs run \
  src/app/classroom/account/page.test.tsx src/app/login/page.test.tsx \
  src/app/privacy/page.test.tsx src/app/privacy/requests/PrivacyRequestForm.test.tsx \
  src/app/privacy/requests/page.test.tsx src/app/support/page.test.tsx \
  src/app/unsubscribe/BrowserPushUnsubscribe.test.tsx \
  src/app/unsubscribe/MarketingUnsubscribeDraft.test.tsx src/app/unsubscribe/page.test.tsx \
  src/components/AppFrame.test.tsx src/components/AppHeader.test.tsx \
  src/app/calendar/page.test.tsx src/components/LoginCampusFlow.test.tsx \
  src/components/NuniSignIn.test.tsx src/components/privacy/CookiePreferences.test.tsx \
  src/features/nuni/NuniApp.test.tsx src/lib/browserPushSubscription.test.ts \
  src/lib/cookieConsent.test.ts src/lib/loginIssue.test.ts src/lib/nuni/server.test.ts \
  src/lib/privacyRequest.test.ts src/lib/server/accountConsent.test.ts \
  src/features/nuni/Assistant.roleBriefing.test.tsx \
  src/features/nuni/assistant/AssistantRoleTasks.test.tsx \
  src/features/nuni/assistant/AssistantWorkContext.integration.test.tsx \
  src/lib/nuni/assistantV2/roleBriefing.integration.test.ts
NODE_OPTIONS=--max-old-space-size=6144 NEXT_TELEMETRY_DISABLED=1 \
  node ../../node_modules/next/dist/bin/next build --webpack
```

這是原始碼與本機回歸證據；尚未完成真實瀏覽器／讀屏驗收、原生新安裝、正式環境網路驗收，亦未寄信、刪除資料或取消真實通知。登入與個資變更仍遵循既有獨立人工審查與目前 GitHub ruleset，不能以本機測試或 AI 檢視取代。

## 發布後的 GitHub 瀏覽器檢查

在 head `0663f7e269bf90f25172aedee9d8754521d0bb03` 讀取實際 CI 日誌後，另外確認兩個互不相同的問題：

- [Guest timetable interactions](https://github.com/Miiduoa/graduation/actions/runs/47139222613/job/144369802576)：安裝、production build 與課表九項互動通過；後續 `campus-visual-smoke.py` 的登入鍵盤測試仍假設校方連結的下一個 Tab 是 Google 按鈕，沒有涵蓋新增同意欄位及政策／聯絡連結。腳本已改為實際走過完整 Tab 順序、確認兩項都未預勾，再用空白鍵操作，並保留原本焦點可見、未遭遮擋及 viewport 斷言；沒有直接 focus 到 Google 按鈕略過表單。換行連結以每個實際文字片段的 ClientRect 檢查遮擋，仍要求全部片段通過。修改後 Python AST 與 diff 檢查通過，沒有在本機執行瀏覽器。
- [Navigation, motion and feedback](https://github.com/Miiduoa/graduation/actions/runs/47139222501/job/144369801852)：三次 Playwright system dependencies 安裝均找不到七個字型套件的 candidate；apt 輸出只列 Microsoft 來源，沒有 Ubuntu archive/security 來源，也沒有提供 `/etc/apt` 設定以確證原因。畫面 build 與 UI 斷言尚未執行，後續 `source-sha256.json` 缺少是前序安裝失敗造成。已要求單獨重跑失敗 job；保留原安裝守門，不以不完整證據改寫 runner 套件來源。

這些是已發布 head 的觀測結果；鍵盤腳本修正後仍須看新 head 的 CI，不能把前一版的成功或失敗直接套用。此處不宣稱整批瀏覽器驗收已完成。

後續 head `6b7d9bca151259e456007ee9c54226b2d996efa0` 的 [Guest timetable interactions](https://github.com/Miiduoa/graduation/actions/runs/47143171310/job/144383930865) 已回報 **success**，包含 production build 與修正後的登入鍵盤／課表流程。這是該精確 head 的 GitHub 瀏覽器證據，不是本機瀏覽器操作，也不能取代再次整合 `main` 後的新 head CI。

## 主分支前進造成的 CI 事件不一致

head `6b7d9bca151259e456007ee9c54226b2d996efa0` 的 [Spatial 分類](https://github.com/Miiduoa/graduation/actions/runs/47143171299/job/144383930770) 與 [Mobile 分類](https://github.com/Miiduoa/graduation/actions/runs/47143171146/job/144383928308) 收到的 `PR_BASE_SHA` 是 `e891d74f…`，但 GitHub checkout 的合成 merge `bc762e21…` 第一父節點已是新 main `7d2298ea…`，第二父節點仍是 `6b7d9bca…`。精確父節點 guard 正確拒絕此不一致，訊息為 `Checkout does not match the event merge commit and both exact PR parents`；Mobile PR result 是前序分類失敗的連帶結果。

處理方式是保留 guard，整合 `main` 的 `7d2298ea…`，重跑上述 26 套整合測試與 production build，再以新 head 發布並檢查新事件。沒有放寬 SHA 驗證、繞過合併規則或把舊 job 重跑視為必然修復。
