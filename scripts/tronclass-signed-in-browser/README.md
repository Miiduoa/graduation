# TronClass 登入狀態瀏覽器驗收

用正式的 `GuestAuthProvider`／`useAuth`、`SchoolSessionNoticeProvider`、`SignInPrompt` 與
`SchoolAccountRequired` 組成一頁，檢查 TronClass 登入後不會再被叫去登入：

- `guest`：沒登入的人照舊看到頁面自己的登入連結（對照組）。
- `settling`：TronClass 已登入、校園身分還在確認，頁面等待，不顯示登入連結。
- `failed`：校園身分確認失敗，顯示原因與「重新確認校園身分」，按下後回到確認中。

每個狀態都在 1280 與 320 寬、淺色與深色各跑一次，並檢查沒有水平捲動、沒有頁面錯誤、
沒有對外連線。只有 Next 導覽、平台登入狀態與外框是假資料，不連任何真實帳號或服務。

```bash
python scripts/tronclass-signed-in-browser/run.py
```

需要 Node 22、已安裝的 workspace 套件、Python Playwright 與 Chromium。截圖與 `report.json`
放在 `tmp/tronclass-signed-in-browser`（可用 `SIGNED_IN_BROWSER_OUTPUT` 改）。
