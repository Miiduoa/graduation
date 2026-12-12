# 原生「我的」、權限與留意設定預覽

直接匯入目前 checkout 的 React Native 正式元件，使用合成學生資料及受控讀取。
這份 RN-web 預覽用於版面與元件互動，不是 iOS／Android 實機或完整登入／導覽驗收。

```sh
node scripts/qa/native-account-design/build.mjs
python scripts/qa/native-account-design/check.py
```

可用 `CHROME_PATH` 指定可執行 Chromium。輸出位於已忽略的 `artifacts/native-account-design/`。
`manifest.json` 記錄實際來源 SHA-256 與替身邊界。檢查只容許預覽目錄的 GET 請求，
所有寫入都回傳未確認；不合成成功回執，不接觸真實帳號或儲存資料。

替身只涵蓋登入／資料、導覽、裝置 API、安全區與 Expo asset loader；
正式的表單、狀態保護、主題、互動元件與 SVG parser 保持原樣。
`SvgUri` 使用專案內原始 Figma SVG，沒有抽取或重新繪製路徑。
Ionicons 在這份預覽省略，Figma 帳號圖示保留；原生通知許可與原生 SVG 資產打包仍需實機驗收。
