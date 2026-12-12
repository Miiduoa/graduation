# CI 補正與最終整合證據包

[evidence.zip](evidence.zip) 保存原始資料；`archive-index.json` 可核對每個封存項目的 bytes 與 SHA256（以 `sha256:` 前綴識別）。

- `initial-followup/`：最先三個 browser CI 問題的失敗、根因與修復。
- `mobile-main/`：導航互動、通知整合、型別／lint、舊完整 CI 與中間去重帳本。
- `mobile-boundaries/`：三個測試邊界的原 6 failures 與最後 24 passed。
- `final-main/`：精確 81fe1c18 的正式建置、403 項回歸、Web 型別、原完整校園 63 checks 與 61 張畫面。
- `final-main-label/`：最新 main 合併後的一行 Mobile 標頭與既有 22 案例、產品型別及 lint；Web 建置來源未變的 Git 比對證據。
- `test-ledger/`：最後 Web140／Mobile49 檔逐項去重，來源不足的 execution head 保留 null。
- `security/`、`security-independent-review/`：102 個來源 digest proof、43 tests、110 真 scanner 控制、預設規則與歷史掃描；獨立程序不是人工核准。
- `earlier-runtime/`：69090dd 的先前建置／型別及單元結果，沒有與最終數量重複相加。

TronClass 最新 97 張截圖與其原始報告另置於 [all-captures.zip](../browser/all-captures.zip)。所有外部校方操作皆由合成資料驗證，沒有真人正式寫入。
