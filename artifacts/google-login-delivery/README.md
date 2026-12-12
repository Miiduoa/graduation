# Google 登入競態修正驗證（2026-12-12）

最後 7 個測試檔共 **376 項通過、0 失敗、0 略過**。`vitest-results.json` 是單次完整 scoped run 的原始結果；`verification-manifest.json` 記錄產品、保留的整合來源、測試檔與報告 SHA-256。受影響產品與測試檔的 ESLint 為 0 error、0 warning。Web strict TypeScript 由主協調者整合執行。

Chromium **16 項檢查通過**，報告為 `browser-results.json`。`source-sha256.json` 是當次瀏覽器建置的實際來源輸入。保留 11 張截圖，覆蓋窄版、深色、放大文字、鍵盤取消、雙向跨分頁 Web Locks、原任務恢復、已有帳號與登出待確認。認證/session 與 HTTP 回應是本機 synthetic 邊界；Web Locks、localStorage、頁面導覽與鍵盤是實際瀏覽器行為。

Google callback 只寫入個別流程的加密 HttpOnly pending，沒有 active session cookie。完成頁以與校園登入相同的 Web Lock 和 browserFlow 發送 fresh POST，確認目前帳號、原 Google state、同意版本與 60 秒期限，經一次性 consume、fresh principal 與最後 claim 後才交付 session。重播不能撤銷已交付 handle，也不能先蓋掉較新的校園 epoch。取消、背景載入與逾時不自動重送；回應忽略 abort 時，仍等待實際 promise 結束才釋放鎖。

Google start 遇到現有 session 或 pendingLogout 時保留 cookie，回到原登入入口顯示 `session_changed`；匿名 start 也不清除 session。換帳號仍由原本明確「登出並切換帳號」入口完成。慢 start 晚於校園登入成功回來時，已用實際 campus complete 與 cookie jar 回歸驗證不會清除新帳號。

未消費的 Google handle 仍受既有上游最長 24 小時 TTL 限制；這次沒有修改 API session 契約、規則、部署或新增背景清理工作。完整重建指令與測試範圍在 `scripts/qa/google-login-delivery/README.md`。可重建的 bundle 與失敗過程暫存輸出沒有保留。
