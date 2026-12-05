# 校園登入的 Chromium 元件驗收

`check.py` 提供 `run_campus_login_checks(browser, report, output, node)`，由既有
`scripts/tronclass/check-browser.py` 在原本的 20 個工作區情境完成後呼叫，重用同一個
Chromium instance。固定執行 **11 個情境**，少跑任何一個都會失敗。成功時回傳新增的
`scenarios`、`captures` 計數，並將逐項結果加入原報告。

## 真實執行與合成邊界

- esbuild 直接編譯真正的 `CampusAccountEntry`、`NuniSessionProvider`、安全返回路徑判斷、
  全域／登入元件 CSS。React 使用 Web 已安裝的版本；只將 `next/link` 換成原生 `<a>`。
- 單一 HTTP server 綁定 `127.0.0.1` 的隨機 port，提供隔離靜態頁及合成
  `/api/nuni/session`、`/auth/platform/campus/start`、`/complete`。
  這些是**合成 HTTP 回應，不是真正 BFF 或學校登入驗收**。
- 一般情境使用原生 `fetch`、Web Locks、localStorage、cookies 與 `location.replace`。
  兩頁在同一個 browser context、同一個 origin 開啟，共用原生鎖與儲存空間。
- 唯一 `late-transport-keeps-native-lock` 情境明確包裝 `fetch`：仍送出真實 loopback HTTP，
  但故意忽略 AbortSignal、延後 promise 的 settlement，以測試取消後舊傳輸尚未結束的分支。
  這不是對原生 fetch 取消行為的宣稱；原生取消另有獨立情境。
- `pagehide-clears-input` 對真實元件發出帶 `persisted` 的 `PageTransitionEvent`，
  驗證已註冊的清理 handler，並不宣稱已完成跨瀏覽器的 BFCache 驗收。
- 缺少 Web Locks／拒絕 localStorage 只在各自的隔離 context 中注入；產品程式沒有測試 hook、
  新旗標或正式路由。原本的 feature flags 保持不變。
- 每個 context 阻擋全部外部 HTTP 與 WebSocket，停用 Service Workers；fixture 另帶
  `connect-src 'self'` CSP。不使用真人帳密、不聯絡正式服務、不發布或寫入正式資料。

## 11 個情境

| 情境 | 核對行為 |
| --- | --- |
| consent-sign-in-desktop-light | 未勾同意不能送出；送出後立即清密碼／同意；start→complete；不可信初始返回網址正規化；鍵盤焦點可見 |
| link-existing-mobile-dark | 真 Session provider 讀合成身分；link 請求帶 `X-Campus-Session`；不走 complete、不換既有 cookie |
| two-pages-native-lock | 第一頁的真 HTTP 被扣住時，第二頁不能傳帳密；釋放後才可再送；兩次使用同一個 browser flow |
| cancel-native-fetch | 原生取消後不自動重試、不完成登入、不導頁，要求重新確認帳號 |
| late-transport-keeps-native-lock | 明確控制的舊 fetch 尚未 settle 時仍持有原生鎖；延遲成功回應不能導頁、complete 或自動重試 |
| pagehide-clears-input | 帳號、密碼及同意立即清空 |
| missing-web-locks | 不能安全協調時停止，沒有帳密請求 |
| blocked-local-storage | 儲存拒絕時停止，沒有帳密請求 |
| unknown-error-redaction | 未知上游回應只顯示固定訊息；不露出合成私密 marker |
| unsafe-completion-redaction | 不安全的 complete 返回網址被拒絕，沒有外部導頁 |
| responsive-and-theme | 320px／200% 文字與 1440px；加上登入案例的 390px、明暗主題，檢查橫向溢出及控制項裁切 |

報告只記錄合成請求計數、固定錯誤分類與布林結果，不寫入輸入帳密、request body、
原始 browser flow 或上游私密內容。截圖前必須確認密碼欄已空白；失敗只保留情境、固定階段、
exception type 及請求計數，不保存 Playwright 原始錯誤訊息。
`source-sha256.json` 以 `sha256:` 前綴記錄實際 product inputs、helper、manifest 與 lockfile 指紋。

## 執行

使用專案現有的 Node 22.23.5+（未滿 23）、frozen dependencies、Playwright **1.57.0** 與其
Chromium。沒有新增 dependency、workflow 或安裝來源。

```sh
node scripts/tronclass/campus-login-browser/build.mjs artifacts/tronclass-browser/campus-login-fixture
python -m unittest discover -s scripts/tronclass/campus-login-browser -p 'test_check.py' -v
python -m py_compile scripts/tronclass/campus-login-browser/check.py
# Web standalone build 準備好後，透過既有入口執行完整瀏覽器驗收：
python scripts/tronclass/check-browser.py
```

HTTP contract tests 會真的開啟 loopback server，核對合成協定、同意／來源拒絕、延遲回應、
cookie 邊界、任意檔案拒絕與報告去識別。它們不替代 Chromium 的 11 個情境。

2026-12-05 本地環境缺少 Chromium，官方 Playwright 安裝來源回傳 403；本地僅能完成
bundle、Python 編譯與 HTTP contract tests。真正 Chromium 的通過數以相同 commit 的
GitHub Build Web 執行記錄與 artifact 為準，不將本地準備結果宣稱為 browser pass。
