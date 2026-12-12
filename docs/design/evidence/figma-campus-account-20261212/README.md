# 學校帳號登入、未知結果與帳號歸屬

2026-12-12，Asia/Taipei。對應現有校園登入流程與 Figma **M156「暫時無法確認帳號」**、**M157「確認帳號歸屬」**。不將 M133 的學校帳號目錄畫面誤標為完整登入表單驗收。

## 本輪接線

- 只有服務端確認這所學校可使用校園登入，登入頁才顯示新入口；校園切換時舊能力回覆失效。
- 學號或教職員帳號、密碼、帳號屬於本人的確認，以及現行政策與成人同意皆為明確的未勾選欄位。服務端重新解析同意，不接受使用者偽造的 receipt 或舊 policy 版本。
- 登入保留原任務的站內目的地；身分衝突有返回登入與支援入口；未知結果只重新確認帳號，不自動再次傳送密碼。
- 每次交接使用短效、單次、與瀏覽器流程綁定的 handoff。只有有效的結果可以安裝平台 session。已有帳號的校方連線使用獨立 coursework session，不覆寫平台帳號。
- 與 Google 登入共用 browser Web Lock／browserFlow。晚到的 Google callback、Google start，以及取消後仍在回傳的 HTTP body 都不能覆蓋另一分頁的新登入。相關完整修正與真實跨分頁證據見 `../../../../artifacts/google-login-delivery/` 和 `scripts/qa/google-login-delivery/README.md`。
- 校方資料身分檢查恢復相容的 `user_no` 證據，但所有非空帳號別名都必須一致。沒有從 email 或顯示名稱推定學生、教師或權限。

## 驗證

| 檔案 | 結果與範圍 |
| --- | --- |
| `campus-and-existing-login-results.json` | 504 項通過；校園頁、既有登入、BFF、同意與目的地等。較後修改的 Google OAuth 檔以 Google delivery 的 376 項最終結果為準，兩組不可直接加總。 |
| `gateway-results.json` | 340 項通過；校方登入 gateway、身分證據、retention 與排程、頁面／route。 |
| `browser-results/report.json` | 真實產品元件與 CSS，320／390／1440px、深淺色、四種狀態，共 24 組；0 page errors、0 水平溢出、可點目標至少 44px。 |

瀏覽器還驗證：三個確認都可由鍵盤操作；未勾選時不能登入；未知結果不再送出登入；重新確認後清空密碼和勾選；身分衝突保留原任務。API 和 session 僅為 localhost 合成邊界，沒有使用真實校園密碼。

畫面範例：

![390px 學校帳號登入](browser-results/form-390-light.png)

![390px 未知結果](browser-results/unknown-390-dark.png)

## 尚待正式驗收

功能開關維持服務端提供的真實能力；沒有擅自開啟 production flags、設定密鑰或部署登入 gateway。正式環境還須配套 API／account-linking migration 288、現行 host package 及實際學校回應。原生密碼登入 controller 尚未接入本輪新的 `accountConsent` 契約；原生 Google 綁定已另行實作與測試。

Google callback 中未消耗的暫存交接 cookie 有 60 秒期限；其對應的上游 session handle 若未被後續交接消耗，仍依上游原有最長 24 小時期限到期。沒有把 cookie 的 60 秒期限宣稱為上游憑證已同步撤銷。
