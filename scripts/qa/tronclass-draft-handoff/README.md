# TronClass 草稿接續驗收

對應 Figma：M163 `69:6847`、M200 `79:5799`、M164 `69:6877`，接續到現有 M153 作業編輯器。

```sh
node scripts/qa/tronclass-draft-handoff/build.mjs
node scripts/qa/tronclass-draft-handoff/check.mjs
```

使用 Node 22。`NUNI_CHROMIUM` 可指定 Chromium，`NUNI_PLAYWRIGHT_MODULE` 可指定 Playwright 套件位置。預設位置是這次工作環境的既有瀏覽器與套件。建置與檢查結果放在 `artifacts/tronclass-draft-handoff/`。

實際元件包括助理編輯器、唯讀預覽、記憶體交接、TronClass 工作區、草稿衝突選擇、來源有效性檢查及送出紀錄恢復。測試邊界是登入狀態、Next 路由與共用外框，以及明示為 synthetic 的 HTTP 回覆；沒有連接學校帳號、上傳附件或繳交作業。`source-sha256.json` 列出建置時實際使用的每個來源檔案及替換邊界。

檢查覆蓋 320px 淺色、390px 深色、1440px/200% 文字，鍵盤接續、預覽返回、同一份文字與 File 保留，以及兩種草稿衝突選擇。衝突情境保留背景工作區，對應既有的持續掛載助理介面；單純接續情境會卸載來源元件。返回衝突來源時會重新掛載來源，再以相同 requestId 找回尚未消耗的記憶體草稿。

安全與行為回歸另外由 helper/component tests 驗證：owner/context/school/revision/course/homework 隔離、10 分鐘期限、記憶體上限、來源失效、跨帳號清除、fresh prepare、未知或失敗的 operation lookup、已存在送出紀錄，以及取消/恢復/正式確認。所有記憶體交接均不能自動上傳或繳交；既有手動送出流程仍保留。
