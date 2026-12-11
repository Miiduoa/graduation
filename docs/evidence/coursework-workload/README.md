# 課業工作量安排：共同課務整合後回歸

日期：2026-12-11（台北時間）。接續 PR #1129 `0d389a172093d065b23d0e6b013105a91c9ca37f`，整合 main `41ad333fd255d78350bcb2784ac6a5eed5e96707`。

原有混合排程、既有 proof 扣抵與偏好接續已在共同課務程式上重跑，**18 項瀏覽器檢查全部通過**。四張截圖維持 nuni 90 分鐘＋TronClass 45 分鐘；135 分鐘中，既有核對安排涵蓋 30 分鐘，本次新增 105 分鐘。

## 這組檢查涵蓋的行為

實際使用 `ScopedStudyWorkloadPlanner`、TronClass hook、client、偏好儲存、execution hook、BroadcastChannel、共用 UI 與 `globals.css`。帳號、HTTP、工作量回應與簽章為合成 fixture，沒有操作正式校務帳號。

涵蓋鍵盤展開、無預選、刷新後估時／時窗、原 proof 傳送、既有／新增分鐘、第二分頁更新設定、來源／輸入變更、帳號／校園隔離，以及四種尺寸／主題的排版。兩來源故意使用相同 12／51 編號，驗證獨立估時及精確連結；第二分頁把 binding A 更新為 B、再於請求中更新為 C，舊卡與晚回應都不能復活。nuni 來源失敗時仍可預覽有效的純校方工作量。

- `browser-check.json`：18 項結果、請求種類、瀏覽器版本與固定情境時間。
- `source-manifest.json`：**156 個 bundle inputs** 的 SHA-256；測試前後都核對來源未變。
- `validation.json`：與[共同課務完整驗證](../unified-coursework/README.md)相同的集中紀錄，**73 檔、2,529 項**，不是另加一組測試數。
- `320-light.png`、`320-dark.png`、`390-dark.png`、`1280-light.png`：本次程式的混合排程結果。

## 重跑

```sh
node scripts/qa/coursework-workload/build.mjs
python scripts/qa/coursework-workload/check.py
```

可用 `CHROMIUM_EXECUTABLE` 指定 Chromium。使用 Node 22.23.5、pnpm 10.28.2、Python Playwright 與 Chromium 158.0.8127.0，沒有修改產品依賴。完整集中測試、143 個 focused 型別入口、108 檔 lint 結果與發布限制，見共同課務驗證說明。

完整原 Web typecheck 本機兩次未完成（SIGKILL、較小 heap 的 V8 OOM），不能把 focused 通過稱為全專案通過。正式 build、CI／CodeQL／Maestro、指定 App 核准、部署與真實校方帳號仍各自需要證據。

上一輪 31 檔／992 項與三個後端撤權修正的原始紀錄，保留在[不可變的舊提交](https://github.com/Miiduoa/graduation/tree/0d389a172093d065b23d0e6b013105a91c9ca37f/docs/evidence/coursework-workload)。本輪集中回歸已包含這些既有能力。
