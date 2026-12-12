# Google 登入交付與跨分頁協調驗收

```sh
node scripts/qa/google-login-delivery/build.mjs
node scripts/qa/google-login-delivery/check.mjs
```

使用 Node 22；可用 `NUNI_CHROMIUM`、`NUNI_PLAYWRIGHT_MODULE` 指定本機瀏覽器與套件。結果、截圖、實際來源雜湊在 `artifacts/google-login-delivery/`。

瀏覽器執行實際 Google 完成頁、校園登入表單、同一份 browserFlow helper 與樣式；session provider、Next link 與 fetch 是明確的本機 synthetic 邊界，沒有正式帳號或遠端寫入。Web Locks、跨分頁共享 localStorage、鍵盤與頁面導覽使用 Chromium 真實行為。

驗收涵蓋 1440px、320px 深色、390px/200% 文字；鍵盤取消後即使回應忽略 abort，鎖仍保留到 body 結束且不晚跳頁；Google 與校園登入在同源的不同分頁互相阻擋，釋放後重用同一 browserFlow；已有帳號、登出待確認、過期登入與原任務返回。

服務端 Vitest 使用實際一次性 ledger，覆蓋舊 callback 不設 active cookie、fresh POST、原 Google state/consent、pendingLogout、單次 consume/claim、兩種登入雙向競態、過期與撤銷所有權。callback 中只有加密 HttpOnly pending，沒有 Google idToken 或密碼；pending 為 60 秒。未被消費的上游 Google handle 仍依現行 API 最長 24 小時到期，這次沒有變更上游 session 契約或新增背景清理工作。

Google start 也不改寫登入 cookie：已有帳號或登出待確認時回到登入頁顯示 `session_changed`，換帳號由既有「登出並切換帳號」完成。匿名 start 的晚回應只建立自己的 Google transaction，不能清除另一分頁剛完成的校園登入。
