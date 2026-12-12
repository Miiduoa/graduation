# 登入取消等待補正

審查 #1014 後確認，整合版本遺漏了 #991 的兩個已修正 blob。最新 code 為 [`f2b9614b354127a15c81c5f8be2c4152471dce32`](https://github.com/Miiduoa/graduation/commit/f2b9614b354127a15c81c5f8be2c4152471dce32)，與本機 `9dad8402fdb99acabbff1c1cb7ca2e287f96abc0` 完整 tree 相同：`276889bb84321a6e6065cf4dd1d8c4d14d8ada6a`。

## 實際缺陷與修正

登入傳輸失敗且校方未收到請求時，服務會退還該次限流額度。舊 runtime 直接等待 Firestore cleanup，caller 中途取消仍不能立即結束。這次補上既有取消等待器與後置取消檢查；已開始的 cleanup 可以完成，但只移除本次 unique attemptId 對應的額度，不寫入既有 binding。沒有證據顯示原問題造成晚寫 binding 或越權。

| 檔案 | 取自 #1014 的精確 blob |
| --- | --- |
| `apps/web/src/lib/server/tronClassBinding.ts` | `036dd8ee3d736de728a8b5ae8f33cee490e0788b` |
| `apps/web/src/lib/server/tronClassBinding.test.ts` | `2dbff6b5842d20620adea0d9fa7d67a6aff3fa48` |

產品與測試合計只改這兩檔，48 additions／1 deletion。9ae 的安全歷史取回修正、所有原 pins、workflow、權限與 Mobile 來源維持原樣。

## 驗證

- **Red**：9ae 原 runtime 加上新回歸，1 failed／71 filtered。清理卡住後取消，結果仍是 pending；原始失敗保留。
- **Green**：新 runtime 的 binding 72、agent grants 23、acceptance 38、integration route 61、public route flow 14，共 5 檔／208 passed，0 failed／0 skipped。
- 完整 Web `tsc --noEmit --incremental false` 在 Node 22.23.5／6144 MiB heap 下 exit 0、0 diagnostics；原 default heap 約 2 GiB 的 OOM／exit 134 另保留，未修改型別或檢查範圍。
- 兩檔 ESLint exit 0；只有工具 runtime 的 EnvHttpProxyAgent experimental warning。
- 逐檔帳本替換上述 5 個原有結果，只有新增 regression 增加 1 項：Web 140 檔／15,380 passed／42 skipped；Mobile 維持 49 檔／1,543 passed。這不是最終 head 全量重跑。

[完整原始結果與帳本](evidence.zip) 包含 red／green／routes／typecheck／lint、實際執行基底、來源 blob、更新 ledger 及逐檔雜湊 index。測試在 9ae 加上兩個已核對檔案的工作樹執行，之後才建立等價 code commit；沒有倒填成測試時已存在的新 HEAD。

一個 Web server 檔案已有變，舊 standalone 建置、瀏覽器畫面、emulator 證據保留其原來源。最新完整遠端 CI 以 [#1012 Checks](https://github.com/Miiduoa/graduation/pull/1012/checks) 與 PR 描述的精確 head 紀錄為準。這次沒有真人校方登入或寫入；AI 的唯讀核對不替代獨立人工審查。
